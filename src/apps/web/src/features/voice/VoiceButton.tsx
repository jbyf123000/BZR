import { useEffect, useRef, useState } from "react";
import type { VoiceRecorderState } from "./types";

const HOLD_MS = 280;

interface VoiceButtonProps {
  state: VoiceRecorderState;
  disabled?: boolean;
  onPressStart: () => void;
  onPressEnd: () => void;
  onCancel: () => void;
}

export function VoiceButton({
  state,
  disabled = false,
  onPressStart,
  onPressEnd,
  onCancel,
}: VoiceButtonProps) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const modeRef = useRef<"idle" | "arming" | "hold" | "toggle">("idle");
  const [mode, setMode] = useState<"idle" | "arming" | "hold" | "toggle">(
    "idle",
  );

  const clearHoldTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const resetMode = () => {
    clearHoldTimer();
    modeRef.current = "idle";
    setMode("idle");
  };

  useEffect(() => {
    if (
      state === "idle" ||
      state === "transcribing_done" ||
      state === "pending_retry" ||
      state === "permission_denied"
    ) {
      resetMode();
    }
  }, [state]);

  useEffect(() => () => clearHoldTimer(), []);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (disabled) return;
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);

    if (modeRef.current === "toggle") {
      onPressEnd();
      resetMode();
      return;
    }

    if (modeRef.current !== "idle") return;

    modeRef.current = "arming";
    setMode("arming");
    onPressStart();
    timerRef.current = setTimeout(() => {
      if (modeRef.current === "arming") {
        modeRef.current = "hold";
        setMode("hold");
      }
    }, HOLD_MS);
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (disabled) return;
    e.preventDefault();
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
    : getButtonText(state, mode);
  const buttonClass = `${getButtonClass(state)}${disabled ? " voice-button--disabled" : ""}`;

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
  mode: "idle" | "arming" | "hold" | "toggle",
): string {
  if (state === "stopping") return "整理中...";
  if (state === "connecting" || state === "requesting_permission") {
    return "正在开始...";
  }
  if (state === "recording") {
    return mode === "toggle" ? "点击结束" : "松开结束";
  }
  if (state === "transcribing_done") return "点击或按住说话";
  return "点击或按住说话";
}

function getButtonClass(state: VoiceRecorderState): string {
  const base = "voice-button";
  if (state === "recording") return `${base} voice-button--recording`;
  if (state === "transcribing_done") return `${base} voice-button--success`;
  if (state === "permission_denied") return `${base} voice-button--error`;
  return base;
}
