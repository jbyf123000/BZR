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
