import type {
  RecordType,
  AiIntent,
  ReminderStatus,
  VoiceSessionStatus,
  RecordDraft,
  StudentCandidate,
  ConfirmationDraft,
  RecordRangePreset,
  RecordTimeRange,
  RecordTimelineQuery,
  RecordCitation,
  CitedText,
  StudentSituationResult,
  TalkCardResult,
  ParentMessageResult,
  StudentSituationRequest,
  TalkCardRequest,
  ParentMessageRequest,
  ReminderCreateRequest,
  ReminderUpdateRequest,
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
export const PHASE5_REVIEW_PROMPT = "内容仅供老师复核，不替代事实记录或专业判断。";
export const PARENT_MESSAGE_REVIEW_PROMPT = "发送前请老师复核";

const RECORD_TIME_RANGE_KEYS = new Set(["preset", "from", "to"]);
const RECORD_TIMELINE_QUERY_KEYS = new Set([
  "studentId",
  "timeRange",
  "type",
  "limit",
  "cursor",
]);
const RECORD_CITATION_KEYS = new Set(["recordId", "occurredAt", "type", "title"]);
const CITED_TEXT_KEYS = new Set(["text", "citations"]);
const SITUATION_RESULT_KEYS = new Set([
  "studentId",
  "facts",
  "possibleClues",
  "pendingConfirmations",
  "insufficientData",
  "reviewPrompt",
]);
const TALK_CARD_RESULT_KEYS = new Set([
  "studentId",
  "recentFacts",
  "actionsTaken",
  "pendingConfirmations",
  "suggestedQuestions",
  "citations",
  "reviewPrompt",
]);
const PARENT_MESSAGE_RESULT_KEYS = new Set([
  "studentId",
  "draft",
  "citations",
  "reviewPrompt",
]);

function parseOptionalInteger(value: unknown, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new SchemaValidationError(`${label} 必须是整数。`);
  }
  return value;
}

function hasTimezone(value: string): boolean {
  return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
}

export function parseStrictIsoDate(value: unknown, label: string): string {
  if (typeof value !== "string" || !hasTimezone(value) || Number.isNaN(Date.parse(value))) {
    throw new SchemaValidationError(`${label} 必须是带时区的合法 ISO 时间。`);
  }
  return new Date(value).toISOString();
}

export function parseRecordTimeRange(
  value: unknown,
  now = new Date(),
): RecordTimeRange & { from: string; to: string } {
  if (value === undefined) value = { preset: 30 };
  if (!isPlainObject(value)) {
    throw new SchemaValidationError("timeRange 必须是对象。");
  }
  assertNoUnknownKeys(value, RECORD_TIME_RANGE_KEYS, "timeRange");
  const preset = value.preset;
  if (preset !== undefined && preset !== 7 && preset !== 30 && preset !== 90) {
    throw new SchemaValidationError("timeRange.preset 无效。");
  }
  const hasFrom = value.from !== undefined;
  const hasTo = value.to !== undefined;
  if (preset !== undefined && (hasFrom || hasTo)) {
    throw new SchemaValidationError("预设范围不能同时提供 from/to。");
  }
  if (preset === undefined && (!hasFrom || !hasTo)) {
    throw new SchemaValidationError("自定义范围必须同时提供 from/to。");
  }
  const to = preset !== undefined
    ? new Date(now.getTime()).toISOString()
    : parseStrictIsoDate(value.to, "timeRange.to");
  const from = preset !== undefined
    ? new Date(now.getTime() - preset * 24 * 60 * 60 * 1000).toISOString()
    : parseStrictIsoDate(value.from, "timeRange.from");
  if (!(Date.parse(from) < Date.parse(to))) {
    throw new SchemaValidationError("时间范围必须 from < to。");
  }
  if (preset === undefined && Date.parse(to) - Date.parse(from) > 365 * 24 * 60 * 60 * 1000) {
    throw new SchemaValidationError("自定义时间范围不能超过 365 天。");
  }
  return { ...(preset === undefined ? {} : { preset }), from, to };
}

export function parseRecordTimelineQuery(value: unknown): RecordTimelineQuery {
  if (!isPlainObject(value)) throw new SchemaValidationError("时间线查询必须是对象。");
  assertNoUnknownKeys(value, RECORD_TIMELINE_QUERY_KEYS, "时间线查询");
  const studentId = parseRequiredString(value.studentId, "studentId").trim();
  if (!studentId) throw new SchemaValidationError("studentId 不能为空。");
  const type = value.type === undefined ? undefined : value.type;
  if (type !== undefined && !isRecordType(type)) {
    throw new SchemaValidationError("type 无效。");
  }
  const limit = parseOptionalInteger(value.limit, "limit") ?? 20;
  if (limit < 1 || limit > 50) throw new SchemaValidationError("limit 必须在 1 到 50 之间。");
  const cursor = value.cursor === undefined ? undefined : parseRequiredString(value.cursor, "cursor");
  return {
    studentId,
    timeRange: parseRecordTimeRange(value.timeRange),
    type: type as RecordType | undefined,
    limit,
    cursor,
  };
}

export function parseRecordCitation(value: unknown): RecordCitation {
  if (!isPlainObject(value)) throw new SchemaValidationError("引用必须是对象。");
  assertNoUnknownKeys(value, RECORD_CITATION_KEYS, "引用");
  const recordId = parseRequiredString(value.recordId, "citation.recordId").trim();
  const occurredAt = parseStrictIsoDate(value.occurredAt, "citation.occurredAt");
  if (!isRecordType(value.type)) throw new SchemaValidationError("citation.type 无效。");
  return {
    recordId,
    occurredAt,
    type: value.type,
    ...(value.title === undefined ? {} : { title: parseRequiredString(value.title, "citation.title") }),
  };
}

export function parseCitedText(value: unknown): CitedText {
  if (!isPlainObject(value)) throw new SchemaValidationError("引用文本必须是对象。");
  assertNoUnknownKeys(value, CITED_TEXT_KEYS, "引用文本");
  const text = parseRequiredString(value.text, "text").trim();
  if (!text) throw new SchemaValidationError("引用文本不能为空。");
  if (!Array.isArray(value.citations) || value.citations.length === 0) {
    throw new SchemaValidationError("事实性文本必须包含引用。");
  }
  return { text, citations: value.citations.map(parseRecordCitation) };
}

export function parseStudentSituationResult(value: unknown): StudentSituationResult {
  if (!isPlainObject(value)) throw new SchemaValidationError("近况结果必须是对象。");
  assertNoUnknownKeys(value, SITUATION_RESULT_KEYS, "近况结果");
  if (typeof value.insufficientData !== "boolean") throw new SchemaValidationError("insufficientData 必须是布尔值。");
  if (!Array.isArray(value.facts) || !Array.isArray(value.possibleClues) || !Array.isArray(value.pendingConfirmations)) {
    throw new SchemaValidationError("近况结果分区必须是数组。");
  }
  return {
    studentId: parseRequiredString(value.studentId, "studentId"),
    facts: value.facts.map(parseCitedText),
    possibleClues: value.possibleClues.map(parseCitedText),
    pendingConfirmations: value.pendingConfirmations.map(parseCitedText),
    insufficientData: value.insufficientData,
    reviewPrompt: parseRequiredString(value.reviewPrompt, "reviewPrompt"),
  };
}

export function parseTalkCardResult(value: unknown): TalkCardResult {
  if (!isPlainObject(value)) throw new SchemaValidationError("谈话卡片结果必须是对象。");
  assertNoUnknownKeys(value, TALK_CARD_RESULT_KEYS, "谈话卡片结果");
  if (!Array.isArray(value.recentFacts) || !Array.isArray(value.actionsTaken) || !Array.isArray(value.pendingConfirmations) || !Array.isArray(value.suggestedQuestions) || !Array.isArray(value.citations)) {
    throw new SchemaValidationError("谈话卡片字段格式无效。");
  }
  return {
    studentId: parseRequiredString(value.studentId, "studentId"),
    recentFacts: value.recentFacts.map(parseCitedText),
    actionsTaken: value.actionsTaken.map(parseCitedText),
    pendingConfirmations: value.pendingConfirmations.map(parseCitedText),
    suggestedQuestions: value.suggestedQuestions.map((item) => parseRequiredString(item, "suggestedQuestions")),
    citations: value.citations.map(parseRecordCitation),
    reviewPrompt: parseRequiredString(value.reviewPrompt, "reviewPrompt"),
  };
}

export function parseParentMessageResult(value: unknown): ParentMessageResult {
  if (!isPlainObject(value)) throw new SchemaValidationError("家校沟通草稿结果必须是对象。");
  assertNoUnknownKeys(value, PARENT_MESSAGE_RESULT_KEYS, "家校沟通草稿结果");
  if (!Array.isArray(value.citations) || value.citations.length === 0) throw new SchemaValidationError("家校沟通草稿必须包含引用。");
  const draft = parseRequiredString(value.draft, "draft").trim();
  if (!draft) throw new SchemaValidationError("draft 不能为空。");
  return {
    studentId: parseRequiredString(value.studentId, "studentId"),
    draft,
    citations: value.citations.map(parseRecordCitation),
    reviewPrompt: parseRequiredString(value.reviewPrompt, "reviewPrompt"),
  };
}
const STUDENT_SITUATION_REQUEST_KEYS = new Set(["studentId", "timeRange", "type"]);
const TALK_CARD_REQUEST_KEYS = new Set(["studentId", "timeRange", "recordIds"]);
const PARENT_MESSAGE_REQUEST_KEYS = new Set(["studentId", "timeRange", "recordId"]);
const REMINDER_CREATE_REQUEST_KEYS = new Set(["studentId", "recordId", "dueAt", "content"]);
const REMINDER_UPDATE_REQUEST_KEYS = new Set(["status", "dueAt", "content"]);
const REMINDER_LIST_QUERY_KEYS = new Set(["studentId", "status"]);

function parseOptionalPhase5Range(value: unknown): RecordTimeRange | undefined {
  return value === undefined ? undefined : parseRecordTimeRange(value);
}

function parseNonEmptyString(value: unknown, label: string): string {
  const parsed = parseRequiredString(value, label).trim();
  if (!parsed) throw new SchemaValidationError(`${label} 不能为空。`);
  return parsed;
}

export function parseStudentSituationRequest(value: unknown): StudentSituationRequest {
  if (!isPlainObject(value)) throw new SchemaValidationError("近况查询请求必须是对象。");
  assertNoUnknownKeys(value, STUDENT_SITUATION_REQUEST_KEYS, "近况查询请求");
  const type = value.type;
  if (type !== undefined && !isRecordType(type)) throw new SchemaValidationError("type 无效。");
  return {
    studentId: parseNonEmptyString(value.studentId, "studentId"),
    timeRange: parseOptionalPhase5Range(value.timeRange),
    type: type as RecordType | undefined,
  };
}

export function parseTalkCardRequest(value: unknown): TalkCardRequest {
  if (!isPlainObject(value)) throw new SchemaValidationError("谈话卡片请求必须是对象。");
  assertNoUnknownKeys(value, TALK_CARD_REQUEST_KEYS, "谈话卡片请求");
  if (!Array.isArray(value.recordIds) || value.recordIds.length === 0 || value.recordIds.length > 50) {
    throw new SchemaValidationError("recordIds 必须包含 1 到 50 条记录。");
  }
  const recordIds = value.recordIds.map((item) => parseNonEmptyString(item, "recordIds"));
  if (new Set(recordIds).size !== recordIds.length) throw new SchemaValidationError("recordIds 不能重复。");
  return {
    studentId: parseNonEmptyString(value.studentId, "studentId"),
    timeRange: parseOptionalPhase5Range(value.timeRange),
    recordIds,
  };
}

export function parseParentMessageRequest(value: unknown): ParentMessageRequest {
  if (!isPlainObject(value)) throw new SchemaValidationError("家校沟通请求必须是对象。");
  assertNoUnknownKeys(value, PARENT_MESSAGE_REQUEST_KEYS, "家校沟通请求");
  return {
    studentId: parseNonEmptyString(value.studentId, "studentId"),
    timeRange: parseOptionalPhase5Range(value.timeRange),
    recordId: parseNonEmptyString(value.recordId, "recordId"),
  };
}

export function parseReminderCreateRequest(value: unknown): ReminderCreateRequest {
  if (!isPlainObject(value)) throw new SchemaValidationError("提醒创建请求必须是对象。");
  assertNoUnknownKeys(value, REMINDER_CREATE_REQUEST_KEYS, "提醒创建请求");
  return {
    studentId: value.studentId === undefined ? undefined : parseNonEmptyString(value.studentId, "studentId"),
    recordId: value.recordId === undefined ? undefined : parseNonEmptyString(value.recordId, "recordId"),
    dueAt: parseStrictIsoDate(value.dueAt, "dueAt"),
    content: parseNonEmptyString(value.content, "content"),
  };
}

export function parseReminderUpdateRequest(value: unknown): ReminderUpdateRequest {
  if (!isPlainObject(value)) throw new SchemaValidationError("提醒更新请求必须是对象。");
  assertNoUnknownKeys(value, REMINDER_UPDATE_REQUEST_KEYS, "提醒更新请求");
  if (value.status === undefined && value.dueAt === undefined && value.content === undefined) {
    throw new SchemaValidationError("提醒更新请求不能为空。");
  }
  if (value.status !== undefined && value.status !== "pending" && value.status !== "completed") {
    throw new SchemaValidationError("提醒状态无效。");
  }
  return {
    status: value.status as ReminderUpdateRequest["status"],
    dueAt: value.dueAt === undefined ? undefined : parseStrictIsoDate(value.dueAt, "dueAt"),
    content: value.content === undefined ? undefined : parseNonEmptyString(value.content, "content"),
  };
}

export function parseReminderListQuery(value: unknown): { studentId?: string; status?: "pending" | "completed" } {
  if (!isPlainObject(value)) throw new SchemaValidationError("提醒列表查询必须是对象。");
  assertNoUnknownKeys(value, REMINDER_LIST_QUERY_KEYS, "提醒列表查询");
  if (value.status !== undefined && value.status !== "pending" && value.status !== "completed") {
    throw new SchemaValidationError("提醒状态无效。");
  }
  return {
    studentId: value.studentId === undefined ? undefined : parseNonEmptyString(value.studentId, "studentId"),
    status: value.status as "pending" | "completed" | undefined,
  };
}
