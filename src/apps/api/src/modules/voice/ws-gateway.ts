// Phase 3 流式 ASR WebSocket 网关
// 协议：见 shared/types 的 VoiceStream* 类型
// 行为：鉴权 → start → 收 audio_chunk（seq 校验+ack）→ ASR adapter → partial/final 转发 → stop/cancel 清理
// 兜底：stop 时完整音频原子落盘，与 Phase 2 路径共用 voice_sessions 表
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { WebSocket } from "ws";
import type {
  VoiceStreamClientMessage,
  VoiceStreamServerMessage,
  VoiceStreamErrorCode,
} from "@bzr/shared";
import {
  updateVoiceSession,
  saveStreamedAudio,
} from "./service.js";
import { SESSION_COOKIE_NAME, isSessionValid } from "../auth/service.js";
import { createAsrAdapter, type AsrStream } from "../../adapters/volcano-asr/index.js";

const MAX_CHUNK_BYTES = 256 * 1024; // 单片 256KB 上限（250ms webm 通常 < 50KB）
const MAX_SESSION_MS = 120_000; // 单次会话最长 2 分钟（>90s 录音 + ASR 缓冲）
const MAX_CHUNKS = 480; // 250ms * 480 = 120s

interface StreamState {
  sessionId: string; // 服务端 voice_session.id
  clientSessionId: string; // 前端幂等键
  audioFormat: string;
  sampleRate: number;
  mimeType: string;
  nextExpectedSeq: number;
  receivedSeqs: Set<number>; // 幂等去重
  chunks: Buffer[]; // 完整音频累积，用于落盘兜底
  asrStream: AsrStream | null;
  startedAt: number;
  lastPartial: string | null;
  finalReceived: boolean;
  cancelled: boolean;
  stopped: boolean;
  sessionTimer: NodeJS.Timeout | null;
}

function verifyWebSocketAuth(req: FastifyRequest): boolean {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return false;

  const cookies = cookieHeader.split(";").reduce(
    (acc, pair) => {
      const [key, ...rest] = pair.split("=");
      acc[key.trim()] = rest.join("=").trim();
      return acc;
    },
    {} as Record<string, string>,
  );

  return isSessionValid(cookies[SESSION_COOKIE_NAME]);
}

function send(socket: WebSocket, msg: VoiceStreamServerMessage): void {
  if (socket.readyState === 1) {
    socket.send(JSON.stringify(msg));
  }
}

function sendError(
  socket: WebSocket,
  code: VoiceStreamErrorCode,
  message: string,
  sessionId?: string,
): void {
  send(socket, { type: "error", code, message, sessionId });
}

function cleanupSession(state: StreamState | null): void {
  if (!state) return;
  if (state.sessionTimer) {
    clearTimeout(state.sessionTimer);
    state.sessionTimer = null;
  }
  if (state.asrStream) {
    void state.asrStream.cancel().catch(() => {
      // 清理失败不影响主流程
    });
    state.asrStream = null;
  }
}

export function registerVoiceWebSocket(app: FastifyInstance) {
  const adapter = createAsrAdapter();

  app.get("/api/voice/stream", { websocket: true }, (socket, req) => {
    if (!verifyWebSocketAuth(req)) {
      socket.close(4001, "未授权访问");
      return;
    }

    let state: StreamState | null = null;

    socket.on("message", (raw) => {
      let msg: VoiceStreamClientMessage;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        sendError(socket, "INVALID_MESSAGE", "消息格式错误。");
        return;
      }

      switch (msg.type) {
        case "start": {
          if (state) {
            sendError(socket, "INVALID_MESSAGE", "会话已开始。", state.sessionId);
            return;
          }

          const { clientSessionId, audio } = msg;
          if (!clientSessionId || !audio?.format || !audio?.sampleRate) {
            sendError(socket, "INVALID_MESSAGE", "start 缺少必要字段。");
            return;
          }

          // 服务端 sessionId 直接使用 clientSessionId，与 Phase 2 降级路径共用幂等键
          // voice_session 行在 stop/cancel 时通过 saveStreamedAudio/updateVoiceSession 创建或更新
          const serverSessionId = clientSessionId;

          state = {
            sessionId: serverSessionId,
            clientSessionId,
            audioFormat: audio.format,
            sampleRate: audio.sampleRate,
            mimeType:
              audio.format === "webm-opus"
                ? "audio/webm"
                : audio.format === "mp4"
                  ? "audio/mp4"
                  : audio.format === "ogg-opus"
                    ? "audio/ogg"
                    : "audio/webm",
            nextExpectedSeq: 1,
            receivedSeqs: new Set(),
            chunks: [],
            asrStream: null,
            startedAt: Date.now(),
            lastPartial: null,
            finalReceived: false,
            cancelled: false,
            stopped: false,
            sessionTimer: null,
          };

          // 启动 ASR 流
          void (async () => {
            if (!state) return;
            try {
              const asrStream = await adapter.start({
                sessionId: serverSessionId,
                audioFormat: audio.format,
                sampleRate: audio.sampleRate,
              });

              if (!state) {
                await asrStream.cancel();
                return;
              }
              state.asrStream = asrStream;

              asrStream.onPartial((text) => {
                if (!state || state.cancelled || state.stopped) return;
                state.lastPartial = text;
                send(socket, {
                  type: "partial_transcript",
                  sessionId: state.sessionId,
                  text,
                  isStable: false,
                });
              });

              asrStream.onFinal((text) => {
                if (!state || state.cancelled) return;
                state.finalReceived = true;
                finalizeStop(socket, state, text);
              });

              asrStream.onError((err) => {
                if (!state || state.cancelled) return;
                sendError(
                  socket,
                  mapAsrErrorCode(err.code),
                  err.message,
                  state.sessionId,
                );
              });

              send(socket, {
                type: "session_started",
                sessionId: serverSessionId,
                clientSessionId,
              });
            } catch {
              if (state) {
                sendError(
                  socket,
                  "ASR_ERROR",
                  "识别服务暂时不可用。",
                  state.sessionId,
                );
              }
            }
          })();

          // 会话超时保护
          state.sessionTimer = setTimeout(() => {
            if (state && !state.stopped && !state.cancelled) {
              sendError(
                socket,
                "ASR_TIMEOUT",
                "会话超时，请重新开始。",
                state.sessionId,
              );
              cleanupSession(state);
              state = null;
            }
          }, MAX_SESSION_MS);

          break;
        }

        case "audio_chunk": {
          if (!state || state.sessionId !== msg.sessionId) {
            sendError(
              socket,
              "INVALID_SESSION",
              "会话不存在或未开始。",
              msg.sessionId,
            );
            return;
          }
          if (state.cancelled || state.stopped) {
            // 已结束的会话仍 ack，避免前端重发
            send(socket, {
              type: "ack",
              sessionId: msg.sessionId,
              seq: msg.seq,
            });
            return;
          }

          // 大小校验
          const buffer = Buffer.from(msg.dataBase64, "base64");
          if (buffer.length === 0 || buffer.length > MAX_CHUNK_BYTES) {
            sendError(
              socket,
              "INVALID_MESSAGE",
              "音频分片大小非法。",
              state.sessionId,
            );
            return;
          }
          if (state.chunks.length >= MAX_CHUNKS) {
            sendError(
              socket,
              "INVALID_MESSAGE",
              "录音时长超出上限。",
              state.sessionId,
            );
            return;
          }

          // 幂等：重复 seq 直接 ack
          if (state.receivedSeqs.has(msg.seq)) {
            send(socket, {
              type: "ack",
              sessionId: msg.sessionId,
              seq: msg.seq,
            });
            return;
          }

          state.receivedSeqs.add(msg.seq);
          state.chunks.push(buffer);

          // 转发给 ASR（不等待，失败由 onError 上报）
          if (state.asrStream) {
            void state.asrStream.sendAudioChunk(buffer).catch(() => {
              // sendAudioChunk 失败由 onError 回调处理
            });
          }

          send(socket, {
            type: "ack",
            sessionId: msg.sessionId,
            seq: msg.seq,
          });
          break;
        }

        case "stop": {
          if (!state || state.sessionId !== msg.sessionId) {
            sendError(
              socket,
              "INVALID_SESSION",
              "会话不存在。",
              msg.sessionId,
            );
            return;
          }
          if (state.stopped || state.cancelled) return;
          state.stopped = true;

          if (state.asrStream) {
            void state.asrStream.stop().catch(() => {
              // ASR stop 失败时给 final_received=false 的兜底
              finalizeStop(socket, state!, null);
            });
          } else {
            // 无 ASR 流（如 start 失败），直接落盘空转写
            finalizeStop(socket, state, null);
          }
          break;
        }

        case "cancel": {
          if (!state || state.sessionId !== msg.sessionId) {
            sendError(
              socket,
              "INVALID_SESSION",
              "会话不存在。",
              msg.sessionId,
            );
            return;
          }
          state.cancelled = true;
          cleanupSession(state);

          // 更新 voice_session 为 cancelled（不落盘音频）
          updateVoiceSession(state.sessionId, { status: "cancelled" });

          send(socket, { type: "cancelled", sessionId: state.sessionId });
          state = null;
          break;
        }

        default: {
          sendError(socket, "INVALID_MESSAGE", "未知消息类型。");
        }
      }
    });

    socket.on("close", () => {
      if (state && !state.cancelled && !state.stopped) {
        // 异常断开：取消 ASR，标记 session failed，不落盘（等待前端走 Phase 2 降级上传）
        cleanupSession(state);
        updateVoiceSession(state.sessionId, {
          status: "failed",
          errorCode: "WS_DISCONNECT",
          errorMessage: "WebSocket 异常断开。",
        });
      } else if (state) {
        cleanupSession(state);
      }
      state = null;
    });

    socket.on("error", () => {
      if (state) {
        cleanupSession(state);
        updateVoiceSession(state.sessionId, {
          status: "failed",
          errorCode: "WS_ERROR",
          errorMessage: "WebSocket 连接错误。",
        });
        state = null;
      }
    });
  });
}

// 收到 final 或无 ASR 时的统一收尾：落盘 + 更新 voice_session + 回 final_transcript
function finalizeStop(
  socket: WebSocket,
  state: StreamState,
  finalText: string | null,
): void {
  if (state.sessionTimer) {
    clearTimeout(state.sessionTimer);
    state.sessionTimer = null;
  }

  const fullAudio = Buffer.concat(state.chunks);
  const durationMs = Date.now() - state.startedAt;

  // 完整音频为空时不落盘（与 Phase 2 一致）
  if (fullAudio.length === 0) {
    updateVoiceSession(state.sessionId, {
      status: "failed",
      errorCode: "EMPTY_AUDIO",
      errorMessage: "录音为空。",
    });
    send(socket, {
      type: "final_transcript",
      sessionId: state.sessionId,
      text: "",
      simulated: false,
    });
    return;
  }

  // 落盘 + 更新 voice_session
  const transcript =
    finalText ??
    "[流式识别未完成] 音频已保存，可通过 Phase 2 上传路径重新识别。";

  try {
    saveStreamedAudio({
      clientSessionId: state.clientSessionId,
      audioBuffer: fullAudio,
      mimeType: state.mimeType,
      durationMs,
      finalTranscript: transcript,
      simulated: finalText === null,
    });
  } catch {
    updateVoiceSession(state.sessionId, {
      status: "failed",
      errorCode: "INTERNAL_ERROR",
      errorMessage: "音频保存失败。",
    });
    sendError(socket, "INTERNAL_ERROR", "音频保存失败。", state.sessionId);
    return;
  }

  send(socket, {
    type: "final_transcript",
    sessionId: state.sessionId,
    text: transcript,
    simulated: finalText === null,
  });
}

// 第三方错误码 → 稳定内部错误码
function mapAsrErrorCode(thirdPartyCode: string): VoiceStreamErrorCode {
  const code = thirdPartyCode.toUpperCase();
  if (code.includes("AUTH") || code.includes("401") || code.includes("403")) {
    return "ASR_AUTH_FAILED";
  }
  if (code.includes("RATE") || code.includes("429") || code.includes("LIMIT")) {
    return "ASR_RATE_LIMITED";
  }
  if (code.includes("TIMEOUT") || code.includes("TIMED_OUT")) {
    return "ASR_TIMEOUT";
  }
  return "ASR_ERROR";
}
