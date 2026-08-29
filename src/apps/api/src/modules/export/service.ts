import type { FullDataExport, StudentDataExport } from "@bzr/shared";
import { getDb } from "../../db/index.js";

const EXPORT_SCHEMA_VERSION = 1;

function metadata(): {
  schemaVersion: number;
  generatedAt: string;
  appVersion: string;
  exportedAt: string;
} {
  const generatedAt = new Date().toISOString();
  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    generatedAt,
    appVersion: process.env.APP_VERSION ?? "0.1.0",
    exportedAt: generatedAt,
  };
}

export function exportAll(): FullDataExport {
  const db = getDb();
  return {
    ...metadata(),
    classes: db.prepare("SELECT * FROM classes").all(),
    students: db.prepare("SELECT * FROM students").all(),
    records: db.prepare("SELECT * FROM records").all(),
    recordStudents: db.prepare("SELECT * FROM record_students").all(),
    reminders: db.prepare("SELECT * FROM reminders").all(),
    voiceSessions: db.prepare("SELECT * FROM voice_sessions").all(),
    chatConversations: db.prepare("SELECT * FROM chat_conversations").all(),
    chatMessages: db.prepare("SELECT * FROM chat_messages").all(),
  };
}

export function exportByStudent(studentId: string): StudentDataExport {
  const db = getDb();
  const student = db.prepare("SELECT * FROM students WHERE id = ?").get(studentId);
  const records = db
    .prepare(
      `SELECT r.* FROM records r
       INNER JOIN record_students rs ON r.id = rs.record_id
       WHERE rs.student_id = ?
       ORDER BY r.occurred_at DESC`,
    )
    .all(studentId);
  const recordStudents = db
    .prepare(
      `SELECT rs.* FROM record_students rs
       INNER JOIN records r ON r.id = rs.record_id
       WHERE rs.student_id = ?`,
    )
    .all(studentId);
  const reminders = db
    .prepare("SELECT * FROM reminders WHERE student_id = ? ORDER BY due_at ASC")
    .all(studentId);

  return {
    ...metadata(),
    student,
    records,
    recordStudents,
    reminders,
  };
}
