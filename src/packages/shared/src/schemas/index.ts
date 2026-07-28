import type {
  RecordType,
  AiIntent,
  ReminderStatus,
  VoiceSessionStatus,
  RecordDraft,
  StudentCandidate,
  ConfirmationDraft,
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

const MODEL_INTENTS = ["create_record", "clarify"] as const;
type ModelIntent = (typeof MODEL_INTENTS)[number];

const RECORD_DRAFT_KEYS = new Set([
  "type",
  "occurredAt",
  "occurredAtText",
  "title",
  "summary",
  "details",
  "teacherAction",
  "followUp",
]);

const MODEL_OUTPUT_KEYS = new Set([
  "intent",
  "confidence",
  "normalizedText",
  "recordDraft",
  "needsClarification",
  "clarifyingQuestion",
]);

const CONFIRMATION_DRAFT_KEYS = new Set([
  "intent",
  "confidence",
  "normalizedText",
  "studentCandidates",
  "recordDraft",
  "reminderDrafts",
  "needsClarification",
  "clarifyingQuestion",
]);

const STUDENT_CANDIDATE_KEYS = new Set([
  "studentId",
  "name",
  "confidence",
  "reason",
]);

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

export class SchemaValidationError extends Error {
  readonly code = "AI_SCHEMA_VALIDATION_FAILED" as const;

  constructor(message: string) {
    super(message);
    this.name = "SchemaValidationError";
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNoUnknownKeys(
  value: Record<string, unknown>,
  allowed: Set<string>,
  label: string,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw new SchemaValidationError(`${label} 包含未知字段。`);
    }
  }
}

function parseNullableString(
  value: unknown,
  label: string,
): string | null {
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new SchemaValidationError(`${label} 必须是字符串或 null。`);
  }
  return value;
}

function parseRequiredString(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new SchemaValidationError(`${label} 必须是字符串。`);
  }
  return value;
}

function parseFiniteNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new SchemaValidationError(`${label} 必须是有限数字。`);
  }
  return value;
}

function parseOptionalBoolean(value: unknown, label: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    throw new SchemaValidationError(`${label} 必须是布尔值。`);
  }
  return value;
}

function parseIsoDateOrNull(value: unknown, label: string): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value.trim() === "") {
    throw new SchemaValidationError(`${label} 必须是合法日期字符串或 null。`);
  }
  const time = Date.parse(value);
  if (Number.isNaN(time)) {
    throw new SchemaValidationError(`${label} 必须是合法日期字符串或 null。`);
  }
  return value;
}

export function parseRecordDraft(value: unknown): RecordDraft {
  if (!isPlainObject(value)) {
    throw new SchemaValidationError("recordDraft 必须是对象。");
  }
  assertNoUnknownKeys(value, RECORD_DRAFT_KEYS, "recordDraft");

  if (!isRecordType(value.type)) {
    throw new SchemaValidationError("recordDraft.type 无效。");
  }

  const title = parseRequiredString(value.title, "recordDraft.title").trim();
  const summary = parseRequiredString(value.summary, "recordDraft.summary").trim();
  if (!title || !summary) {
    throw new SchemaValidationError("recordDraft 标题和摘要不能为空。");
  }

  return {
    type: value.type,
    occurredAt: parseIsoDateOrNull(value.occurredAt, "recordDraft.occurredAt"),
    occurredAtText: parseNullableString(
      value.occurredAtText,
      "recordDraft.occurredAtText",
    ),
    title,
    summary,
    details: parseNullableString(value.details, "recordDraft.details"),
    teacherAction: parseNullableString(
      value.teacherAction,
      "recordDraft.teacherAction",
    ),
    followUp: parseNullableString(value.followUp, "recordDraft.followUp"),
  };
}

export interface ModelConfirmationOutput {
  intent: ModelIntent;
  confidence: number;
  normalizedText: string;
  recordDraft: RecordDraft | null;
  needsClarification: boolean;
  clarifyingQuestion: string | null;
}

export function parseModelConfirmationOutput(
  value: unknown,
): ModelConfirmationOutput {
  if (!isPlainObject(value)) {
    throw new SchemaValidationError("模型输出必须是对象。");
  }
  assertNoUnknownKeys(value, MODEL_OUTPUT_KEYS, "模型输出");

  if (
    typeof value.intent !== "string" ||
    !MODEL_INTENTS.includes(value.intent as ModelIntent)
  ) {
    throw new SchemaValidationError("模型 intent 无效。");
  }

  const confidence = parseFiniteNumber(value.confidence, "confidence");
  const normalizedText = parseRequiredString(
    value.normalizedText,
    "normalizedText",
  ).trim();
  if (!normalizedText) {
    throw new SchemaValidationError("normalizedText 不能为空。");
  }

  let recordDraft: RecordDraft | null = null;
  if (value.recordDraft !== null && value.recordDraft !== undefined) {
    recordDraft = parseRecordDraft(value.recordDraft);
  } else if (value.recordDraft === undefined) {
    throw new SchemaValidationError("recordDraft 不能缺失。");
  }

  const needsClarification =
    parseOptionalBoolean(value.needsClarification, "needsClarification") ??
    value.intent === "clarify";
  const clarifyingQuestion =
    value.clarifyingQuestion === undefined
      ? null
      : parseNullableString(value.clarifyingQuestion, "clarifyingQuestion");

  if (value.intent === "create_record" && !recordDraft) {
    throw new SchemaValidationError("create_record 必须包含 recordDraft。");
  }

  return {
    intent: value.intent as ModelIntent,
    confidence,
    normalizedText,
    recordDraft,
    needsClarification,
    clarifyingQuestion,
  };
}

function parseStudentCandidate(value: unknown): StudentCandidate {
  if (!isPlainObject(value)) {
    throw new SchemaValidationError("studentCandidate 必须是对象。");
  }
  assertNoUnknownKeys(value, STUDENT_CANDIDATE_KEYS, "studentCandidate");
  return {
    studentId: parseRequiredString(value.studentId, "studentId"),
    name: parseRequiredString(value.name, "name"),
    confidence: parseFiniteNumber(value.confidence, "confidence"),
    reason: parseRequiredString(value.reason, "reason"),
  };
}

export function parseConfirmationDraft(value: unknown): ConfirmationDraft {
  if (!isPlainObject(value)) {
    throw new SchemaValidationError("ConfirmationDraft 必须是对象。");
  }
  assertNoUnknownKeys(value, CONFIRMATION_DRAFT_KEYS, "ConfirmationDraft");

  if (!isAiIntent(value.intent)) {
    throw new SchemaValidationError("intent 无效。");
  }

  if (!Array.isArray(value.studentCandidates)) {
    throw new SchemaValidationError("studentCandidates 必须是数组。");
  }
  if (!Array.isArray(value.reminderDrafts)) {
    throw new SchemaValidationError("reminderDrafts 必须是数组。");
  }

  const recordDraft =
    value.recordDraft === null
      ? null
      : parseRecordDraft(value.recordDraft);

  if (typeof value.needsClarification !== "boolean") {
    throw new SchemaValidationError("needsClarification 必须是布尔值。");
  }

  return {
    intent: value.intent,
    confidence: parseFiniteNumber(value.confidence, "confidence"),
    normalizedText: parseRequiredString(value.normalizedText, "normalizedText"),
    studentCandidates: value.studentCandidates.map(parseStudentCandidate),
    recordDraft,
    reminderDrafts: [],
    needsClarification: value.needsClarification,
    clarifyingQuestion: parseNullableString(
      value.clarifyingQuestion,
      "clarifyingQuestion",
    ),
  };
}
