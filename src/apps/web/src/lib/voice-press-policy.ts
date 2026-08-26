export type VoicePressMode = "idle" | "arming" | "hold" | "toggle";

export function shouldStartHoldTimer(input: {
  mode: VoicePressMode;
  pointerDown: boolean;
  recording: boolean;
}): boolean {
  return input.mode === "arming" && input.pointerDown && input.recording;
}

export const MIN_FALLBACK_DURATION_MS = 500;

export function shouldConfirmFallback(input: {
  chunkCount: number;
  blobSize: number;
  durationMs: number;
}): boolean {
  return (
    input.chunkCount > 0 &&
    input.blobSize > 0 &&
    input.durationMs >= MIN_FALLBACK_DURATION_MS
  );
}
