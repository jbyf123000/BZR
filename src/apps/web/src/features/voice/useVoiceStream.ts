// Phase 3 流式录音 hook：WebSocket 连接、PCM 分片发送、seq ack、partial/final 接收、降级 Phase 2
// 采集双轨制：AudioWorklet → PCM 裸流走 WS（火山要求）；MediaRecorder 并行录 webm/mp4 仅作降级兜底
// 重连：WS 短断后按 1s/2s/4s 最多 3 次重连，重连后全量 PCM 重放（seq 从 1），超限/离线走 Phase 2 fallback
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  VoiceStreamClientMessage,
  VoiceStreamServerMessage,
  VoiceStreamErrorCode,
} from "@bzr/shared";
import { pickMimeType } from "./useVoiceRecorder";
import { decideReconnect } from "../../lib/reconnect-policy";
import { shouldConfirmFallback } from "../../lib/voice-press-policy";
import type { VoiceRecorderState } from "./types";

const CHUNK_TIMESLICE_MS = 250;
const MAX_DURATION_MS = 90_000;
const WS_CONNECT_TIMEOUT_MS = 5_000;
const FINAL_TIMEOUT_MS = 10_000;
const PCM_SAMPLE_RATE = 16_000;
const PCM_WORKLET_URL = "/pcm-worklet.js";
const FLUSH_TIMEOUT_MS = 2_000;
const RECONNECT_MAX_ATTEMPTS = 3;
const RECONNECT_BASE_DELAY_MS = 1_000;
const SEND_ACK_TIMEOUT_MS = 2_000;
const SESSION_WAIT_MS = 2_000;

export interface VoiceStreamController {
  state: VoiceRecorderState;
  partialTranscript: string;
  finalTranscript: string | null;
  errorCode: VoiceStreamErrorCode | null;
  reconnectAttempt: number;
  start: () => Promise<void>;
  stop: () => void;
  cancel: () => void;
}

interface PendingChunk {
  seq: number;
  timestampMs: number;
  dataBase64: string;
}

// === 纯工具函数 ===
function buildWsUrl(): string {
  const p = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${p}//${window.location.host}/api/voice/stream`;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const SLICE = 0x8000;
  for (let i = 0; i < bytes.length; i += SLICE) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + SLICE)));
  }
  return btoa(binary);
}

function isAudioWorkletSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.AudioContext !== "undefined" &&
    "audioWorklet" in window.AudioContext.prototype
  );
}

let _reqId = 0;
function nextRequestId(): string {
  return `f${++_reqId}_${Date.now()}`;
}

export function useVoiceStream(options: {
  onFinal: (transcript: string, simulated: boolean, sessionId: string | null) => void;
  onFallbackToUpload: (blob: Blob, mimeType: string, durationMs: number, clientSessionId?: string) => void;
}): VoiceStreamController {
  const { onFinal, onFallbackToUpload } = options;

  const [state, setState] = useState<VoiceRecorderState>("idle");
  const [partialTranscript, setPartialTranscript] = useState("");
  const [finalTranscript, setFinalTranscript] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<VoiceStreamErrorCode | null>(null);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);

  // === Refs ===
  const wsRef = useRef<WebSocket | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const clientSessionIdRef = useRef<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const mimeTypeRef = useRef<string | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const pcmModeRef = useRef(false);
  const startedAtRef = useRef<number>(0);
  const nextSeqRef = useRef<number>(1);
  // 全量 PCM 历史（用于重连重放）+ 未确认队列
  const allPcmHistoryRef = useRef<PendingChunk[]>([]);
  const pendingChunksRef = useRef<PendingChunk[]>([]);
  const allChunksRef = useRef<Blob[]>([]);
  const cancelledRef = useRef(false);
  const stoppedRef = useRef(false);
  const shouldFallbackRef = useRef(false);
  const fallbackDoneRef = useRef(false);
  const fallbackRequestedRef = useRef(false);
  const destroyedRef = useRef(false);
  const cancelRequestedRef = useRef(false);
  const genRef = useRef(0);
  const socketGenRef = useRef(0);
  const reconnectCountRef = useRef(0);
  const isReconnectingRef = useRef(false);
  // 录音 completion Promise：在 startRecording 时创建，onstop 时 resolve
  const recorderCompletionResolveRef = useRef<(() => void) | null>(null);
  const recorderGenerationRef = useRef(0);
  // flush 状态追踪：flush 请求与 WS send 结果关联
  const flushStateRef = useRef<{
    resolve: (value: void) => void;
    reject: (reason: unknown) => void;
    pcmReceived: boolean;
    lastSendOk: boolean;
    timeout: ReturnType<typeof setTimeout>;
    requestId: string;
  } | null>(null);

  const stopInFlightRef = useRef(false);
  // 当前 socket 上已发送但未收到 ACK 的 seq 集合
  const sentUnackedSeqsRef = useRef(new Set<number>());

  const maxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onFinalRef = useRef(onFinal);
  const onFallbackRef = useRef(onFallbackToUpload);
  useEffect(() => { onFinalRef.current = onFinal; onFallbackRef.current = onFallbackToUpload; }, [onFinal, onFallbackToUpload]);

  useEffect(() => { destroyedRef.current = false; return () => { destroyedRef.current = true; }; }, []);

  // === 统一生命周期守卫 ===
  const guard = useCallback((gen: number): boolean => {
    return !destroyedRef.current && genRef.current === gen && !cancelledRef.current && !fallbackRequestedRef.current;
  }, []);

  // === 资源释放 ===
  const clearAllTimers = useCallback(() => {
    if (maxTimerRef.current) { clearTimeout(maxTimerRef.current); maxTimerRef.current = null; }
    if (finalTimerRef.current) { clearTimeout(finalTimerRef.current); finalTimerRef.current = null; }
    if (connectTimerRef.current) { clearTimeout(connectTimerRef.current); connectTimerRef.current = null; }
    if (reconnectTimerRef.current) { clearTimeout(reconnectTimerRef.current); reconnectTimerRef.current = null; }
  }, []);

  const releasePcmResources = useCallback(() => {
    if (workletNodeRef.current) {
      workletNodeRef.current.port.onmessage = null;
      workletNodeRef.current.disconnect();
      workletNodeRef.current = null;
    }
    if (gainNodeRef.current) { gainNodeRef.current.disconnect(); gainNodeRef.current = null; }
    if (sourceNodeRef.current) { sourceNodeRef.current.disconnect(); sourceNodeRef.current = null; }
    if (audioContextRef.current) { audioContextRef.current.close().catch(() => undefined); audioContextRef.current = null; }
    pcmModeRef.current = false;
    // 解决任何待处理的 flush（防止泄漏 Promise）
    if (flushStateRef.current) {
      clearTimeout(flushStateRef.current.timeout);
      flushStateRef.current.reject(new Error("cancelled"));
      flushStateRef.current = null;
    }
  }, []);

  const releaseTracks = useCallback(() => {
    releasePcmResources();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    recorderRef.current = null;
  }, [releasePcmResources]);

  const closeWs = useCallback(() => {
    if (wsRef.current) { try { wsRef.current.close(); } catch {} wsRef.current = null; }
  }, []);

  // === doFallback: 一次终态 ===
  const doFallback = useCallback(() => {
    if (fallbackDoneRef.current) return;
    fallbackDoneRef.current = true;
    fallbackRequestedRef.current = true;

    closeWs();
    releasePcmResources();

    const chunks = allChunksRef.current;
    const mimeType = mimeTypeRef.current ?? "audio/webm";
    const blob = new Blob(chunks, { type: mimeType });
    const durationMs = Date.now() - startedAtRef.current;
    if (
      !shouldConfirmFallback({
        chunkCount: chunks.length,
        blobSize: blob.size,
        durationMs,
      })
    ) {
      setState("idle");
      return;
    }
    setState("pending_retry");
    onFallbackRef.current(blob, mimeType, durationMs, clientSessionIdRef.current ?? undefined);
  }, [closeWs, releasePcmResources]);

  const waitForSessionId = useCallback(async (gen: number, timeoutMs: number): Promise<string | null> => {
    if (sessionIdRef.current) return sessionIdRef.current;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!guard(gen) || cancelledRef.current) return sessionIdRef.current;
      if (sessionIdRef.current) return sessionIdRef.current;
      await new Promise((r) => setTimeout(r, 50));
    }
    return sessionIdRef.current;
  }, [guard]);

  // === initiateFallback: 异步等待 recorder finalization ===
  const initiateFallback = useCallback(async (gen: number) => {
    if (fallbackDoneRef.current || !guard(gen)) return;
    fallbackRequestedRef.current = true;
    stopInFlightRef.current = true;
    shouldFallbackRef.current = true;

    closeWs();
    releasePcmResources();
    reconnectCountRef.current = 0;
    setReconnectAttempt(0);

    // 等待 recorder 的 completion Promise（已在 startRecording 时建立）
    // 不再次调用 stop()——completion 由 onstop 自然触发或已在等待中
    if (!stoppedRef.current) {
      // 如果 recorder 还在运行，stop 它且等待 completion
      const r = recorderRef.current;
      if (r && r.state !== "inactive") {
        // onstop 中会 resolve recorderCompletionResolveRef
        r.stop();
      }
    }
    // completion resolver 在 startRecording 时已建立，onstop 会 resolve
    // 如果 stoppedRef 已 true 但 resolve 尚未触发（另一个 stop 已调用），
    // 需要等待当前 pending 的 completion
    if (recorderCompletionResolveRef.current) {
      await new Promise<void>((resolve) => {
        const orig = recorderCompletionResolveRef.current;
        recorderCompletionResolveRef.current = () => { orig?.(); resolve(); };
      });
    }
    if (!fallbackDoneRef.current) doFallback();
  }, [closeWs, releasePcmResources, doFallback, guard]);

  const cleanState = useCallback(() => {
    clearAllTimers();
    closeWs();
    releaseTracks();
    sessionIdRef.current = null;
    clientSessionIdRef.current = null;
    nextSeqRef.current = 1;
    pendingChunksRef.current = [];
    allPcmHistoryRef.current = [];
    allChunksRef.current = [];
    shouldFallbackRef.current = false;
    fallbackDoneRef.current = false;
    fallbackRequestedRef.current = false;
    cancelRequestedRef.current = false;
    reconnectCountRef.current = 0;
    isReconnectingRef.current = false;
    stopInFlightRef.current = false;
    sentUnackedSeqsRef.current.clear();
    setReconnectAttempt(0);
  }, [clearAllTimers, closeWs, releaseTracks]);

  // 组件卸载（unmount）——至多选一个终态
  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      fallbackDoneRef.current = true;
      const r = recorderRef.current;
      if (r && r.state !== "inactive") {
        // unmount 时立即释放，不触发 fallback
        recorderCompletionResolveRef.current?.();
        recorderCompletionResolveRef.current = null;
        r.onstop = null;
      }
      cleanState();
    };
  }, [cleanState]);

  const sendWs = useCallback((msg: VoiceStreamClientMessage): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(msg));
      // 跟踪 audio_chunk seq 用于 ACK barrier
      if (msg.type === "audio_chunk") {
        sentUnackedSeqsRef.current.add(msg.seq);
      }
      return true;
    } catch {
      return false;
    }
  }, []);

  // === handleServerMessage ===
  const handleServerMessage = useCallback(
    (raw: MessageEvent, gen: number) => {
      if (!guard(gen) || fallbackRequestedRef.current) return;

      let msg: VoiceStreamServerMessage;
      try { msg = JSON.parse(raw.data as string); } catch { return; }

      switch (msg.type) {
        case "session_started": {
          if (!guard(gen) || fallbackRequestedRef.current) return;
          sessionIdRef.current = msg.sessionId;
          // 清空上一 socket 的未 ACK 集合（新连接独立跟踪 replay seq）
          sentUnackedSeqsRef.current.clear();

          /** 统一重放策略：每次 session_started（初连/重连）都使用 PCM 历史的不可变原始 seq
           *  确保不因重连重新编号。live 数据排在历史之后。
           *  重放成功按 seq 移除 pending（若有），失败则去重加入 pending。 */
          historyReplay: {
            const history = allPcmHistoryRef.current;
            if (history.length === 0) break historyReplay;
            for (const chunk of history) {
              const ok = sendWs({ type: "audio_chunk", sessionId: msg.sessionId, seq: chunk.seq, timestampMs: chunk.timestampMs, dataBase64: chunk.dataBase64 });
              if (ok) {
                // 发送成功，移除 pending 中对应 seq（仅用于 ACK barrier 排重）
                pendingChunksRef.current = pendingChunksRef.current.filter((p) => p.seq !== chunk.seq);
              } else if (!pendingChunksRef.current.some((p) => p.seq === chunk.seq)) {
                // 发送失败且不在 pending 中，去重加入
                pendingChunksRef.current.push(chunk);
              }
            }
            isReconnectingRef.current = false;
          }

          reconnectCountRef.current = 0;
          setReconnectAttempt(0);

          if (!cancelledRef.current && !stoppedRef.current) setState("recording");
          break;
        }
        case "ack": {
          pendingChunksRef.current = pendingChunksRef.current.filter((c) => c.seq !== msg.seq);
          sentUnackedSeqsRef.current.delete(msg.seq);
          break;
        }
        case "partial_transcript": {
          if (!guard(gen) || cancelledRef.current || stoppedRef.current) return;
          setPartialTranscript(msg.text);
          break;
        }
        case "final_transcript": {
          if (!guard(gen) || cancelledRef.current || fallbackRequestedRef.current) return;
          if (finalTimerRef.current) { clearTimeout(finalTimerRef.current); finalTimerRef.current = null; }
          setFinalTranscript(msg.text);
          setState("transcribing_done");
          onFinalRef.current(msg.text, msg.simulated, sessionIdRef.current ?? msg.sessionId ?? null);
          closeWs();
          stopInFlightRef.current = false;
          break;
        }
        case "cancelled": {
          if (!guard(gen)) return;
          break;
        }
        case "error": {
          if (!guard(gen) || fallbackRequestedRef.current) return;
          setErrorCode(msg.code);
          fallbackRequestedRef.current = true;
          fallbackDoneRef.current = true;
          if (finalTimerRef.current) {
            clearTimeout(finalTimerRef.current);
            finalTimerRef.current = null;
          }
          closeWs();
          releaseTracks();
          setState("asr_error");
          break;
        }
      }
    },
    [closeWs, sendWs, initiateFallback, guard, releaseTracks],
  );

  // === reconnectWs: 重连 ===
  const reconnectWs = useCallback(async (cid: string, format: string, sampleRate: number, gen: number) => {
    if (!guard(gen) || cancelledRef.current || stoppedRef.current) return false;

    isReconnectingRef.current = true;
    const ws = new WebSocket(buildWsUrl());
    wsRef.current = ws;

    return new Promise<boolean>((resolve) => {
      connectTimerRef.current = setTimeout(() => {
        if (ws.readyState !== WebSocket.OPEN) { ws.close(); resolve(false); }
      }, WS_CONNECT_TIMEOUT_MS);

      ws.onopen = () => {
        if (connectTimerRef.current) { clearTimeout(connectTimerRef.current); connectTimerRef.current = null; }
        if (!guard(gen) || wsRef.current !== ws) { ws.close(); resolve(false); return; }
        ws.send(JSON.stringify({ type: "start", clientSessionId: cid, audio: { format, sampleRate } }));
        resolve(true);
      };

      ws.onerror = () => resolve(false);

      ws.onmessage = (e) => {
        if (!guard(gen) || wsRef.current !== ws) return;
        handleServerMessage(e, gen);
      };

      ws.onclose = () => {
        if (!guard(gen) || wsRef.current !== ws) return;
        const decision = decideReconnect({
          cancelled: false, stopped: false,
          attempt: reconnectCountRef.current,
          online: typeof navigator === "undefined" ? true : navigator.onLine,
          maxAttempts: RECONNECT_MAX_ATTEMPTS, baseDelayMs: RECONNECT_BASE_DELAY_MS,
        });
        if (decision.action === "reconnect") {
          reconnectCountRef.current = decision.nextAttempt;
          setReconnectAttempt(decision.nextAttempt);
          connectTimerRef.current = setTimeout(() => {
            connectTimerRef.current = null;
            void reconnectWs(cid, format, sampleRate, gen);
          }, decision.delayMs);
        } else {
          stopInFlightRef.current = true;
          void initiateFallback(gen);
        }
      };
    });
  }, [handleServerMessage, sendWs, initiateFallback, guard]);

  // === connectWs: 首次连接 ===
  const connectWs = useCallback(
    async (cid: string, format: string, sampleRate: number, gen: number): Promise<boolean> => {
      if (!guard(gen)) return false;

      return new Promise<boolean>((resolve) => {
        const ws = new WebSocket(buildWsUrl());
        wsRef.current = ws;

        connectTimerRef.current = setTimeout(() => {
          if (ws.readyState !== WebSocket.OPEN) { ws.close(); resolve(false); }
        }, WS_CONNECT_TIMEOUT_MS);

        ws.onopen = () => {
          if (connectTimerRef.current) { clearTimeout(connectTimerRef.current); connectTimerRef.current = null; }

          // connecting cancel → 直接关闭
          if (cancelRequestedRef.current && clientSessionIdRef.current) {
            ws.close(); wsRef.current = null;
            resolve(false);
            return;
          }

          if (!guard(gen) || wsRef.current !== ws) { ws.close(); resolve(false); return; }

          ws.onmessage = (e) => {
            if (wsRef.current !== ws || !guard(gen)) return;
            handleServerMessage(e, gen);
          };
          const sent = sendWs({ type: "start", clientSessionId: cid, audio: { format, sampleRate } });
          resolve(sent);
        };

        ws.onerror = () => resolve(false);

        ws.onclose = () => {
          if (!guard(gen) || stopInFlightRef.current || wsRef.current !== ws) return;
          const decision = decideReconnect({
            cancelled: false, stopped: false, attempt: reconnectCountRef.current,
            online: typeof navigator === "undefined" ? true : navigator.onLine,
            maxAttempts: RECONNECT_MAX_ATTEMPTS, baseDelayMs: RECONNECT_BASE_DELAY_MS,
          });
          if (decision.action === "reconnect") {
            reconnectCountRef.current = decision.nextAttempt;
            setReconnectAttempt(decision.nextAttempt);
            setState("connecting");
            reconnectTimerRef.current = setTimeout(() => {
              reconnectTimerRef.current = null;
              void reconnectWs(cid, format, sampleRate, gen);
            }, decision.delayMs);
          } else {
            void initiateFallback(gen);
          }
        };
      });
    },
    [handleServerMessage, sendWs, initiateFallback, reconnectWs, guard],
  );

  // === setupPcmPipeline ===
  const setupPcmPipeline = useCallback(
    async (stream: MediaStream, gen: number): Promise<void> => {
      if (!guard(gen)) throw new Error("生命周期已过期");

      const ctx = new AudioContext({ sampleRate: PCM_SAMPLE_RATE });
      try {
        await ctx.resume();
        if (!guard(gen)) { await ctx.close(); throw new Error("生命周期已过期"); }

        await ctx.audioWorklet.addModule(PCM_WORKLET_URL);
        if (!guard(gen)) { await ctx.close(); throw new Error("生命周期已过期"); }

        const source = ctx.createMediaStreamSource(stream);
        const workletNode = new AudioWorkletNode(ctx, "pcm-recorder");
        const gainNode = ctx.createGain();
        gainNode.gain.value = 0;

        workletNode.port.onmessage = (event: MessageEvent) => {
          const data = event.data;
          // Flushed 确认：匹配 requestId，只有 WS send 成功后 resolve
          if (data && typeof data === "object" && data.type === "flushed" && flushStateRef.current) {
            if (typeof data.requestId !== "string" || data.requestId !== flushStateRef.current.requestId) return;
            const fs = flushStateRef.current;
            clearTimeout(fs.timeout);
            flushStateRef.current = null;
            if (!fs.pcmReceived || fs.lastSendOk) {
              fs.resolve();
            } else {
              fs.reject(new Error("flush ws send failed"));
            }
            return;
          }
          // PCM 数据
          if (!pcmModeRef.current || !guard(gen)) return;
          if (!(data instanceof ArrayBuffer)) return;

          const seq = nextSeqRef.current++;
          const ts = Date.now() - startedAtRef.current;
          const b64 = arrayBufferToBase64(data);
          const chunk: PendingChunk = { seq, timestampMs: ts, dataBase64: b64 };

          allPcmHistoryRef.current.push(chunk);

          const sid = sessionIdRef.current;
          if (!sid) { pendingChunksRef.current.push(chunk); return; }
          const sent = sendWs({ type: "audio_chunk", sessionId: sid, seq, timestampMs: ts, dataBase64: b64 });

          // flush 关联：记录最后一次 send 结果
          if (flushStateRef.current) {
            flushStateRef.current.pcmReceived = true;
            flushStateRef.current.lastSendOk = sent;
          }

          if (!sent) {
            pendingChunksRef.current.push(chunk);
          }
        };

        source.connect(workletNode);
        workletNode.connect(gainNode);
        gainNode.connect(ctx.destination);

        audioContextRef.current = ctx;
        sourceNodeRef.current = source;
        workletNodeRef.current = workletNode;
        gainNodeRef.current = gainNode;
        pcmModeRef.current = true;
      } catch (err) {
        await ctx.close().catch(() => undefined);
        throw err;
      }
    },
    [sendWs, guard],
  );

  // === workletFlush: 发送 flush 请求，仅在尾包 WS send 成功后 resolve ===
  const workletFlush = useCallback(async (gen: number): Promise<void> => {
    const node = workletNodeRef.current;
    if (!node || !pcmModeRef.current || !guard(gen)) return;
    const reqId = nextRequestId();
    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (flushStateRef.current) {
          flushStateRef.current = null;
          reject(new Error("flush timeout"));
        }
      }, FLUSH_TIMEOUT_MS);
      flushStateRef.current = { resolve, reject, pcmReceived: false, lastSendOk: false, timeout, requestId: reqId };
      node.port.postMessage({ type: "flush", requestId: reqId });
    });
  }, [guard]);

  // === startRecording ===
  const startRecording = useCallback(
    (stream: MediaStream, mimeType: string, streamMode: boolean, gen: number, recordingGen: number) => {
      if (!guard(gen) || cancelledRef.current) return;

      const recorder = new MediaRecorder(stream, { mimeType });
      recorderRef.current = recorder;

      // 在 stop() 被调用前建立 completion Promise
      recorderCompletionResolveRef.current = null;
      const completionPromise = new Promise<void>((resolve) => {
        recorderCompletionResolveRef.current = resolve;
      });

      recorder.ondataavailable = (event) => {
        // generation 检查：防止污染下一会话
        if (genRef.current !== recordingGen) return;
        if (event.data.size === 0) return;
        allChunksRef.current.push(event.data);
      };

      recorder.onstop = async () => {
        // generation 检查：防止污染下一会话
        if (genRef.current !== recordingGen) return;

        releaseTracks();
        stoppedRef.current = true;

        // 先 resolve completion Promise
        const resolveCompletion = recorderCompletionResolveRef.current;
        recorderCompletionResolveRef.current = null;
        resolveCompletion?.();

        if (cancelledRef.current) { cleanState(); setState("idle"); setPartialTranscript(""); return; }

        if (shouldFallbackRef.current) { doFallback(); return; }

        let sessionId = sessionIdRef.current;
        if (streamMode && !sessionId) {
          sessionId = await waitForSessionId(recordingGen, SESSION_WAIT_MS);
        }
        if (!streamMode || !sessionId) { doFallback(); return; }

        const lastSeq = nextSeqRef.current - 1;

        // ACK barrier：先重发 pending chunk，然后仅跟踪 sentUnackedSeqsRef
        // pending 按 seq 去重，重发成功即时移除并进入 sentUnacked
        if (lastSeq > 0 || pendingChunksRef.current.length > 0) {
          // 按 seq 升序重发 pending
          for (const pchunk of [...pendingChunksRef.current].sort((a, b) => a.seq - b.seq)) {
            const ok = sendWs({ type: "audio_chunk", sessionId, seq: pchunk.seq, timestampMs: pchunk.timestampMs, dataBase64: pchunk.dataBase64 });
            if (ok) {
              pendingChunksRef.current = pendingChunksRef.current.filter((p) => p.seq !== pchunk.seq);
            }
          }

          // 全部需确认 seq（仅 sentUnacked）
          const allNeedAck = new Set<number>();
          for (const c of allPcmHistoryRef.current) { if (c.seq <= lastSeq) allNeedAck.add(c.seq); }
          // pending 中未被 sentUnacked 覆盖的也加入
          for (const c of pendingChunksRef.current) { if (!sentUnackedSeqsRef.current.has(c.seq)) allNeedAck.add(c.seq); }

          if (allNeedAck.size > 0) {
            let ackOk = false;
            for (let waited = 0; waited < SEND_ACK_TIMEOUT_MS; waited += 50) {
              // 仅检查 sentUnacked（pending 为重发后已进入 sentUnacked）
              const unacked = [...allNeedAck].filter((s) => sentUnackedSeqsRef.current.has(s) || pendingChunksRef.current.some((p) => p.seq === s));
              if (unacked.length === 0) { ackOk = true; break; }
              // 每轮按序重试仍 pending 的 chunk
              for (const pchunk of [...pendingChunksRef.current].sort((a, b) => a.seq - b.seq)) {
                const ok = sendWs({ type: "audio_chunk", sessionId, seq: pchunk.seq, timestampMs: pchunk.timestampMs, dataBase64: pchunk.dataBase64 });
                if (ok) pendingChunksRef.current = pendingChunksRef.current.filter((p) => p.seq !== pchunk.seq);
              }
              await new Promise((r) => setTimeout(r, 50));
              if (cancelledRef.current) { cleanState(); setState("idle"); return; }
            }
            if (!ackOk) {
              shouldFallbackRef.current = true;
              doFallback();
              return;
            }
          }
        }

        if (!sendWs({ type: "stop", sessionId, lastSeq })) { doFallback(); return; }

        finalTimerRef.current = setTimeout(() => { doFallback(); }, FINAL_TIMEOUT_MS);
      };

      recorder.start(CHUNK_TIMESLICE_MS);
      if (!streamMode) setState("recording");
    },
    [cleanState, releaseTracks, sendWs, doFallback, guard, waitForSessionId],
  );

  // ========== 公开方法 ==========

  const start = useCallback(async () => {
    if (state !== "idle" && state !== "permission_denied") return;
    if (destroyedRef.current) return;

    const gen = ++genRef.current;
    const recordingGen = gen;
    stopInFlightRef.current = false;

    const mimeType = pickMimeType();
    if (!mimeType) { setState("permission_denied"); return; }

    setState("requesting_permission");
    setPartialTranscript(""); setFinalTranscript(null); setErrorCode(null);
    cancelledRef.current = false; stoppedRef.current = false;
    shouldFallbackRef.current = false; fallbackDoneRef.current = false;
    fallbackRequestedRef.current = false; cancelRequestedRef.current = false;
    reconnectCountRef.current = 0; isReconnectingRef.current = false;
    setReconnectAttempt(0);
    mimeTypeRef.current = mimeType;

    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { setState("permission_denied"); return; }
    if (!guard(gen) || cancelledRef.current || stoppedRef.current) { stream.getTracks().forEach((t) => t.stop()); return; }

    streamRef.current = stream;
    startedAtRef.current = Date.now();
    allChunksRef.current = []; pendingChunksRef.current = []; allPcmHistoryRef.current = [];
    nextSeqRef.current = 1;
    clientSessionIdRef.current = `voice_${crypto.randomUUID().slice(0, 12)}`;

    if (!isAudioWorkletSupported()) { startRecording(stream, mimeType, false, gen, recordingGen); return; }

    try { await setupPcmPipeline(stream, gen); }
    catch {
      if (!guard(gen)) return;
      startRecording(stream, mimeType, false, gen, recordingGen); return;
    }
    if (!guard(gen)) { releaseTracks(); return; }

    setState("connecting");
    // 清空前一流未 ACK 集合（新会话独立）
    sentUnackedSeqsRef.current.clear();
    startRecording(stream, mimeType, true, gen, recordingGen);

    const connected = await connectWs(clientSessionIdRef.current, "pcm", PCM_SAMPLE_RATE, gen);
    if (!guard(gen)) return;
    if (stoppedRef.current) {
      if (connected) {
        const sid = await waitForSessionId(gen, SESSION_WAIT_MS);
        if (!guard(gen)) return;
        if (sid) {
          setState("stopping");
          recorderRef.current?.stop();
          return;
        }
      }
      releaseTracks();
      cleanState();
      setState("idle");
      return;
    }
    if (!connected) {
      const r = recorderRef.current;
      if (r && r.state === "recording") {
        shouldFallbackRef.current = true;
        r.stop();
      } else if (!stoppedRef.current) {
        releaseTracks();
      }
      return;
    }

    maxTimerRef.current = setTimeout(() => {
      if (recorderRef.current?.state === "recording") { setState("stopping"); recorderRef.current.stop(); }
    }, MAX_DURATION_MS);
  }, [state, connectWs, setupPcmPipeline, startRecording, releaseTracks, cleanState, guard, waitForSessionId]);

  const stop = useCallback(async () => {
    if (state === "requesting_permission" || state === "connecting") {
      stoppedRef.current = true;
      stopInFlightRef.current = true;
      return;
    }
    if (state !== "recording") return;
    if (maxTimerRef.current) { clearTimeout(maxTimerRef.current); maxTimerRef.current = null; }
    const gen = genRef.current;
    stopInFlightRef.current = true;

    if (pcmModeRef.current && guard(gen)) {
      try {
        await workletFlush(gen);
      } catch {
        if (guard(gen)) { const r = recorderRef.current; if (r && r.state === "recording") { shouldFallbackRef.current = true; r.stop(); } }
        return;
      }
    }
    if (!guard(gen)) return;
    setState("stopping");
    recorderRef.current?.stop();
  }, [state, workletFlush, guard]);

  const cancel = useCallback(() => {
    cancelledRef.current = true; stopInFlightRef.current = true;
    if (reconnectTimerRef.current) { clearTimeout(reconnectTimerRef.current); reconnectTimerRef.current = null; }
    if (maxTimerRef.current) { clearTimeout(maxTimerRef.current); maxTimerRef.current = null; }

    // 仅在收到 session_started 后发 cancel；之前只关闭连接
    const sid = sessionIdRef.current;
    if (sid) {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        if (!sendWs({ type: "cancel", sessionId: sid })) { closeWs(); }
      } else if (ws && ws.readyState === WebSocket.CONNECTING) {
        cancelRequestedRef.current = true;
        // connecting cancel：connectWs onopen 会直接关闭
      } else {
        closeWs();
      }
    } else {
      closeWs();
    }

    const r = recorderRef.current;
    if (r && r.state !== "inactive") {
      // resolve completion promise to unblock any waiters
      recorderCompletionResolveRef.current?.();
      recorderCompletionResolveRef.current = null;
      r.onstop = null;
      r.stop();
    }

    releasePcmResources(); clearAllTimers();
    sessionIdRef.current = null; nextSeqRef.current = 1;
    pendingChunksRef.current = []; allPcmHistoryRef.current = []; allChunksRef.current = [];
    shouldFallbackRef.current = false; fallbackDoneRef.current = false; fallbackRequestedRef.current = false;
    setState("idle"); setPartialTranscript(""); setFinalTranscript(null); setErrorCode(null);
  }, [sendWs, closeWs, releasePcmResources, clearAllTimers]);

  return { state, partialTranscript, finalTranscript, errorCode, reconnectAttempt, start, stop, cancel };
}
