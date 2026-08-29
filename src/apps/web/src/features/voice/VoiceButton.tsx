import { useEffect, useRef, useState } from "react";
import {
  shouldStartHoldTimer,
  type VoicePressMode,
} from "../../lib/voice-press-policy";
import type { VoiceRecorderState } from "./types";
import type { CapturePurpose } from "../../lib/student-match";

const HOLD_MS = 280;

interface VoiceButtonProps {
  state: VoiceRecorderState;
  purpose?: CapturePurpose;
  disabled?: boolean;
  onPressStart: () => void;
  onPressEnd: () => void;
  onCancel: () => void;
}

export function VoiceButton({
  state,
  purpose = "record",
  disabled = false,
  onPressStart,
  onPressEnd,
  onCancel,
}: VoiceButtonProps) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const modeRef = useRef<VoicePressMode>("idle");
  const pointerDownRef = useRef(false);
  const [mode, setMode] = useState<VoicePressMode>("idle");

  const clearHoldTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const resetMode = () => {
    clearHoldTimer();
    pointerDownRef.current = false;
    modeRef.current = "idle";
    setMode("idle");
  };

  const armHoldIfRecording = () => {
    if (timerRef.current) return;
    if (
      !shouldStartHoldTimer({
        mode: modeRef.current,
        pointerDown: pointerDownRef.current,
        recording: state === "recording",
      })
    ) {
      return;
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (
        shouldStartHoldTimer({
          mode: modeRef.current,
          pointerDown: pointerDownRef.current,
          recording: true,
        })
      ) {
        modeRef.current = "hold";
        setMode("hold");
      }
    }, HOLD_MS);
  };

  useEffect(() => {
    if (
      state === "idle" ||
      state === "transcribing_done" ||
      state === "pending_retry" ||
      state === "permission_denied" ||
      state === "asr_error"
    ) {
      resetMode();
      return;
    }
    armHoldIfRecording();
  }, [state]);

  useEffect(() => () => clearHoldTimer(), []);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (disabled) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    if (modeRef.current === "toggle") {
      onPressEnd();
      resetMode();
      return;
    }

    if (modeRef.current !== "idle") return;

    pointerDownRef.current = true;
    modeRef.current = "arming";
    setMode("arming");
    onPressStart();
    armHoldIfRecording();
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (disabled) return;
    e.preventDefault();
    pointerDownRef.current = false;
    clearHoldTimer();

    if (modeRef.current === "arming") {
      modeRef.current = "toggle";
      setMode("toggle");
      return;
    }

    if (modeRef.current === "hold") {
      onPressEnd();
      resetMode();
    }
  };

  const handlePointerCancel = (e: React.PointerEvent) => {
    if (disabled) return;
    e.preventDefault();
    pointerDownRef.current = false;
    clearHoldTimer();

    if (modeRef.current === "arming") {
      modeRef.current = "toggle";
      setMode("toggle");
      return;
    }

    if (modeRef.current === "hold") {
      onCancel();
      resetMode();
    }
  };

  const buttonText = disabled
    ? "模拟识别已停用"
    : getButtonText(state, mode, purpose);
  const buttonClass = `${getButtonClass(state, purpose)}${disabled ? " voice-button--disabled" : ""}`;

  return (
    <div className="voice-button-wrapper">
      <button
        className={buttonClass}
        disabled={disabled}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onContextMenu={(e) => e.preventDefault()}
      >
        <span className="voice-button__text">{buttonText}</span>
      </button>
    </div>
  );
}

function getButtonText(
  state: VoiceRecorderState,
  mode: VoicePressMode,
  purpose: CapturePurpose,
): string {
  if (state === "stopping") return purpose === "query" ? "查询中..." : "整理中...";
  if (state === "connecting" || state === "requesting_permission") {
    return "正在开始...";
  }
  if (state === "recording") {
    return mode === "toggle" ? "点击结束" : "松开结束";
  }
  return purpose === "query" ? "点击或按住查询" : "点击或按住说话";
}

function getButtonClass(state: VoiceRecorderState, purpose: CapturePurpose): string {
  const base = "voice-button";
  if (state === "recording") return `${base} voice-button--recording`;
  if (state === "permission_denied") return `${base} voice-button--error`;
  if (state === "transcribing_done") {
    return purpose === "query" ? `${base} voice-button--query` : `${base} voice-button--success`;
  }
  return purpose === "query" ? `${base} voice-button--query` : base;
}
