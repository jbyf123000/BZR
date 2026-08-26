// 录音 hook：MIME 检测、getUserMedia、MediaRecorder、90s 上限、取消、资源释放
// 录音完成后存入 IndexedDB 队列并触发上传
// Phase 3 起此 hook 主要承担降级路径：流式失败时由 useVoiceStream 触发 fallbackSaveAndUpload
import { useCallback, useEffect, useRef, useState } from "react";
import { putRecording } from "../../lib/voice-queue";
import { uploadRecording } from "./upload";
import type { VoiceRecorderState } from "./types";

const MAX_DURATION_MS = 90_000;

// 探测浏览器支持的录音 MIME 类型
export function pickMimeType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return null;
}

export interface VoiceRecorderController {
  state: VoiceRecorderState;
  transcript: string;
  start: () => Promise<void>;
  stop: () => void;
  cancel: () => void;
  // Phase 3 降级入口：流式失败时，把已录好的完整音频交给 Phase 2 路径
  // clientSessionId 可选，与流式路径共用幂等键
  fallbackSaveAndUpload: (
    blob: Blob,
    mimeType: string,
    durationMs: number,
    clientSessionId?: string,
  ) => Promise<void>;
}

export function useVoiceRecorder(options: {
  onUploaded: (transcript: string, voiceSessionId: string, simulated: boolean) => void;
}): VoiceRecorderController {
  const { onUploaded } = options;
  const [state, setState] = useState<VoiceRecorderState>("idle");
  const [transcript, setTranscript] = useState("");

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const cancelledRef = useRef(false);
  const releaseRequestedRef = useRef(false);
  const maxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mimeTypeRef = useRef<string | null>(null);
  const startedAtRef = useRef<number>(0);
  const onUploadedRef = useRef(onUploaded);
  const destroyedRef = useRef(false);
  const genRef = useRef(0);

  useEffect(() => {
    onUploadedRef.current = onUploaded;
  }, [onUploaded]);

  const clearMaxTimer = useCallback(() => {
    if (maxTimerRef.current) {
      clearTimeout(maxTimerRef.current);
      maxTimerRef.current = null;
    }
  }, []);

  const releaseTracks = useCallback(() => {
    clearMaxTimer();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    mediaRecorderRef.current = null;
    chunksRef.current = [];
  }, [clearMaxTimer]);

  // 组件卸载时释放资源
  useEffect(() => {
    destroyedRef.current = false;
    return () => {
      destroyedRef.current = true;
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.onstop = null;
        recorder.stop();
      }
      releaseTracks();
    };
  }, [releaseTracks]);

  const handleStop = useCallback(async () => {
    if (cancelledRef.current) {
      releaseTracks();
      setTranscript("");
      setState("idle");
      return;
    }

    // 先从 chunks 创建 Blob，再释放资源（releaseTracks 会清空 chunksRef）
    const mimeType = mimeTypeRef.current ?? "audio/webm";
    const blob = new Blob(chunksRef.current, { type: mimeType });
    const durationMs = Date.now() - startedAtRef.current;

    releaseTracks();

    // 空录音不存队列
    if (blob.size === 0) {
      setTranscript("");
      setState("idle");
      return;
    }

    const gen = ++genRef.current;
    const clientSessionId = `voice_${crypto.randomUUID().slice(0, 12)}`;
    const item = {
      id: clientSessionId,
      blob,
      mimeType,
      durationMs,
      createdAt: new Date().toISOString(),
      status: "pending" as const,
    };

    // 先持久化到 IndexedDB（不丢录音），再尝试上传
    try {
      await putRecording(item);
    } catch {
      // IndexedDB 不可用仍尝试上传，但无法恢复
    }

    if (destroyedRef.current || genRef.current !== gen) return;

    setState("transcribing_done");
    setTranscript("正在上传录音...");

    try {
      const result = await uploadRecording(item);
      if (destroyedRef.current || genRef.current !== gen) return;
      setTranscript(result.transcript);
      onUploadedRef.current(result.transcript, result.voiceSessionId, result.simulated);
    } catch {
      // 上传失败：录音已保留在队列，UploadQueue 组件提示重试
      setTranscript("录音已保留，可在下方待上传列表重试。");
    }
  }, [releaseTracks]);

  const start = useCallback(async () => {
    if (state !== "idle" && state !== "permission_denied") return;

    const mimeType = pickMimeType();
    if (!mimeType) {
      setState("permission_denied");
      setTranscript("当前浏览器不支持录音。");
      return;
    }

    setState("requesting_permission");
    cancelledRef.current = false;
    releaseRequestedRef.current = false;
    mimeTypeRef.current = mimeType;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // 按下后权限弹窗未完成就松开/取消
      if (cancelledRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        setState("idle");
        return;
      }

      const mediaRecorder = new MediaRecorder(stream, { mimeType });
      streamRef.current = stream;
      mediaRecorderRef.current = mediaRecorder;
      chunksRef.current = [];
      startedAtRef.current = Date.now();

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };

      mediaRecorder.onstop = () => {
        void handleStop();
      };

      // 90 秒上限自动停止
      clearMaxTimer();
      maxTimerRef.current = setTimeout(() => {
        if (mediaRecorderRef.current?.state === "recording") {
          setState("stopping");
          mediaRecorderRef.current.stop();
        }
      }, MAX_DURATION_MS);

      mediaRecorder.start(100);

      if (releaseRequestedRef.current) {
        setState("stopping");
        mediaRecorder.stop();
      } else {
        setState("recording");
      }
    } catch {
      releaseTracks();
      setState("permission_denied");
      setTranscript("无法使用麦克风，请检查浏览器权限后重试。");
    }
  }, [handleStop, releaseTracks, state, clearMaxTimer]);

  const stop = useCallback(() => {
    if (state === "requesting_permission") {
      releaseRequestedRef.current = true;
      return;
    }
    if (state !== "recording") return;
    clearMaxTimer();
    setState("stopping");
    mediaRecorderRef.current?.stop();
  }, [state, clearMaxTimer]);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    clearMaxTimer();
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = null;
      recorder.stop();
    }
    releaseTracks();
    setTranscript("");
    setState("idle");
  }, [releaseTracks, clearMaxTimer]);

  // Phase 3 降级入口：流式失败时，把已录好的完整音频存 IndexedDB 并触发上传
  // 沿用流式路径的 clientSessionId（若提供），保证降级与流式共用同一幂等键
  const fallbackSaveAndUpload = useCallback(
    async (blob: Blob, mimeType: string, durationMs: number, clientSessionId?: string) => {
      if (blob.size === 0) {
        setState("idle");
        return;
      }
      const sessionId = clientSessionId ?? `voice_${crypto.randomUUID().slice(0, 12)}`;
      const item = {
        id: sessionId,
        blob,
        mimeType,
        durationMs,
        createdAt: new Date().toISOString(),
        status: "pending" as const,
      };

      try {
        await putRecording(item);
      } catch {
        // IndexedDB 不可用仍尝试上传
      }

      // cancel/unmount 后的迟到回调
      if (cancelledRef.current || releaseRequestedRef.current || destroyedRef.current) {
        setState("idle");
        return;
      }

      setState("transcribing_done");
      setTranscript("流式识别不可用，已为您保留录音并通过备用通道上传。");

      try {
        const result = await uploadRecording(item);
        if (cancelledRef.current || releaseRequestedRef.current || destroyedRef.current) {
          setState("idle");
          return;
        }
        setTranscript(result.transcript);
        onUploadedRef.current(result.transcript, result.voiceSessionId, result.simulated);
      } catch {
        setTranscript("录音已保留，可在下方待上传列表重试。");
      }
    },
    [],
  );

  return { state, transcript, start, stop, cancel, fallbackSaveAndUpload };
}
