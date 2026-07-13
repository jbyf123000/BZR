import { getDb } from "../../db/index.js";
import type {
  ConfirmationDraft,
  QueryStudentResult,
  RecordType,
} from "@bzr/shared";

export function normalizeTranscript(
  text: string,
  classId: string,
): ConfirmationDraft {
  const db = getDb();

  const students = db
    .prepare("SELECT * FROM students WHERE class_id = ?")
    .all(classId) as Array<{
      id: string;
      name: string;
      aliases_json: string;
    }>;

  const studentCandidates = [];
  for (const s of students) {
    if (text.includes(s.name)) {
      studentCandidates.push({
        studentId: s.id,
        name: s.name,
        confidence: 0.95,
        reason: "姓名精确匹配",
      });
    } else {
      const aliases = JSON.parse(s.aliases_json) as string[];
      for (const alias of aliases) {
        if (alias && text.includes(alias)) {
          studentCandidates.push({
            studentId: s.id,
            name: s.name,
            confidence: 0.85,
            reason: `别名匹配：${alias}`,
          });
          break;
        }
      }
    }
  }

  return {
    intent: "create_record",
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
    needsClarification: studentCandidates.length === 0,
    clarifyingQuestion:
      studentCandidates.length === 0 ? "未能识别学生，请确认是哪个学生。" : null,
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
