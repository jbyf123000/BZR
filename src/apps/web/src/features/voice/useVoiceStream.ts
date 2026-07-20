// Phase 3 流式录音 hook：WebSocket 连接、分片发送、seq ack、partial/final 接收、断线重连、降级 Phase 2
// 与 useVoiceRecorder 互补：流式优先，失败时调用 onFallbackToUpload 走 Phase 2 IndexedDB 路径
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  VoiceStreamClientMessage,
  VoiceStreamServerMessage,
  VoiceStreamErrorCode,
} from "@bzr/shared";
import { pickMimeType } from "./useVoiceRecorder";
import type { VoiceRecorderState } from "./types";

const CHUNK_TIMESLICE_MS = 250; // MediaRecorder 分片粒度
const MAX_DURATION_MS = 90_000; // 与 Phase 2 一致
const WS_CONNECT_TIMEOUT_MS = 5_000;
const FINAL_TIMEOUT_MS = 10_000; // stop 后等待 final 的最长时间
const MAX_RECONNECT_ATTEMPTS = 3; // WS 短断最大自动重连次数
const RECONNECT_BASE_DELAY_MS = 1_000; // 重连退避基数（指数：1s/2s/4s）

export interface VoiceStreamController {
  state: VoiceRecorderState;
  partialTranscript: string;
  finalTranscript: string | null;
  errorCode: VoiceStreamErrorCode | null;
  reconnectAttempt: number; // 0=非重连；1..N=正在进行的重连次数
  start: () => Promise<void>;
  stop: () => void;
  cancel: () => void;
}

interface PendingChunk {
  seq: number;
  timestampMs: number;
  dataBase64: string;
}

// 由 mimeType 推导 audio.format（协议字段）
function mimeTypeToFormat(mimeType: string): string {
  if (mimeType.includes("webm")) return "webm-opus";
  if (mimeType.includes("mp4")) return "mp4";
  if (mimeType.includes("ogg")) return "ogg-opus";
  return "webm-opus";
}

function buildWsUrl(): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/api/voice/stream`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// 探测浏览器实际采样率：AudioContext 不可用 / 创建失败 / 采样率异常（<8000 或 >48000）→ fallback 16000
async function detectSampleRate(): Promise<number> {
  try {
    const AudioContextCtor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioContextCtor) return 16000;
    const ctx = new AudioContextCtor();
    const rate = ctx.sampleRate;
    await ctx.close().catch(() => undefined);
    if (rate < 8000 || rate > 48000) return 16000;
    return rate;
  } catch {
    return 16000;
  }
}

export function useVoiceStream(options: {
  onFinal: (transcript: string, simulated: boolean) => void;
  onFallbackToUpload: (blob: Blob, mimeType: string, durationMs: number) => void;
}): VoiceStreamController {
  const { onFinal, onFallbackToUpload } = options;

  const [state, setState] = useState<VoiceRecorderState>("idle");
  const [partialTranscript, setPartialTranscript] = useState("");
  const [finalTranscript, setFinalTranscript] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<VoiceStreamErrorCode | null>(null);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const clientSessionIdRef = useRef<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const mimeTypeRef = useRef<string | null>(null);
  const sampleRateRef = useRef<number>(16000); // 浏览器实际采样率，默认 16000，start 时探测
  const startedAtRef = useRef<number>(0);
  const nextSeqRef = useRef<number>(1);
  const pendingChunksRef = useRef<PendingChunk[]>([]); // 未确认队列
  const allChunksRef = useRef<Blob[]>([]); // 完整音频累积（降级用）
  const cancelledRef = useRef(false);
  const stoppedRef = useRef(false);
  const maxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectCountRef = useRef(0);

  const onFinalRef = useRef(onFinal);
  const onFallbackRef = useRef(onFallbackToUpload);
  useEffect(() => {
    onFinalRef.current = onFinal;
    onFallbackRef.current = onFallbackToUpload;
  }, [onFinal, onFallbackToUpload]);

  const clearAllTimers = useCallback(() => {
    if (maxTimerRef.current) clearTimeout(maxTimerRef.current);
    if (finalTimerRef.current) clearTimeout(finalTimerRef.current);
    if (connectTimerRef.current) clearTimeout(connectTimerRef.current);
    if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    maxTimerRef.current = null;
    finalTimerRef.current = null;
    connectTimerRef.current = null;
    reconnectTimerRef.current = null;
  }, []);

  const releaseTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
  }, []);

  const closeWs = useCallback(() => {
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
  }, []);

  // 触发降级：WS 失败时把完整录音交给 Phase 2 上传路径
  const triggerFallback = useCallback(() => {
    const chunks = allChunksRef.current;
    if (chunks.length === 0) {
      setState("idle");
      return;
    }
    const mimeType = mimeTypeRef.current ?? "audio/webm";
    const blob = new Blob(chunks, { type: mimeType });
    const durationMs = Date.now() - startedAtRef.current;
    if (blob.size === 0) {
      setState("idle");
      return;
    }
    setState("pending_retry");
    onFallbackRef.current(blob, mimeType, durationMs);
  }, []);

  const cleanup = useCallback(() => {
    clearAllTimers();
    closeWs();
    releaseTracks();
    sessionIdRef.current = null;
    clientSessionIdRef.current = null;
    nextSeqRef.current = 1;
    pendingChunksRef.current = [];
    allChunksRef.current = [];
    reconnectCountRef.current = 0;
    setReconnectAttempt(0);
  }, [clearAllTimers, closeWs, releaseTracks]);

  // 组件卸载清理
  useEffect(() => {
    return () => {
      cleanup();
    };
  }, [cleanup]);

  const sendWs = useCallback((msg: VoiceStreamClientMessage): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(msg));
    return true;
  }, []);

  const handleServerMessage = useCallback(
    (raw: MessageEvent) => {
      let msg: VoiceStreamServerMessage;
      try {
        msg = JSON.parse(raw.data as string);
      } catch {
        return;
      }

      switch (msg.type) {
        case "session_started": {
          sessionIdRef.current = msg.sessionId;
          // 连接建立后补发未确认的分片
          for (const chunk of pendingChunksRef.current) {
            sendWs({
              type: "audio_chunk",
              sessionId: msg.sessionId,
              seq: chunk.seq,
              timestampMs: chunk.timestampMs,
              dataBase64: chunk.dataBase64,
            });
          }
          if (!cancelledRef.current && !stoppedRef.current) {
            setState("recording");
          }
          break;
        }
        case "ack": {
          pendingChunksRef.current = pendingChunksRef.current.filter(
            (c) => c.seq !== msg.seq,
          );
          break;
        }
        case "partial_transcript": {
          if (cancelledRef.current || stoppedRef.current) return;
          setPartialTranscript(msg.text);
          break;
        }
        case "final_transcript": {
          if (cancelledRef.current) return;
          if (finalTimerRef.current) {
            clearTimeout(finalTimerRef.current);
            finalTimerRef.current = null;
          }
          setFinalTranscript(msg.text);
          setState("transcribing_done");
          onFinalRef.current(msg.text, msg.simulated);
          // 完成后清理 WS（录音资源已在 stop 时释放）
          closeWs();
          break;
        }
        case "cancelled": {
          // 服务端确认取消
          break;
        }
        case "error": {
          setErrorCode(msg.code);
          // 不可恢复错误：触发降级
          if (
            msg.code === "ASR_AUTH_FAILED" ||
            msg.code === "ASR_RATE_LIMITED" ||
            msg.code === "ASR_TIMEOUT" ||
            msg.code === "ASR_ERROR" ||
            msg.code === "INTERNAL_ERROR"
          ) {
            triggerFallback();
          }
          break;
        }
      }
    },
    [closeWs, sendWs, triggerFallback],
  );

  const connectWs = useCallback(
    (clientSessionId: string, mimeType: string, sampleRate: number): Promise<boolean> => {
      return new Promise((resolve) => {
        const ws = new WebSocket(buildWsUrl());
        wsRef.current = ws;

        connectTimerRef.current = setTimeout(() => {
          if (ws.readyState !== WebSocket.OPEN) {
            ws.close();
            resolve(false);
          }
        }, WS_CONNECT_TIMEOUT_MS);

        ws.onopen = () => {
          if (connectTimerRef.current) {
            clearTimeout(connectTimerRef.current);
            connectTimerRef.current = null;
          }
          // 发送 start
          const sent = sendWs({
            type: "start",
            clientSessionId,
            audio: {
              format: mimeTypeToFormat(mimeType),
              sampleRate,
            },
          });
          resolve(sent);
        };

        ws.onmessage = handleServerMessage;

        ws.onerror = () => {
          resolve(false);
        };

        ws.onclose = () => {
          // 用户主动 stop/cancel → 不重连不降级，由对应流程处理
          if (stoppedRef.current || cancelledRef.current) return;
          // 达到上限或离线 → 直接降级
          if (
            reconnectCountRef.current >= MAX_RECONNECT_ATTEMPTS ||
            (typeof navigator !== "undefined" && !navigator.onLine)
          ) {
            triggerFallback();
            return;
          }
          // 短断自动重连：指数退避
          reconnectCountRef.current += 1;
          setReconnectAttempt(reconnectCountRef.current);
          setState("connecting");
          const delayMs =
            RECONNECT_BASE_DELAY_MS * Math.pow(2, reconnectCountRef.current - 1);
          reconnectTimerRef.current = setTimeout(() => {
            reconnectTimerRef.current = null;
            // 重连期间被 cancel/stop → 放弃
            if (cancelledRef.current || stoppedRef.current) return;
            const cid = clientSessionIdRef.current;
            const mt = mimeTypeRef.current;
            if (!cid || !mt) {
              triggerFallback();
              return;
            }
            void connectWs(cid, mt, sampleRateRef.current).then((ok) => {
              if (ok) {
                // 重连成功：重置计数；未确认分片由 session_started 处理器自动补发
                reconnectCountRef.current = 0;
                setReconnectAttempt(0);
              }
              // 重连失败：onclose 会再次触发，进入下一轮重连决策
            });
          }, delayMs);
        };
      });
    },
    [handleServerMessage, sendWs, triggerFallback],
  );

  const start = useCallback(async () => {
    if (state !== "idle" && state !== "permission_denied") return;

    const mimeType = pickMimeType();
    if (!mimeType) {
      setState("permission_denied");
      return;
    }

    setState("requesting_permission");
    setPartialTranscript("");
    setFinalTranscript(null);
    setErrorCode(null);
    cancelledRef.current = false;
    stoppedRef.current = false;
    mimeTypeRef.current = mimeType;

    // 请求麦克风
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setState("permission_denied");
      return;
    }

    if (cancelledRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      setState("idle");
      return;
    }

    streamRef.current = stream;
    startedAtRef.current = Date.now();
    allChunksRef.current = [];
    pendingChunksRef.current = [];
    nextSeqRef.current = 1;
    clientSessionIdRef.current = `voice_${crypto.randomUUID().slice(0, 12)}`;

    // 探测浏览器实际采样率（AudioContext 创建读 sampleRate 后立即释放）
    sampleRateRef.current = await detectSampleRate();

    // 建立 WS
    setState("connecting");
    const connected = await connectWs(clientSessionIdRef.current, mimeType, sampleRateRef.current);
    if (!connected) {
      // WS 连接失败：直接进入降级录音（继续录完整音频，松开时走 Phase 2 上传）
      // 但 MediaRecorder 仍需要分片以累积完整音频
      startRecording(stream, mimeType, false);
      return;
    }

    // WS 连接成功：流式发送
    startRecording(stream, mimeType, true);

    // 90 秒上限
    maxTimerRef.current = setTimeout(() => {
      if (recorderRef.current?.state === "recording") {
        setState("stopping");
        recorderRef.current.stop();
      }
    }, MAX_DURATION_MS);
  }, [state, connectWs]);

  // MediaRecorder 启动：分片回调累积完整音频；streamMode=true 时同时发 WS
  const startRecording = useCallback(
    (stream: MediaStream, mimeType: string, streamMode: boolean) => {
      const recorder = new MediaRecorder(stream, { mimeType });
      recorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size === 0) return;
        allChunksRef.current.push(event.data);

        if (!streamMode) return;

        // 流式模式：base64 → 发送 audio_chunk
        const seq = nextSeqRef.current++;
        const timestampMs = Date.now() - startedAtRef.current;
        void blobToBase64(event.data)
          .then((dataBase64) => {
            const sessionId = sessionIdRef.current;
            if (!sessionId) {
              // session 未建立，先入未确认队列
              pendingChunksRef.current.push({ seq, timestampMs, dataBase64 });
              return;
            }
            const sent = sendWs({
              type: "audio_chunk",
              sessionId,
              seq,
              timestampMs,
              dataBase64,
            });
            if (!sent) {
              pendingChunksRef.current.push({ seq, timestampMs, dataBase64 });
            }
          })
          .catch(() => {
            // base64 失败：放弃该片的流式发送（完整音频仍累积，可降级）
          });
      };

      recorder.onstop = () => {
        releaseTracks();
        if (cancelledRef.current) {
          cleanup();
          setState("idle");
          setPartialTranscript("");
          return;
        }

        stoppedRef.current = true;
        const sessionId = sessionIdRef.current;
        const lastSeq = nextSeqRef.current - 1;

        if (!streamMode || !sessionId) {
          // 未走流式：直接降级
          triggerFallback();
          return;
        }

        // 发送 stop，等待 final
        const sent = sendWs({
          type: "stop",
          sessionId,
          lastSeq,
        });

        if (!sent) {
          triggerFallback();
          return;
        }

        // final 超时保护
        finalTimerRef.current = setTimeout(() => {
          triggerFallback();
        }, FINAL_TIMEOUT_MS);
      };

      recorder.start(CHUNK_TIMESLICE_MS);
      if (!streamMode) {
        setState("recording");
      }
    },
    [cleanup, releaseTracks, sendWs, triggerFallback],
  );

  const stop = useCallback(() => {
    if (state === "requesting_permission" || state === "connecting") {
      cancelledRef.current = true;
      // 取消待执行的重连
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      setReconnectAttempt(0);
      return;
    }
    if (state !== "recording") return;
    if (maxTimerRef.current) {
      clearTimeout(maxTimerRef.current);
      maxTimerRef.current = null;
    }
    // 取消待执行的重连（用户在重连等待期间 stop）
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    setReconnectAttempt(0);
    setState("stopping");
    recorderRef.current?.stop();
  }, [state]);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    if (maxTimerRef.current) {
      clearTimeout(maxTimerRef.current);
      maxTimerRef.current = null;
    }

    const sessionId = sessionIdRef.current;
    if (sessionId) {
      sendWs({ type: "cancel", sessionId });
    }

    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = null;
      recorder.stop();
    }

    cleanup();
    setState("idle");
    setPartialTranscript("");
    setFinalTranscript(null);
    setErrorCode(null);
  }, [cleanup, sendWs]);

  return {
    state,
    partialTranscript,
    finalTranscript,
    errorCode,
    reconnectAttempt,
    start,
    stop,
    cancel,
  };
}
