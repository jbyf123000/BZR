import { getDb } from "../../db/index.js";
import type {
  ConfirmationDraft,
  QueryStudentResult,
  RecordType,
  StudentCandidate,
} from "@bzr/shared";
import {
  parseModelConfirmationOutput,
  SchemaValidationError,
} from "@bzr/shared";
import {
  createTextModelAdapter,
  type TextModelAdapter,
} from "../../adapters/text-model/index.js";
import { getVoiceSession } from "../voice/service.js";

const MAX_TRANSCRIPT_LENGTH = 4000;

export class AiServiceError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AiServiceError";
  }
}

interface ClassStudentRow {
  id: string;
  name: string;
  aliases_json: string;
}

function loadClassStudents(classId: string): ClassStudentRow[] {
  const db = getDb();
  const cls = db
    .prepare("SELECT id FROM classes WHERE id = ?")
    .get(classId) as { id: string } | undefined;
  if (!cls) {
    throw new AiServiceError("CLASS_NOT_FOUND", "未找到指定班级。");
  }

  return db
    .prepare(
      "SELECT id, name, aliases_json FROM students WHERE class_id = ? ORDER BY name",
    )
    .all(classId) as ClassStudentRow[];
}

function resolveTranscript(input: {
  finalTranscript?: string;
  voiceSessionId?: string;
}): string {
  const provided = input.finalTranscript?.trim() ?? "";
  if (input.voiceSessionId) {
    const session = getVoiceSession(input.voiceSessionId);
    if (!session) {
      throw new AiServiceError(
        "VOICE_SESSION_NOT_FOUND",
        "未找到对应的语音会话。",
      );
    }
    if (session.status !== "completed") {
      throw new AiServiceError(
        "VOICE_SESSION_NOT_COMPLETED",
        "语音会话尚未完成，无法准备确认草稿。",
      );
    }
    const finalTranscript = session.finalTranscript?.trim() ?? "";
    if (!finalTranscript) {
      throw new AiServiceError(
        "VOICE_SESSION_NOT_COMPLETED",
        "语音会话没有可用的最终转写。",
      );
    }
    if (provided && provided !== finalTranscript) {
      throw new AiServiceError(
        "VOICE_TRANSCRIPT_MISMATCH",
        "提交的转写与服务端语音会话不一致。",
      );
    }
    return finalTranscript;
  }

  if (!provided) {
    throw new AiServiceError(
      "VALIDATION_ERROR",
      "finalTranscript 和 classId 不能为空。",
    );
  }
  return provided;
}

function matchStudentCandidates(
  transcript: string,
  students: ClassStudentRow[],
): StudentCandidate[] {
  const candidates: StudentCandidate[] = [];
  const seen = new Set<string>();

  for (const student of students) {
    if (transcript.includes(student.name)) {
      if (!seen.has(student.id)) {
        seen.add(student.id);
        candidates.push({
          studentId: student.id,
          name: student.name,
          confidence: 0.95,
          reason: "姓名精确匹配",
        });
      }
      continue;
    }

    let aliases: string[] = [];
    try {
      aliases = JSON.parse(student.aliases_json) as string[];
    } catch {
      aliases = [];
    }
    for (const alias of aliases) {
      if (alias && transcript.includes(alias)) {
        if (!seen.has(student.id)) {
          seen.add(student.id);
          candidates.push({
            studentId: student.id,
            name: student.name,
            confidence: 0.85,
            reason: `别名匹配：${alias}`,
          });
        }
        break;
      }
    }
  }

  return candidates;
}

function buildSystemPrompt(): string {
  return [
    "你是班主任记录整理助手。",
    "仅根据提供的转写文本和当前班级学生姓名/别名整理一条记录草稿。",
    "只允许 intent 为 create_record 或 clarify。",
    "不要编造学生 ID，不要输出未知字段。",
    "发生时间不确定时 occurredAt 必须为 null。",
    "只返回 JSON 对象。",
  ].join("");
}

function buildUserPrompt(
  transcript: string,
  students: ClassStudentRow[],
): string {
  const roster = students
    .map((student) => {
      let aliases: string[] = [];
      try {
        aliases = JSON.parse(student.aliases_json) as string[];
      } catch {
        aliases = [];
      }
      const aliasText =
        aliases.filter(Boolean).length > 0
          ? `（别名：${aliases.filter(Boolean).join("、")}）`
          : "";
      return `- ${student.name}${aliasText}`;
    })
    .join("\n");

  return [
    `当前时间：${new Date().toISOString()}`,
    "当前班级学生：",
    roster || "（无）",
    "",
    `转写文本：${transcript}`,
  ].join("\n");
}
function buildRepairPrompt(raw: string, originalUserMessage: string): string {
  return [
    "请仅返回修复后的合法 JSON。",
    "字段仅允许：intent, confidence, normalizedText, recordDraft, needsClarification, clarifyingQuestion。",
    "intent 只能是 create_record 或 clarify。",
    "原始请求：",
    originalUserMessage.slice(0, 1200),
    "以下是需要修复的内容：",
    raw.slice(0, 1200),
  ].join("\n");
}

function parseModelJson(raw: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AiServiceError("AI_INVALID_JSON", "整理结果不是合法 JSON。");
  }
  try {
    return parseModelConfirmationOutput(parsed);
  } catch (error) {
    if (error instanceof SchemaValidationError) {
      throw new AiServiceError(error.code, "整理结果未通过校验。");
    }
    throw error;
  }
}

async function completeWithRetry(
  adapter: TextModelAdapter,
  systemPrompt: string,
  userMessage: string,
) {
  let raw: string;
  try {
    raw = await adapter.complete({ systemPrompt, userMessage });
  } catch {
    throw new AiServiceError("AI_PREPARE_FAILED", "整理服务暂时不可用。");
  }

  try {
    return parseModelJson(raw);
  } catch (firstError) {
    if (
      !(firstError instanceof AiServiceError) ||
      (firstError.code !== "AI_INVALID_JSON" &&
        firstError.code !== "AI_SCHEMA_VALIDATION_FAILED")
    ) {
      throw firstError;
    }

    let repaired: string;
    try {
      repaired = await adapter.complete({
        systemPrompt,
        userMessage: buildRepairPrompt(raw, userMessage),
      });
    } catch {
      throw new AiServiceError("AI_PREPARE_FAILED", "整理服务暂时不可用。");
    }

    try {
      return parseModelJson(repaired);
    } catch {
      throw firstError;
    }
  }
}

export async function prepareConfirmation(
  input: {
    classId: string;
    finalTranscript?: string;
    voiceSessionId?: string;
  },
  adapter: TextModelAdapter = createTextModelAdapter(),
): Promise<ConfirmationDraft> {
  if (!input.classId) {
    throw new AiServiceError("VALIDATION_ERROR", "classId 不能为空。");
  }

  const transcript = resolveTranscript(input);
  if (transcript.length > MAX_TRANSCRIPT_LENGTH) {
    throw new AiServiceError(
      "VALIDATION_ERROR",
      "转写文本过长，请缩短后重试。",
    );
  }

  const students = loadClassStudents(input.classId);
  const modelOutput = await completeWithRetry(
    adapter,
    buildSystemPrompt(),
    buildUserPrompt(transcript, students),
  );

  const studentCandidates = matchStudentCandidates(
    transcript,
    students,
  );

  let intent: ConfirmationDraft["intent"] = modelOutput.intent;
  let needsClarification = modelOutput.needsClarification;
  let clarifyingQuestion = modelOutput.clarifyingQuestion;

  if (
    modelOutput.intent === "clarify" ||
    studentCandidates.length !== 1 ||
    needsClarification
  ) {
    intent = "clarify";
    needsClarification = true;
    if (!clarifyingQuestion) {
      if (studentCandidates.length === 0) {
        clarifyingQuestion = "未能识别学生，请选择一名现有学生。";
      } else if (studentCandidates.length > 1) {
        clarifyingQuestion = "匹配到多名学生，请确认是哪一位。";
      } else {
        clarifyingQuestion = "请确认学生与记录内容后保存。";
      }
    }
  }

  return {
    intent,
    confidence: modelOutput.confidence,
    normalizedText: modelOutput.normalizedText,
    studentCandidates,
    recordDraft: modelOutput.recordDraft,
    reminderDrafts: [],
    needsClarification,
    clarifyingQuestion,
  };
}

export function normalizeTranscript(
  text: string,
  classId: string,
): ConfirmationDraft {
  const students = loadClassStudents(classId);
  const studentCandidates = matchStudentCandidates(text, students);

  return {
    intent: studentCandidates.length === 1 ? "create_record" : "clarify",
    confidence: studentCandidates.length > 0 ? 0.8 : 0.5,
    normalizedText: text,
    studentCandidates,
    recordDraft: {
      type: "情绪观察" as RecordType,
      occurredAt: null,
      occurredAtText: null,
      title: "语音记录",
      summary: text,
      details: null,
      teacherAction: null,
      followUp: null,
    },
    reminderDrafts: [],
    needsClarification: studentCandidates.length !== 1,
    clarifyingQuestion:
      studentCandidates.length === 0
        ? "未能识别学生，请确认是哪个学生。"
        : studentCandidates.length > 1
          ? "匹配到多名学生，请确认是哪一位。"
          : null,
  };
}

export function queryStudent(
  studentId: string,
  _query: string,
  days: number = 30,
): QueryStudentResult {
  const db = getDb();

  const student = db
    .prepare("SELECT * FROM students WHERE id = ?")
    .get(studentId) as { name: string } | undefined;

  if (!student) {
    return {
      studentId,
      answer: "未找到该学生。",
      facts: [],
      possibleSignals: [],
      suggestions: [],
      safetyNote: "以上只是基于历史记录的可能相关线索，不代表确定原因。",
    };
  }

  const since = new Date(
    Date.now() - days * 24 * 60 * 60 * 1000,
  ).toISOString();

  const records = db
    .prepare(
      `SELECT r.* FROM records r
       INNER JOIN record_students rs ON r.id = rs.record_id
       WHERE rs.student_id = ? AND r.occurred_at >= ?
       ORDER BY r.occurred_at DESC
       LIMIT 10`,
    )
    .all(studentId, since) as Array<{
      id: string;
      occurred_at: string;
      type: RecordType;
      summary: string;
    }>;

  const facts = records.map((r) => ({
    recordId: r.id,
    date: r.occurred_at,
    type: r.type,
    summary: r.summary,
  }));

  return {
    studentId,
    answer: `近 ${days} 天有 ${facts.length} 条可能相关记录。`,
    facts,
    possibleSignals: [],
    suggestions: [],
    safetyNote: "以上只是基于历史记录的可能相关线索，不代表确定原因。",
  };
}

export function generateParentMessage(
  studentId: string,
  recordId?: string,
): { draft: string } {
  const db = getDb();
  const student = db
    .prepare("SELECT * FROM students WHERE id = ?")
    .get(studentId) as { name: string } | undefined;

  if (!student) {
    return { draft: "未找到该学生。" };
  }

  let summary = "";
  if (recordId) {
    const record = db
      .prepare("SELECT * FROM records WHERE id = ?")
      .get(recordId) as { summary: string } | undefined;
    if (record) {
      summary = record.summary;
    }
  }

  const draft = `家长您好，今天${student.name}${summary ? " " + summary : "有一些情况想和您沟通"}。请您在方便时回复，谢谢。`;

  return { draft };
}

export function generateTalkCard(studentId: string): {
  recentEvents: Array<{ date: string; summary: string }>;
  lastPositive: string | null;
  suggestions: string[];
} {
  const db = getDb();
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const records = db
    .prepare(
      `SELECT r.* FROM records r
       INNER JOIN record_students rs ON r.id = rs.record_id
       WHERE rs.student_id = ? AND r.occurred_at >= ?
       ORDER BY r.occurred_at DESC
       LIMIT 5`,
    )
    .all(studentId, since) as Array<{
      occurred_at: string;
      type: RecordType;
      summary: string;
    }>;

  const recentEvents = records.map((r) => ({
    date: r.occurred_at,
    summary: r.summary,
  }));

  const positive = records.find((r) => r.type === "正向表现");

  return {
    recentEvents,
    lastPositive: positive ? positive.summary : null,
    suggestions: ["建议先低压力短谈，确认是否有具体诱因。"],
  };
}
