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
  ensureVoiceSession,
  getVoiceSession,
} from "./service.js";
import { SESSION_COOKIE_NAME, isSessionValid } from "../auth/service.js";
import { createAsrAdapter, AsrConnectionError, MockAsrAdapter, type AsrStream, type AsrAdapter } from "../../adapters/volcano-asr/index.js";

// 连接身份追踪
const activeConnections = new Map<string, { socketId: string }>();
// 所有活跃 StreamState 引用
const allStates = new Map<string, StreamState>();
let nextSocketId = 1;

const MAX_CHUNK_BYTES = 256 * 1024;
const MAX_SESSION_MS = 120_000;
const MAX_CHUNKS = 480;
const MAX_BASE64_LENGTH = 350_000;
export const CLIENT_SESSION_ID_RE = /^voice_[a-f0-9-]{12,36}$/;
export const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export function isValidBase64(s: string): boolean {
  if (s.length === 0 || s.length > MAX_BASE64_LENGTH) return false;
  if (!BASE64_RE.test(s)) return false;
  if (s.length % 4 !== 0) return false;
  return true;
}

export function isNonnullObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function isValidSeq(v: unknown): boolean {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}

interface StreamState {
  active: boolean;
  sessionId: string;
  clientSessionId: string;
  socketId: string;
  audioFormat: string;
  sampleRate: number;
  mimeType: string;
  nextExpectedSeq: number;
  receivedSeqs: Set<number>;
  maxReceivedSeq: number;
  chunks: Buffer[];
  asrStream: AsrStream | null;
  startedAt: number;
  lastPartial: string | null;
  finalReceived: boolean;
  cancelled: boolean;
  stopped: boolean;
  failedTerminal: boolean;
  completedTerminal: boolean;
  /** true 仅当 WS 因网络断线关闭且未发生 ASR 错误。可恢复重连标记。 */
  wsDisconnectClean: boolean;
  sessionTimer: NodeJS.Timeout | null;
  stopTimer: NodeJS.Timeout | null;
  isSimulated: boolean;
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
    try { socket.send(JSON.stringify(msg)); } catch { /* ignore */ }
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

const SAFE_MESSAGES: Record<string, string> = {
  ASR_AUTH_FAILED: "识别服务鉴权失败。",
  ASR_RATE_LIMITED: "识别服务繁忙，请稍后重试。",
  ASR_TIMEOUT: "识别服务超时，请重试。",
  ASR_ERROR: "识别服务暂时不可用。",
  INTERNAL_ERROR: "服务器内部错误。",
  WS_DISCONNECT: "连接异常断开。",
};

function getSafeErrorMessage(code: string): string {
  return SAFE_MESSAGES[code] ?? "识别服务暂时不可用。";
}

function clearTimersAndAsr(state: StreamState): void {
  if (state.sessionTimer) { clearTimeout(state.sessionTimer); state.sessionTimer = null; }
  if (state.stopTimer) { clearTimeout(state.stopTimer); state.stopTimer = null; }
  if (state.asrStream) { void state.asrStream.cancel().catch(() => {}); state.asrStream = null; }
}

const TERMINAL_DB_STATUSES = new Set(["completed", "cancelled", "failed"]);

function isDbTerminal(sessionId: string): boolean {
  const s = getVoiceSession(sessionId);
  return s !== null && TERMINAL_DB_STATUSES.has(s.status);
}

function doFailedDbWrite(state: StreamState, errorCode: string, errorMessage: string): void {
  // completed/cancelled 不可覆盖；failed 可升级（如 WS_DISCONNECT → ASR_ERROR）
  const s = getVoiceSession(state.sessionId);
  if (s && (s.status === "completed" || s.status === "cancelled")) return;
  // 先尝试以 failed 保存音频（final_transcript=NULL）
  if (state.chunks.length > 0) {
    try {
      saveStreamedAudio({
        clientSessionId: state.clientSessionId,
        audioBuffer: Buffer.concat(state.chunks),
        mimeType: state.mimeType,
        durationMs: Date.now() - state.startedAt,
        finalTranscript: null,
        simulated: state.isSimulated,
        status: "failed",
      });
    } catch {
      /* saveStreamedAudio 失败，fallthrough */
    }
  }
  // 总是持久化 errorCode（覆盖可能的旧 WS_DISCONNECT），无音频时也写状态
  try {
    updateVoiceSession(state.sessionId, {
      status: "failed",
      errorCode,
      errorMessage,
    });
  } catch { /* DB 写入尽力而为 */ }
}

// 唯一 terminal 转换：仅首次调用生效。
// 顺序：1) 先设内存 fence（不可重入） 2) DB 持久化 3) 清理映射/ASR/timer。
// DB 失败或空音频时调用 doFailedDbWrite 再 cleanup，返回 false（调用方发稳定错误）。
interface TerminalOutcome {
  status: "completed" | "failed" | "cancelled";
  finalText?: string | null;
  errorCode?: string;
  errorMessage?: string;
}

function enterTerminal(state: StreamState, outcome: TerminalOutcome): boolean {
  // 不可重入内存 fence
  if (state.failedTerminal || state.completedTerminal || state.cancelled) return false;

  // 根据 outcome 先设内存终态 fence
  if (outcome.status === "completed") {
    // 空音频 → 不能设为 completed，走 DB failed
    if (state.chunks.length === 0) {
      state.failedTerminal = true;
    } else {
      state.completedTerminal = true;
      state.finalReceived = true;
    }
  } else if (outcome.status === "failed") {
    state.failedTerminal = true;
  } else if (outcome.status === "cancelled") {
    state.cancelled = true;
  }

  // 然后执行 DB 写入
  if (state.completedTerminal) {
    try {
      saveStreamedAudio({
        clientSessionId: state.clientSessionId,
        audioBuffer: Buffer.concat(state.chunks),
        mimeType: state.mimeType,
        durationMs: Date.now() - state.startedAt,
        finalTranscript: outcome.finalText ?? null,
        simulated: state.isSimulated,
      });
    } catch {
      // DB 写入失败：回退为 failed（已设 completedTerminal，但 DB 为 failed）
      state.completedTerminal = false;
      state.failedTerminal = true;
      state.finalReceived = false;
      doFailedDbWrite(state, "INTERNAL_ERROR", "音频保存失败。");
    }
  } else if (state.failedTerminal && outcome.status === "failed") {
    doFailedDbWrite(state, outcome.errorCode ?? "ASR_ERROR", outcome.errorMessage ?? "识别服务暂时不可用。");
  } else if (state.failedTerminal && outcome.status === "completed") {
    // 空音频进入此分支（completed 但 chunks.length === 0）
    doFailedDbWrite(state, "ASR_ERROR", "识别服务未返回结果。");
  } else if (state.cancelled) {
    if (!isDbTerminal(state.sessionId)) {
      try { updateVoiceSession(state.sessionId, { status: "cancelled" }); } catch { /* ignore */ }
    }
  }

  // 最后清理资源
  clearTimersAndAsr(state);
  activeConnections.delete(state.clientSessionId);
  allStates.delete(state.socketId);
  state.active = false;

  // 返回值：completed outcome→true 表示 completedTerminal 已设（可发 final）
  //         failed/cancelled outcome→true 表示对应 fence 已设（可发对应消息）
  if (outcome.status === "completed") return state.completedTerminal;
  return true;
}

export type VoiceGatewayHandler = (socket: WebSocket, req: FastifyRequest) => void;

export interface GatewayOptions {
  /** stop 后等待 final 的超时（ms），默认 30_000 */
  finalTimeoutMs?: number;
  /** 会话最大时长（ms），默认 MAX_SESSION_MS */
  maxSessionMs?: number;
}

// 导出给测试使用
export function createVoiceGatewayHandler(adapter: AsrAdapter, options?: GatewayOptions): VoiceGatewayHandler {
  return (socket, req) => {
    if (!verifyWebSocketAuth(req)) {
      socket.close(4001, "未授权访问");
      return;
    }

    let state: StreamState | null = null;
    // 串行 promise queue：保证 async audio_chunk/stop 不并发交叉
    let messageQueue: Promise<void> = Promise.resolve();

    function isCurrentState(): boolean {
      return state !== null && state.active;
    }

    function enqueue(fn: () => Promise<void>): void {
      messageQueue = messageQueue.then(() => fn()).catch(() => {});
    }

    socket.on("message", (raw) => {
      enqueue(async () => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw.toString());
        } catch {
          sendError(socket, "INVALID_MESSAGE", "消息格式错误。");
          return;
        }
        if (!isNonnullObject(parsed)) {
          sendError(socket, "INVALID_MESSAGE", "消息必须为 JSON 对象。");
          return;
        }
        const msg = parsed as unknown as VoiceStreamClientMessage;

        switch (msg.type) {
          case "start": {
            if (state) {
              sendError(socket, "INVALID_MESSAGE", "会话已开始。", state.sessionId);
              return;
            }

            if (typeof msg.clientSessionId !== "string" || !CLIENT_SESSION_ID_RE.test(msg.clientSessionId)) {
              sendError(socket, "INVALID_MESSAGE", "clientSessionId 格式无效。");
              return;
            }
            if (!msg.audio || msg.audio.format !== "pcm" || msg.audio.sampleRate !== 16000) {
              sendError(socket, "UNSUPPORTED_AUDIO", "仅支持 PCM 16kHz 音频。");
              return;
            }

            const clientSessionId = msg.clientSessionId;
            const serverSessionId = clientSessionId;
            const socketId = `sock_${nextSocketId++}`;

            // 旧连接替换：fence 后即时从映射移除
            const prev = activeConnections.get(clientSessionId);
            if (prev) {
              const oldState = allStates.get(prev.socketId);
              if (oldState) {
                oldState.active = false;
                oldState.failedTerminal = true;
                clearTimersAndAsr(oldState);
              }
              activeConnections.delete(clientSessionId);
              allStates.delete(prev.socketId);
            }

            // DB completed/cancelled 禁止重连。
            // failed 状态仅当 errorCode===WS_DISCONNECT 时允许重连（纯网络断线可恢复）。
            // ASR_ERROR/ASR_TIMEOUT 等真实失败禁止 gateway 重放覆盖（Phase 2 上传仍可用）。
            const existing = getVoiceSession(serverSessionId);
            if (existing) {
              if (existing.status === "completed" || existing.status === "cancelled") {
                sendError(socket, "INVALID_SESSION", "该会话已结束，请新建录音。");
                return;
              }
              if (existing.status === "failed" && existing.errorCode !== "WS_DISCONNECT") {
                sendError(socket, "INVALID_SESSION", "该会话因识别错误已结束，无法重连。请新建录音。");
                return;
              }
            }
            ensureVoiceSession(serverSessionId);

            state = {
              active: true,
              sessionId: serverSessionId,
              clientSessionId,
              socketId,
              audioFormat: msg.audio.format,
              sampleRate: msg.audio.sampleRate,
              mimeType: "audio/pcm",
              nextExpectedSeq: 1,
              receivedSeqs: new Set(),
              maxReceivedSeq: 0,
              chunks: [],
              asrStream: null,
              startedAt: Date.now(),
              lastPartial: null,
              finalReceived: false,
              cancelled: false,
              stopped: false,
              failedTerminal: false,
              completedTerminal: false,
              wsDisconnectClean: false,
              sessionTimer: null,
              stopTimer: null,
              isSimulated: adapter instanceof MockAsrAdapter,
            };

            allStates.set(socketId, state);
            activeConnections.set(clientSessionId, { socketId });

            send(socket, { type: "session_started", sessionId: serverSessionId, clientSessionId });

            void (async () => {
              const st = state;
              if (!st || !st.active) return;
              try {
                const asrStream = await adapter.start({
                  sessionId: serverSessionId,
                  audioFormat: msg.audio.format,
                  sampleRate: msg.audio.sampleRate,
                });

                enqueue(async () => {
                  if (!st.active || st.cancelled || st.failedTerminal || st.completedTerminal) {
                    await asrStream.cancel();
                    return;
                  }

                  asrStream.onPartial((text) => {
                    if (!st.active || st.cancelled || st.stopped || st.failedTerminal || st.completedTerminal) return;
                    st.lastPartial = text;
                    send(socket, { type: "partial_transcript", sessionId: st.sessionId, text, isStable: false });
                  });

                  asrStream.onFinal((text) => {
                    if (!st.active || st.cancelled || st.failedTerminal || st.completedTerminal) return;
                    if (!st.stopped) return;
                    if (!text || text.length === 0) return;
                    clearTimersAndAsr(st);
                    const entered = enterTerminal(st, { status: "completed", finalText: text });
                    if (entered) {
                      send(socket, { type: "final_transcript", sessionId: st.sessionId, text, simulated: st.isSimulated });
                    } else if (st.failedTerminal) {
                      sendError(socket, "INTERNAL_ERROR", getSafeErrorMessage("INTERNAL_ERROR"), st.sessionId);
                    }
                  });

                  asrStream.onError((err) => {
                    if (!st.active || st.cancelled || st.failedTerminal || st.completedTerminal) return;
                    const code = mapAsrErrorCode(err.code);
                    const safeMsg = getSafeErrorMessage(code);
                    if (enterTerminal(st, { status: "failed", errorCode: code, errorMessage: safeMsg })) {
                      sendError(socket, code, safeMsg, st.sessionId);
                    }
                  });

                  st.asrStream = asrStream;

                  for (const buf of st.chunks) {
                    try {
                      await asrStream.sendAudioChunk(buf);
                    } catch {
                      const safeMsg = getSafeErrorMessage("ASR_ERROR");
                      if (enterTerminal(st, { status: "failed", errorCode: "ASR_ERROR", errorMessage: "识别服务暂时不可用。" })) {
                        sendError(socket, "ASR_ERROR", safeMsg, st.sessionId);
                      }
                      return;
                    }
                  }

                  if (st.stopped) {
                    try { await asrStream.stop(); } catch { /* stopTimer 兜底 */ }
                  }
                });
              } catch (err) {
                enqueue(async () => {
                  if (!st.active || st.cancelled || st.failedTerminal || st.completedTerminal) return;
                  const code = err instanceof AsrConnectionError ? err.code : "ASR_ERROR";
                  const safeMsg = getSafeErrorMessage(code);
                  if (enterTerminal(st, { status: "failed", errorCode: code, errorMessage: safeMsg })) {
                    sendError(socket, code as VoiceStreamErrorCode, safeMsg, st.sessionId);
                  }
                });
              }
            })();

            // 会话级超时保护
            const sessionMs = options?.maxSessionMs ?? MAX_SESSION_MS;
            state.sessionTimer = setTimeout(() => {
              if (!state || state.stopped || state.cancelled || state.failedTerminal || state.completedTerminal) return;
              const safeMsg = getSafeErrorMessage("ASR_TIMEOUT");
              if (enterTerminal(state, { status: "failed", errorCode: "ASR_TIMEOUT", errorMessage: "会话超时。" })) {
                sendError(socket, "ASR_TIMEOUT", safeMsg, state.sessionId);
              }
            }, sessionMs);
            break;
          }

          case "audio_chunk": {
            if (!isCurrentState()) {
              sendError(socket, "INVALID_SESSION", "会话不存在或未开始。", msg.sessionId);
              return;
            }
            const st = state!;
            if (st.sessionId !== msg.sessionId) {
              sendError(socket, "INVALID_SESSION", "会话不存在或未开始。", msg.sessionId);
              return;
            }
            if (st.cancelled || st.stopped || st.failedTerminal || st.completedTerminal) {
              if (typeof msg.seq === "number" && Number.isSafeInteger(msg.seq) && msg.seq >= 0) {
                send(socket, { type: "ack", sessionId: msg.sessionId, seq: msg.seq });
              }
              return;
            }

            if (!isValidSeq(msg.seq)) {
              sendError(socket, "INVALID_SEQ", "seq 无效。", st.sessionId);
              return;
            }
            if (typeof msg.dataBase64 !== "string" || !isValidBase64(msg.dataBase64)) {
              sendError(socket, "INVALID_MESSAGE", "dataBase64 无效。", st.sessionId);
              return;
            }
            if (typeof msg.timestampMs !== "number" || !Number.isSafeInteger(msg.timestampMs) || msg.timestampMs < 0) {
              sendError(socket, "INVALID_MESSAGE", "timestampMs 无效。", st.sessionId);
              return;
            }

            // 幂等
            if (st.receivedSeqs.has(msg.seq)) {
              send(socket, { type: "ack", sessionId: msg.sessionId, seq: msg.seq });
              return;
            }

            // 按序
            if (msg.seq !== st.nextExpectedSeq) {
              sendError(socket, "INVALID_SEQ", `期望 seq=${st.nextExpectedSeq}，收到 seq=${msg.seq}。`, st.sessionId);
              return;
            }

            // base64 解码
            let buffer: Buffer;
            try { buffer = Buffer.from(msg.dataBase64, "base64"); } catch {
              sendError(socket, "INVALID_MESSAGE", "base64 解码失败。", st.sessionId);
              return;
            }
            if (buffer.length === 0 || buffer.length > MAX_CHUNK_BYTES) {
              sendError(socket, "INVALID_MESSAGE", "音频分片大小非法。", st.sessionId);
              return;
            }
            if (st.chunks.length >= MAX_CHUNKS) {
              sendError(socket, "INVALID_MESSAGE", "录音时长超出上限。", st.sessionId);
              return;
            }

            // await ASR send 成功后再写入/ACK。失败不 ACK、走 terminal。
            if (st.asrStream) {
              try {
                await st.asrStream.sendAudioChunk(buffer);
              } catch {
                const safeMsg = getSafeErrorMessage("ASR_ERROR");
                if (enterTerminal(st, { status: "failed", errorCode: "ASR_ERROR", errorMessage: "识别服务暂时不可用。" })) {
                  sendError(socket, "ASR_ERROR", safeMsg, st.sessionId);
                }
                return;
              }
            }

            st.receivedSeqs.add(msg.seq);
            if (msg.seq > st.maxReceivedSeq) st.maxReceivedSeq = msg.seq;
            st.nextExpectedSeq = msg.seq + 1;
            st.chunks.push(buffer);

            send(socket, { type: "ack", sessionId: msg.sessionId, seq: msg.seq });
            break;
          }

          case "stop": {
            if (!isCurrentState()) {
              sendError(socket, "INVALID_SESSION", "会话不存在。", msg.sessionId);
              return;
            }
            const st = state!;
            if (st.sessionId !== msg.sessionId) {
              sendError(socket, "INVALID_SESSION", "会话不存在。", msg.sessionId);
              return;
            }
            if (st.stopped || st.cancelled || st.failedTerminal || st.completedTerminal) return;

            // lastSeq 校验：空会话必须为 0，非空必须等于 maxReceivedSeq
            if (typeof msg.lastSeq !== "number" || !Number.isSafeInteger(msg.lastSeq) || msg.lastSeq < 0) {
              sendError(socket, "INVALID_MESSAGE", "lastSeq 无效。", st.sessionId);
              return;
            }
            if (st.maxReceivedSeq === 0) {
              if (msg.lastSeq !== 0) {
                sendError(socket, "INVALID_MESSAGE", `空会话 lastSeq 必须为 0，收到 ${msg.lastSeq}。`, st.sessionId);
                return;
              }
            } else {
              if (msg.lastSeq !== st.maxReceivedSeq) {
                sendError(socket, "INVALID_MESSAGE", `lastSeq=${msg.lastSeq} 不一致，期望 ${st.maxReceivedSeq}。`, st.sessionId);
                return;
              }
            }

            st.stopped = true;

            const finalTimeout = options?.finalTimeoutMs ?? 30_000;
            st.stopTimer = setTimeout(() => {
              const safeMsg = getSafeErrorMessage("ASR_TIMEOUT");
              if (enterTerminal(st, { status: "failed", errorCode: "ASR_TIMEOUT", errorMessage: "识别服务未返回结果。" })) {
                sendError(socket, "ASR_TIMEOUT", safeMsg, st.sessionId);
              }
            }, finalTimeout);

            if (st.asrStream) {
              try { await st.asrStream.stop(); } catch {
                // stop 失败：等待 stopTimer 超时走失败路径
              }
            }
            break;
          }

          case "cancel": {
            if (!isCurrentState()) {
              sendError(socket, "INVALID_SESSION", "会话不存在。", msg.sessionId);
              return;
            }
            const st = state!;
            if (st.sessionId !== msg.sessionId) {
              sendError(socket, "INVALID_SESSION", "会话不存在。", msg.sessionId);
              return;
            }
            if (st.cancelled || st.failedTerminal || st.completedTerminal) return;

            if (enterTerminal(st, { status: "cancelled" })) {
              send(socket, { type: "cancelled", sessionId: st.sessionId });
            }
            state = null;
            break;
          }

          default: {
            sendError(socket, "INVALID_MESSAGE", "未知消息类型。");
          }
        }
      });
    });

    socket.on("close", () => {
      if (!state) { state = null; return; }

      // 清理尚未触发的 stop/session 计时器
      if (state.stopTimer) { clearTimeout(state.stopTimer); state.stopTimer = null; }
      if (state.sessionTimer) { clearTimeout(state.sessionTimer); state.sessionTimer = null; }

      const active = activeConnections.get(state.clientSessionId);
      if (active && active.socketId !== state.socketId) {
        state.active = false;
        allStates.delete(state.socketId);
        state = null;
        return;
      }

      // WS 关闭但 state 非 terminal → 标记 failed
      if (!state.cancelled && !state.failedTerminal && !state.completedTerminal) {
        if (state.stopped && !state.finalReceived) {
          enterTerminal(state, { status: "failed", errorCode: "ASR_TIMEOUT", errorMessage: "识别服务未返回结果。" });
        } else {
          // 纯 WS 断线（无 ASR 错误）：允许后续同 CID 重连
          state.wsDisconnectClean = true;
          enterTerminal(state, { status: "failed", errorCode: "WS_DISCONNECT", errorMessage: "连接异常断开。" });
        }
      }
      state = null;
    });
  };
}

export function registerVoiceWebSocket(app: FastifyInstance) {
  const adapter = createAsrAdapter();
  app.get("/api/voice/stream", { websocket: true }, createVoiceGatewayHandler(adapter));
}

const STABLE_ERROR_CODES: ReadonlySet<string> = new Set([
  "INVALID_MESSAGE", "INVALID_SESSION", "INVALID_SEQ", "UNSUPPORTED_AUDIO",
  "ASR_AUTH_FAILED", "ASR_RATE_LIMITED", "ASR_TIMEOUT", "ASR_ERROR", "INTERNAL_ERROR",
]);

function mapAsrErrorCode(thirdPartyCode: string): VoiceStreamErrorCode {
  if (STABLE_ERROR_CODES.has(thirdPartyCode)) return thirdPartyCode as VoiceStreamErrorCode;
  const code = thirdPartyCode.toUpperCase();
  if (code.includes("AUTH") || code.includes("401") || code.includes("403")) return "ASR_AUTH_FAILED";
  if (code.includes("RATE") || code.includes("429") || code.includes("LIMIT")) return "ASR_RATE_LIMITED";
  if (code.includes("TIMEOUT") || code.includes("TIMED_OUT")) return "ASR_TIMEOUT";
  return "ASR_ERROR";
}
