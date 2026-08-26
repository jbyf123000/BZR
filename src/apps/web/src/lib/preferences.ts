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

const FEEDBACK_MODE_KEY = "bzr.feedbackMode";

export type ServiceHealth = {
  asr: "mock" | "volcano";
  textModel: "mock" | "doubao";
};

export function getFeedbackMode(): boolean {
  try {
    return window.localStorage.getItem(FEEDBACK_MODE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveFeedbackMode(enabled: boolean): void {
  try {
    window.localStorage.setItem(FEEDBACK_MODE_KEY, enabled ? "1" : "0");
  } catch {
    // Session still uses the in-memory toggle.
  }
}

export function mockServicesLabel(health: ServiceHealth): string {
  const parts: string[] = [];
  if (health.asr === "mock") parts.push("语音识别");
  if (health.textModel === "mock") parts.push("文本整理");
  return parts.join("和");
}

export function mockPageNotice(
  health: ServiceHealth,
  feedbackMode: boolean,
): { tone: "feedback" | "block"; text: string } | null {
  const services = mockServicesLabel(health);
  if (!services) return null;
  if (feedbackMode) {
    return {
      tone: "feedback",
      text: `试用反馈模式：当前${services}为模拟结果，仅供反馈，不是真实转写或整理。`,
    };
  }
  return {
    tone: "block",
    text: `当前${services}为模拟服务，正式记录不可用。请在设置中开启试用反馈模式，或接入真实服务。`,
  };
}
