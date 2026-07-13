import type {
  RecordType,
  AiIntent,
  ReminderStatus,
  VoiceSessionStatus,
} from "../types/index.js";

export const RECORD_TYPES: RecordType[] = [
  "情绪观察",
  "课堂状态",
  "学习情况",
  "同伴关系",
  "纪律事件",
  "正向表现",
  "家校沟通",
  "谈话记录",
  "重要背景",
  "跟进提醒",
];

export const AI_INTENTS: AiIntent[] = [
  "create_record",
  "query_student",
  "generate_parent_message",
  "generate_talk_card",
  "set_reminder",
  "append_previous_record",
  "clarify",
];

export const REMINDER_STATUSES: ReminderStatus[] = [
  "pending",
  "completed",
  "cancelled",
];

export const VOICE_SESSION_STATUSES: VoiceSessionStatus[] = [
  "started",
  "recording",
  "stopping",
  "completed",
  "cancelled",
  "failed",
];

export function isRecordType(value: unknown): value is RecordType {
  return typeof value === "string" && RECORD_TYPES.includes(value as RecordType);
}

export function isAiIntent(value: unknown): value is AiIntent {
  return typeof value === "string" && AI_INTENTS.includes(value as AiIntent);
}

export function isReminderStatus(value: unknown): value is ReminderStatus {
  return (
    typeof value === "string" &&
    REMINDER_STATUSES.includes(value as ReminderStatus)
  );
}

export function isVoiceSessionStatus(
  value: unknown,
): value is VoiceSessionStatus {
  return (
    typeof value === "string" &&
    VOICE_SESSION_STATUSES.includes(value as VoiceSessionStatus)
  );
}
