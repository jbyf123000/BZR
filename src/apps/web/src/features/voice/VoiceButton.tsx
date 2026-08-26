import { useRef } from "react";
import type { VoiceRecorderState } from "./types";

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

  const handlePointerDown = (e: React.PointerEvent) => {
    if (disabled) return;
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    timerRef.current = setTimeout(onPressStart, 0);
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (disabled) return;
    e.preventDefault();
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    onPressEnd();
  };

  const handlePointerCancel = (e: React.PointerEvent) => {
    if (disabled) return;
    e.preventDefault();
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    onCancel();
  };

  const buttonText = disabled ? "模拟识别已停用" : getButtonText(state);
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

function getButtonText(state: VoiceRecorderState): string {
  switch (state) {
    case "recording":
      return "松开保存";
    case "stopping":
      return "整理中...";
    case "transcribing_done":
      return "按住说话";
    default:
      return "按住说话";
  }
}

function getButtonClass(state: VoiceRecorderState): string {
  const base = "voice-button";
  if (state === "recording") return `${base} voice-button--recording`;
  if (state === "transcribing_done") return `${base} voice-button--success`;
  if (state === "permission_denied") return `${base} voice-button--error`;
  return base;
}
