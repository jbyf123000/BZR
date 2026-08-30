export type RecordType =
  | "情绪观察"
  | "课堂状态"
  | "学习情况"
  | "同伴关系"
  | "纪律事件"
  | "正向表现"
  | "家校沟通"
  | "谈话记录"
  | "重要背景"
  | "跟进提醒";

export type AiIntent =
  | "create_record"
  | "query_student"
  | "generate_parent_message"
  | "generate_talk_card"
  | "set_reminder"
  | "append_previous_record"
  | "clarify";

export type ReminderStatus = "pending" | "completed" | "cancelled";

export type VoiceSessionStatus =
  | "started"
  | "recording"
  | "stopping"
  | "completed"
  | "cancelled"
  | "failed";

export interface Student {
  id: string;
  classId: string;
  name: string;
  gender: string | null;
  studentNo: string | null;
  aliases: string[];
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StudentImportDraft {
  name: string;
  gender: string | null;
  studentNo: string | null;
  aliases: string[];
  existing: boolean;
}

export interface StudentBatchItem {
  name: string;
  gender?: string;
  studentNo?: string;
  aliases?: string[];
}

export interface StudentBatchCreateRequest {
  classId: string;
  students: StudentBatchItem[];
}

export interface Class {
  id: string;
  name: string;
  grade: string | null;
  schoolYear: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StudentRecord {
  id: string;
  type: RecordType;
  occurredAt: string;
  title: string;
  summary: string;
  details: string | null;
  involvedPeople: string[];
  teacherAction: string | null;
  followUp: string | null;
  source: string;
  rawTranscript: string | null;
  normalizedText: string | null;
  aiStructuredJson: unknown;
  confirmedByTeacher: boolean;
  voiceSessionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UploadVoiceResponse {
  session: VoiceSession;
  transcript: string;
  simulated: boolean;
}

export interface RecordStudent {
  recordId: string;
  studentId: string;
  role: string;
}

export interface Reminder {
  id: string;
  studentId: string | null;
  recordId: string | null;
  dueAt: string;
  content: string;
  status: ReminderStatus;
  createdAt: string;
  completedAt: string | null;
  studentAvailable?: boolean;
  recordAvailable?: boolean;
  associationUnavailable?: boolean;
}

export interface VoiceSession {
  id: string;
  status: VoiceSessionStatus;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  audioPath: string | null;
  partialTranscript: string | null;
  finalTranscript: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface AiLog {
  id: string;
  taskType: string;
  inputSummary: string | null;
  contextRecordIds: string[];
  modelName: string | null;
  output: string | null;
  createdAt: string;
}

export interface StudentCandidate {
  studentId: string;
  name: string;
  confidence: number;
  reason: string;
}

export interface RecordDraft {
  type: RecordType;
  occurredAt: string | null;
  occurredAtText: string | null;
  title: string;
  summary: string;
  details: string | null;
  teacherAction: string | null;
  followUp: string | null;
}

export interface ReminderDraft {
  dueAt: string | null;
  dueAtText: string | null;
  content: string;
}

export interface ConfirmationDraft {
  intent: AiIntent;
  confidence: number;
  normalizedText: string;
  studentCandidates: StudentCandidate[];
  recordDraft: RecordDraft | null;
  reminderDrafts: ReminderDraft[];
  needsClarification: boolean;
  clarifyingQuestion: string | null;
}

export interface QueryStudentResult {
  studentId: string;
  answer: string;
  facts: Array<{
    recordId: string;
    date: string;
    type: RecordType;
    summary: string;
  }>;
  possibleSignals: string[];
  suggestions: string[];
  safetyNote: string;
}
export type RecordRangePreset = 7 | 30 | 90;

export interface RecordTimeRange {
  preset?: RecordRangePreset;
  from?: string;
  to?: string;
}

export interface RecordTimelineQuery {
  studentId: string;
  timeRange: RecordTimeRange;
  type?: RecordType;
  limit?: number;
  cursor?: string;
}

export interface RecordCitation {
  recordId: string;
  occurredAt: string;
  type: RecordType;
  sourceText: string;
}

export interface AiContextMeta {
  matchedRecordCount: number;
  usedRecordCount: number;
  recordsTruncated: boolean;
  textFieldsTruncated: boolean;
}

export interface CitedText {
  text: string;
  citations: RecordCitation[];
}

export interface StudentSituationResult {
  studentId: string;
  facts: CitedText[];
  possibleClues: CitedText[];
  pendingConfirmations: CitedText[];
  insufficientData: boolean;
  context: AiContextMeta;
  reviewPrompt: string;
}

export interface TalkCardResult {
  studentId: string;
  recentFacts: CitedText[];
  actionsTaken: CitedText[];
  pendingConfirmations: CitedText[];
  suggestedQuestions: string[];
  citations: RecordCitation[];
  context: AiContextMeta;
  reviewPrompt: string;
}

export interface ParentMessageResult {
  studentId: string;
  draft: string;
  citations: RecordCitation[];
  context: AiContextMeta;
  reviewPrompt: string;
}

export interface ModelStudentSituationOutput {
  studentId: string;
  facts: CitedText[];
  possibleClues: CitedText[];
  pendingConfirmations: CitedText[];
  reviewPrompt: string;
}

export interface ModelTalkCardOutput {
  studentId: string;
  recentFacts: CitedText[];
  actionsTaken: CitedText[];
  pendingConfirmations: CitedText[];
  suggestedQuestions: string[];
  citations: RecordCitation[];
  reviewPrompt: string;
}

export interface ModelParentMessageOutput {
  studentId: string;
  draft: string;
  citations: RecordCitation[];
  reviewPrompt: string;
}
export interface StudentSituationRequest {
  studentId: string;
  timeRange?: RecordTimeRange;
  type?: RecordType;
}

export interface TalkCardRequest {
  studentId: string;
  timeRange?: RecordTimeRange;
  recordIds: string[];
}

export interface ParentMessageRequest {
  studentId: string;
  timeRange?: RecordTimeRange;
  recordId: string;
}

export interface ReminderCreateRequest {
  studentId?: string;
  recordId?: string;
  dueAt: string;
  content: string;
}

export interface ReminderUpdateRequest {
  status?: "pending" | "completed";
  dueAt?: string;
  content?: string;
}

export type ChatMessageRole = "user" | "assistant";
export type ChatMessageStatus = "completed" | "generating" | "failed" | "stopped";

export interface ChatConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatAttachmentView {
  id: string;
  url: string;
  contentType: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: ChatMessageRole;
  content: string | null;
  status: ChatMessageStatus;
  clientRequestId: string | null;
  createdAt: string;
  attachments: ChatAttachmentView[];
}

export interface ChatConversationDetail {
  conversation: ChatConversation;
  messages: ChatMessage[];
}

export interface ChatModelOption {
  id: string;
}

export interface ChatModelList {
  models: ChatModelOption[];
}

export interface ChatSendMessageRequest {
  content: string;
  clientRequestId: string;
  model?: string;
  attachmentIds?: string[];
}

export interface ChatRetryMessageRequest {
  clientRequestId: string;
  model?: string;
}

export interface ChatAttachmentExport {
  id: string;
  key: string;
  contentType: string;
  size: number;
  messageId: string | null;
}


export interface DataExportMeta {
  schemaVersion: number;
  generatedAt: string;
  appVersion: string;
  exportedAt: string;
}

export interface FullDataExport extends DataExportMeta {
  classes: unknown[];
  students: unknown[];
  records: unknown[];
  recordStudents: unknown[];
  reminders: unknown[];
  voiceSessions: unknown[];
  chatConversations: unknown[];
  chatMessages: unknown[];
  chatAttachments: ChatAttachmentExport[];
  backupNote: string;
}

export interface StudentDataExport extends DataExportMeta {
  student: unknown;
  records: unknown[];
  recordStudents: unknown[];
  reminders: unknown[];
}

export interface BackupStatus {
  lastBackupId: string | null;
  lastBackupAt: string | null;
  stale: boolean;
  backupCount: number;
}

export interface BackupCreateResult {
  backupId: string;
  generatedAt: string;
  schemaVersion: number;
  appVersion: string;
  sqliteBytes: number;
  audioFiles: number;
  dryRun: boolean;
}

export interface DiagnosticEventView {
  at: string;
  code: string;
  level: "info" | "warn" | "error";
  stage: string;
  outcome: "ok" | "fail";
  durationMs?: number;
  requestId?: string;
  statusCode?: number;
}

export interface DiagnosticSummary {
  errorCount: number;
  recent: DiagnosticEventView[];
  byCode: Array<{ code: string; count: number }>;
}

export interface RecordTimelinePage {
  items: StudentRecord[];
  nextCursor: string | null;
}

export interface User {
  id: string;
  displayName: string;
}

export interface ApiOk<T> {
  ok: true;
  data: T;
}

export interface ApiError {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export type ApiResult<T> = ApiOk<T> | ApiError;

// ============ Phase 3: WebSocket 流式 ASR 消息协议 ============

/** 客户端 → 服务端 */
export type VoiceStreamClientMessage =
  | VoiceStreamStart
  | VoiceStreamAudioChunk
  | VoiceStreamStop
  | VoiceStreamCancel;

export interface VoiceStreamStart {
  type: "start";
  clientSessionId: string;
  audio: {
    format: string; // 如 "webm-opus" | "mp4" | "ogg-opus"
    sampleRate: number; // Hz，如 16000
  };
}

export interface VoiceStreamAudioChunk {
  type: "audio_chunk";
  sessionId: string;
  seq: number; // 从 1 递增
  timestampMs: number;
  dataBase64: string;
}

export interface VoiceStreamStop {
  type: "stop";
  sessionId: string;
  lastSeq: number;
}

export interface VoiceStreamCancel {
  type: "cancel";
  sessionId: string;
}

/** 服务端 → 客户端 */
export type VoiceStreamServerMessage =
  | VoiceStreamSessionStarted
  | VoiceStreamAck
  | VoiceStreamPartialTranscript
  | VoiceStreamFinalTranscript
  | VoiceStreamError
  | VoiceStreamCancelled;

export interface VoiceStreamSessionStarted {
  type: "session_started";
  sessionId: string;
  clientSessionId: string;
}

export interface VoiceStreamAck {
  type: "ack";
  sessionId: string;
  seq: number;
}

export interface VoiceStreamPartialTranscript {
  type: "partial_transcript";
  sessionId: string;
  text: string;
  isStable: boolean;
}

export interface VoiceStreamFinalTranscript {
  type: "final_transcript";
  sessionId: string;
  text: string;
  simulated: boolean;
}

export interface VoiceStreamError {
  type: "error";
  sessionId?: string;
  code: VoiceStreamErrorCode;
  message: string;
}

export interface VoiceStreamCancelled {
  type: "cancelled";
  sessionId: string;
}

/** 稳定内部错误码，前端据此切换 UI 状态 */
export type VoiceStreamErrorCode =
  | "INVALID_MESSAGE" // 消息格式错误
  | "INVALID_SESSION" // 会话不存在或已结束
  | "INVALID_SEQ" // seq 乱序或回退
  | "UNSUPPORTED_AUDIO" // 音频格式不支持
  | "ASR_AUTH_FAILED" // 第三方鉴权失败
  | "ASR_RATE_LIMITED" // 第三方限流
  | "ASR_TIMEOUT" // 第三方超时
  | "ASR_ERROR" // 第三方其他错误
  | "INTERNAL_ERROR"; // 服务端内部错误
