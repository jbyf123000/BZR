export type InputMode = "voice" | "text";

const INPUT_MODE_KEY = "bzr.defaultInputMode";

export function getDefaultInputMode(): InputMode {
  try {
    const value = window.localStorage.getItem(INPUT_MODE_KEY);
    return value === "text" ? "text" : "voice";
  } catch {
    return "voice";
  }
}

export function saveDefaultInputMode(mode: InputMode): void {
  try {
    window.localStorage.setItem(INPUT_MODE_KEY, mode);
  } catch {
    // The selected mode still applies for the current session.
  }
}
