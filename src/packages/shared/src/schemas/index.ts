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
  AiContextMeta,
  CitedText,
  StudentSituationResult,
  TalkCardResult,
  ParentMessageResult,
  ModelStudentSituationOutput,
  ModelTalkCardOutput,
  ModelParentMessageOutput,
  StudentSituationRequest,
  TalkCardRequest,
  ParentMessageRequest,
  ReminderCreateRequest,
  ReminderUpdateRequest,
  ChatSendMessageRequest,
  ChatRetryMessageRequest,
  StudentBatchCreateRequest,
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
  readonly reason: SchemaValidationReason;

  constructor(message: string, reason: SchemaValidationReason = "invalid_type") {
    super(message);
    this.name = "SchemaValidationError";
    this.reason = reason;
  }
}

export type SchemaValidationReason =
  | "missing_field"
  | "unknown_field"
  | "invalid_type"
  | "invalid_value"
  | "invalid_source_text";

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
      throw new SchemaValidationError(`${label} 包含未知字段。`, "unknown_field");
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
  if (value === undefined) {
    throw new SchemaValidationError(`${label} 不能缺失。`, "missing_field");
  }
  if (typeof value !== "string") {
    throw new SchemaValidationError(`${label} 必须是字符串。`, "invalid_type");
  }
  return value;
}

function parseFiniteNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new SchemaValidationError(`${label} 必须是有限数字。`);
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

  if (typeof value.needsClarification !== "boolean") {
    throw new SchemaValidationError("needsClarification 必须是布尔值。");
  }
  const needsClarification = value.needsClarification;
  const clarifyingQuestion = parseNullableString(
    value.clarifyingQuestion,
    "clarifyingQuestion",
  );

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
  if (value.reminderDrafts.length !== 0) {
    throw new SchemaValidationError("reminderDrafts 本轮必须为空数组。");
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
const RECORD_CITATION_KEYS = new Set(["recordId", "occurredAt", "type", "sourceText"]);
const CITED_TEXT_KEYS = new Set(["text", "citations"]);
const SITUATION_RESULT_KEYS = new Set([
  "studentId",
  "facts",
  "possibleClues",
  "pendingConfirmations",
  "insufficientData",
  "context",
  "reviewPrompt",
]);
const TALK_CARD_RESULT_KEYS = new Set([
  "studentId",
  "recentFacts",
  "actionsTaken",
  "pendingConfirmations",
  "suggestedQuestions",
  "citations",
  "context",
  "reviewPrompt",
]);
const PARENT_MESSAGE_RESULT_KEYS = new Set([
  "studentId",
  "draft",
  "citations",
  "context",
  "reviewPrompt",
]);
const AI_CONTEXT_META_KEYS = new Set([
  "matchedRecordCount",
  "usedRecordCount",
  "recordsTruncated",
  "textFieldsTruncated",
]);
const MODEL_SITUATION_OUTPUT_KEYS = new Set([
  "studentId",
  "facts",
  "possibleClues",
  "pendingConfirmations",
  "reviewPrompt",
]);
const MODEL_TALK_CARD_OUTPUT_KEYS = new Set([
  "studentId",
  "recentFacts",
  "actionsTaken",
  "pendingConfirmations",
  "suggestedQuestions",
  "citations",
  "reviewPrompt",
]);
const MODEL_PARENT_MESSAGE_OUTPUT_KEYS = new Set([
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
  if (!recordId) {
    throw new SchemaValidationError("citation.recordId 不能为空。", "invalid_value");
  }
  const occurredAt = parseStrictIsoDate(value.occurredAt, "citation.occurredAt");
  if (!isRecordType(value.type)) throw new SchemaValidationError("citation.type 无效。");
  const sourceText = parseRequiredString(value.sourceText, "citation.sourceText");
  if (!sourceText.trim()) {
    throw new SchemaValidationError("citation.sourceText 不能为空。", "invalid_source_text");
  }
  return {
    recordId,
    occurredAt,
    type: value.type,
    sourceText,
  };
}

export function parseCitedText(value: unknown): CitedText {
  if (!isPlainObject(value)) throw new SchemaValidationError("引用文本必须是对象。");
  assertNoUnknownKeys(value, CITED_TEXT_KEYS, "引用文本");
  const text = parseRequiredString(value.text, "text").trim();
  if (!text) throw new SchemaValidationError("引用文本不能为空。");
  if (!Array.isArray(value.citations) || value.citations.length !== 1) {
    throw new SchemaValidationError("事实性文本必须恰有一个引用。", "invalid_value");
  }
  return { text, citations: value.citations.map(parseRecordCitation) };
}

function parseRequiredArray(value: unknown, label: string): unknown[] {
  if (value === undefined) {
    throw new SchemaValidationError(`${label} 不能缺失。`, "missing_field");
  }
  if (!Array.isArray(value)) {
    throw new SchemaValidationError(`${label} 必须是数组。`, "invalid_type");
  }
  return value;
}

function parseExactReviewPrompt(
  value: unknown,
  expected: string,
): string {
  const reviewPrompt = parseRequiredString(value, "reviewPrompt");
  if (reviewPrompt !== expected) {
    throw new SchemaValidationError("reviewPrompt 必须与固定复核提示完全一致。", "invalid_value");
  }
  return reviewPrompt;
}

function parseAiContextMeta(value: unknown): AiContextMeta {
  if (value === undefined) {
    throw new SchemaValidationError("context 不能缺失。", "missing_field");
  }
  if (!isPlainObject(value)) {
    throw new SchemaValidationError("context 必须是对象。", "invalid_type");
  }
  assertNoUnknownKeys(value, AI_CONTEXT_META_KEYS, "context");
  const matchedRecordCount = value.matchedRecordCount;
  const usedRecordCount = value.usedRecordCount;
  if (matchedRecordCount === undefined || usedRecordCount === undefined) {
    throw new SchemaValidationError("context 记录计数不能缺失。", "missing_field");
  }
  if (typeof matchedRecordCount !== "number" || !Number.isInteger(matchedRecordCount) || matchedRecordCount < 0) {
    throw new SchemaValidationError("context.matchedRecordCount 必须是非负整数。", "invalid_value");
  }
  if (typeof usedRecordCount !== "number" || !Number.isInteger(usedRecordCount) || usedRecordCount < 0) {
    throw new SchemaValidationError("context.usedRecordCount 必须是非负整数。", "invalid_value");
  }
  if (usedRecordCount > matchedRecordCount) {
    throw new SchemaValidationError("context.usedRecordCount 不能超过 matchedRecordCount。", "invalid_value");
  }
  if (value.recordsTruncated === undefined || value.textFieldsTruncated === undefined) {
    throw new SchemaValidationError("context 截断字段不能缺失。", "missing_field");
  }
  if (typeof value.recordsTruncated !== "boolean" || typeof value.textFieldsTruncated !== "boolean") {
    throw new SchemaValidationError("context 截断字段必须是布尔值。", "invalid_type");
  }
  if (value.recordsTruncated !== (matchedRecordCount > usedRecordCount)) {
    throw new SchemaValidationError("context.recordsTruncated 与记录计数不一致。", "invalid_value");
  }
  return {
    matchedRecordCount,
    usedRecordCount,
    recordsTruncated: value.recordsTruncated,
    textFieldsTruncated: value.textFieldsTruncated,
  };
}

function parseSituationFields(value: Record<string, unknown>): Pick<ModelStudentSituationOutput, "studentId" | "facts" | "possibleClues" | "pendingConfirmations" | "reviewPrompt"> {
  return {
    studentId: parseNonEmptyString(value.studentId, "studentId"),
    facts: parseRequiredArray(value.facts, "facts").map(parseCitedText),
    possibleClues: parseRequiredArray(value.possibleClues, "possibleClues").map(parseCitedText),
    pendingConfirmations: parseRequiredArray(value.pendingConfirmations, "pendingConfirmations").map(parseCitedText),
    reviewPrompt: parseExactReviewPrompt(value.reviewPrompt, PHASE5_REVIEW_PROMPT),
  };
}

function parseTalkCardFields(value: Record<string, unknown>): ModelTalkCardOutput {
  return {
    studentId: parseNonEmptyString(value.studentId, "studentId"),
    recentFacts: parseRequiredArray(value.recentFacts, "recentFacts").map(parseCitedText),
    actionsTaken: parseRequiredArray(value.actionsTaken, "actionsTaken").map(parseCitedText),
    pendingConfirmations: parseRequiredArray(value.pendingConfirmations, "pendingConfirmations").map(parseCitedText),
    suggestedQuestions: parseRequiredArray(value.suggestedQuestions, "suggestedQuestions").map((item) => parseRequiredString(item, "suggestedQuestions")),
    citations: parseRequiredArray(value.citations, "citations").map(parseRecordCitation),
    reviewPrompt: parseExactReviewPrompt(value.reviewPrompt, PHASE5_REVIEW_PROMPT),
  };
}

function parseParentMessageFields(value: Record<string, unknown>): ModelParentMessageOutput {
  const citations = parseRequiredArray(value.citations, "citations").map(parseRecordCitation);
  if (citations.length !== 1) {
    throw new SchemaValidationError("家校沟通草稿必须恰有一个引用。", "invalid_value");
  }
  return {
    studentId: parseNonEmptyString(value.studentId, "studentId"),
    draft: parseNonBlankStringPreservingWhitespace(value.draft, "draft"),
    citations,
    reviewPrompt: parseExactReviewPrompt(value.reviewPrompt, PARENT_MESSAGE_REVIEW_PROMPT),
  };
}

export function parseStudentSituationResult(value: unknown): StudentSituationResult {
  if (!isPlainObject(value)) throw new SchemaValidationError("近况结果必须是对象。");
  assertNoUnknownKeys(value, SITUATION_RESULT_KEYS, "近况结果");
  if (typeof value.insufficientData !== "boolean") throw new SchemaValidationError("insufficientData 必须是布尔值。", "invalid_type");
  return {
    ...parseSituationFields(value),
    insufficientData: value.insufficientData,
    context: parseAiContextMeta(value.context),
  };
}

export function parseTalkCardResult(value: unknown): TalkCardResult {
  if (!isPlainObject(value)) throw new SchemaValidationError("谈话卡片结果必须是对象。");
  assertNoUnknownKeys(value, TALK_CARD_RESULT_KEYS, "谈话卡片结果");
  return {
    ...parseTalkCardFields(value),
    context: parseAiContextMeta(value.context),
  };
}

export function parseParentMessageResult(value: unknown): ParentMessageResult {
  if (!isPlainObject(value)) throw new SchemaValidationError("家校沟通草稿结果必须是对象。");
  assertNoUnknownKeys(value, PARENT_MESSAGE_RESULT_KEYS, "家校沟通草稿结果");
  return {
    ...parseParentMessageFields(value),
    context: parseAiContextMeta(value.context),
  };
}

export function parseModelStudentSituationOutput(value: unknown): ModelStudentSituationOutput {
  if (!isPlainObject(value)) throw new SchemaValidationError("近况模型输出必须是对象。", "invalid_type");
  assertNoUnknownKeys(value, MODEL_SITUATION_OUTPUT_KEYS, "近况模型输出");
  return parseSituationFields(value);
}

export function parseModelTalkCardOutput(value: unknown): ModelTalkCardOutput {
  if (!isPlainObject(value)) throw new SchemaValidationError("谈话卡片模型输出必须是对象。", "invalid_type");
  assertNoUnknownKeys(value, MODEL_TALK_CARD_OUTPUT_KEYS, "谈话卡片模型输出");
  return parseTalkCardFields(value);
}

export function parseModelParentMessageOutput(value: unknown): ModelParentMessageOutput {
  if (!isPlainObject(value)) throw new SchemaValidationError("家校沟通草稿模型输出必须是对象。", "invalid_type");
  assertNoUnknownKeys(value, MODEL_PARENT_MESSAGE_OUTPUT_KEYS, "家校沟通草稿模型输出");
  return parseParentMessageFields(value);
}
const STUDENT_SITUATION_REQUEST_KEYS = new Set(["studentId", "timeRange", "type"]);
const TALK_CARD_REQUEST_KEYS = new Set(["studentId", "timeRange", "recordIds"]);
const PARENT_MESSAGE_REQUEST_KEYS = new Set(["studentId", "timeRange", "recordId"]);
const REMINDER_CREATE_REQUEST_KEYS = new Set(["studentId", "recordId", "dueAt", "content"]);
const REMINDER_UPDATE_REQUEST_KEYS = new Set(["status", "dueAt", "content"]);
const REMINDER_LIST_QUERY_KEYS = new Set(["studentId", "status"]);
const CHAT_CREATE_CONVERSATION_REQUEST_KEYS = new Set<string>([]);
const CHAT_SEND_MESSAGE_REQUEST_KEYS = new Set(["content", "clientRequestId", "model", "attachmentIds"]);
const CHAT_RETRY_MESSAGE_REQUEST_KEYS = new Set(["clientRequestId", "model"]);
const CHAT_CLIENT_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
const CHAT_MODEL_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const CHAT_ATTACHMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;


function parseOptionalPhase5Range(value: unknown): RecordTimeRange | undefined {
  return value === undefined ? undefined : parseRecordTimeRange(value);
}

function parseNonEmptyString(value: unknown, label: string): string {
  const parsed = parseRequiredString(value, label).trim();
  if (!parsed) throw new SchemaValidationError(`${label} 不能为空。`);
  return parsed;
}

function parseNonBlankStringPreservingWhitespace(value: unknown, label: string): string {
  const parsed = parseRequiredString(value, label);
  if (!parsed.trim()) throw new SchemaValidationError(`${label} 不能为空。`);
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

function parseChatClientRequestId(value: unknown, label: string): string {
  const parsed = parseRequiredString(value, label);
  if (!CHAT_CLIENT_REQUEST_ID_PATTERN.test(parsed)) {
    throw new SchemaValidationError(`${label} 无效。`);
  }
  return parsed;
}

function parseChatMessageContent(value: unknown, label: string, allowEmpty: boolean): string {
  const trimmed = parseRequiredString(value, label).trim();
  if (trimmed.length > 4000) {
    throw new SchemaValidationError(`${label} 必须是 1 到 4000 个字符。`);
  }
  if (!trimmed && !allowEmpty) {
    throw new SchemaValidationError(`${label} 必须是 1 到 4000 个字符。`);
  }
  return trimmed;
}

function parseOptionalChatModel(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = parseRequiredString(value, "model").trim();
  if (!CHAT_MODEL_ID_PATTERN.test(trimmed)) {
    throw new SchemaValidationError("model 无效。");
  }
  return trimmed;
}

function parseOptionalAttachmentIds(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length < 1 || value.length > 4) {
    throw new SchemaValidationError("attachmentIds 必须包含 1 到 4 个附件。");
  }
  const ids = value.map((item) => {
    if (typeof item !== "string" || !CHAT_ATTACHMENT_ID_PATTERN.test(item)) {
      throw new SchemaValidationError("attachmentIds 无效。");
    }
    return item;
  });
  if (new Set(ids).size !== ids.length) {
    throw new SchemaValidationError("attachmentIds 不能重复。");
  }
  return ids;
}

export function parseChatCreateConversationRequest(value: unknown): Record<string, never> {
  if (!isPlainObject(value)) throw new SchemaValidationError("对话创建请求必须是对象。");
  assertNoUnknownKeys(value, CHAT_CREATE_CONVERSATION_REQUEST_KEYS, "对话创建请求");
  return {};
}

export function parseChatSendMessageRequest(value: unknown): ChatSendMessageRequest {
  if (!isPlainObject(value)) throw new SchemaValidationError("对话发送请求必须是对象。");
  assertNoUnknownKeys(value, CHAT_SEND_MESSAGE_REQUEST_KEYS, "对话发送请求");
  const attachmentIds = parseOptionalAttachmentIds(value.attachmentIds);
  const result: ChatSendMessageRequest = {
    content: parseChatMessageContent(value.content, "content", attachmentIds !== undefined),
    clientRequestId: parseChatClientRequestId(value.clientRequestId, "clientRequestId"),
  };
  const model = parseOptionalChatModel(value.model);
  if (model !== undefined) result.model = model;
  if (attachmentIds !== undefined) result.attachmentIds = attachmentIds;
  return result;
}


export function parseChatRetryMessageRequest(value: unknown): ChatRetryMessageRequest {
  if (!isPlainObject(value)) throw new SchemaValidationError("对话重试请求必须是对象。");
  assertNoUnknownKeys(value, CHAT_RETRY_MESSAGE_REQUEST_KEYS, "对话重试请求");
  const result: ChatRetryMessageRequest = {
    clientRequestId: parseChatClientRequestId(value.clientRequestId, "clientRequestId"),
  };
  const model = parseOptionalChatModel(value.model);
  if (model !== undefined) result.model = model;
  return result;
}

const STUDENT_BATCH_CREATE_KEYS = new Set(["classId", "students"]);
const STUDENT_BATCH_ITEM_KEYS = new Set(["name", "gender", "studentNo", "aliases"]);
const STUDENT_IMPORT_OUTPUT_KEYS = new Set(["students"]);
const STUDENT_IMPORT_ITEM_KEYS = new Set(["name", "gender", "studentNo", "aliases"]);
const MAX_STUDENT_BATCH = 80;

function parseOptionalGender(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new SchemaValidationError("gender 必须是字符串或 null。");
  const trimmed = value.trim();
  if (trimmed === "男" || trimmed === "女") return trimmed;
  return null;
}

function parseOptionalStudentNo(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new SchemaValidationError("studentNo 必须是字符串或 null。");
  const trimmed = value.trim();
  return trimmed || null;
}

function parseAliasList(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new SchemaValidationError("aliases 必须是数组。");
  const aliases: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed) aliases.push(trimmed);
  }
  return aliases;
}

export function parseStudentImportItem(value: unknown): {
  name: string;
  gender: string | null;
  studentNo: string | null;
  aliases: string[];
} {
  if (!isPlainObject(value)) throw new SchemaValidationError("学生名单项必须是对象。");
  assertNoUnknownKeys(value, STUDENT_IMPORT_ITEM_KEYS, "学生名单项");
  const name = parseRequiredString(value.name, "name").trim();
  if (!name) throw new SchemaValidationError("name 不能为空。");
  return {
    name,
    gender: parseOptionalGender(value.gender),
    studentNo: parseOptionalStudentNo(value.studentNo),
    aliases: parseAliasList(value.aliases),
  };
}

export function parseStudentImportOutput(value: unknown): Array<{
  name: string;
  gender: string | null;
  studentNo: string | null;
  aliases: string[];
}> {
  if (!isPlainObject(value)) throw new SchemaValidationError("名单识别结果必须是对象。");
  assertNoUnknownKeys(value, STUDENT_IMPORT_OUTPUT_KEYS, "名单识别结果");
  if (!Array.isArray(value.students) || value.students.length === 0) {
    throw new SchemaValidationError("未识别到学生姓名。");
  }
  if (value.students.length > MAX_STUDENT_BATCH) {
    throw new SchemaValidationError("一次最多导入 80 名学生。");
  }
  const drafts = [];
  for (const item of value.students) {
    try {
      drafts.push(parseStudentImportItem(item));
    } catch {
      continue;
    }
  }
  if (drafts.length === 0) throw new SchemaValidationError("未识别到学生姓名。");
  return drafts;
}

export function tryParseDirectStudentJson(text: string): Array<{
  name: string;
  gender: string | null;
  studentNo: string | null;
  aliases: string[];
}> | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  try {
    if (Array.isArray(parsed)) {
      return parseStudentImportOutput({ students: parsed });
    }
    return parseStudentImportOutput(parsed);
  } catch {
    return null;
  }
}

export function parseStudentBatchCreateRequest(value: unknown): StudentBatchCreateRequest {
  if (!isPlainObject(value)) throw new SchemaValidationError("批量创建请求必须是对象。");
  assertNoUnknownKeys(value, STUDENT_BATCH_CREATE_KEYS, "批量创建请求");
  const classId = parseRequiredString(value.classId, "classId").trim();
  if (!classId) throw new SchemaValidationError("classId 不能为空。");
  if (!Array.isArray(value.students) || value.students.length < 1 || value.students.length > MAX_STUDENT_BATCH) {
    throw new SchemaValidationError("students 必须包含 1 到 80 名学生。");
  }
  const students = value.students.map((item) => {
    if (!isPlainObject(item)) throw new SchemaValidationError("学生名单项必须是对象。");
    assertNoUnknownKeys(item, STUDENT_BATCH_ITEM_KEYS, "学生名单项");
    const parsed = parseStudentImportItem(item);
    const result: StudentBatchCreateRequest["students"][number] = { name: parsed.name };
    if (parsed.gender) result.gender = parsed.gender;
    if (parsed.studentNo) result.studentNo = parsed.studentNo;
    if (parsed.aliases.length > 0) result.aliases = parsed.aliases;
    return result;
  });
  return { classId, students };
}

export const EXPORT_SCHEMA_VERSION = 1;

export const BACKUP_SCHEMA_VERSION = 1;
