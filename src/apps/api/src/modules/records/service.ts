import { getDb, transaction } from "../../db/index.js";
import type { StudentRecord, RecordType } from "@bzr/shared";

interface RecordRow {
  id: string;
  type: string;
  occurred_at: string;
  title: string;
  summary: string;
  details: string | null;
  involved_people_json: string;
  teacher_action: string | null;
  follow_up: string | null;
  source: string;
  raw_transcript: string | null;
  normalized_text: string | null;
  ai_structured_json: string | null;
  confirmed_by_teacher: number;
  created_at: string;
  updated_at: string;
}

function rowToStudentRecord(row: RecordRow): StudentRecord {
  return {
    id: row.id,
    type: row.type as RecordType,
    occurredAt: row.occurred_at,
    title: row.title,
    summary: row.summary,
    details: row.details,
    involvedPeople: JSON.parse(row.involved_people_json ?? "[]") as string[],
    teacherAction: row.teacher_action,
    followUp: row.follow_up,
    source: row.source,
    rawTranscript: row.raw_transcript,
    normalizedText: row.normalized_text,
    aiStructuredJson: row.ai_structured_json
      ? JSON.parse(row.ai_structured_json)
      : null,
    confirmedByTeacher: Boolean(row.confirmed_by_teacher),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listRecords(filter?: {
  studentId?: string;
  type?: string;
  from?: string;
  to?: string;
}): StudentRecord[] {
  const db = getDb();
  let sql = "SELECT DISTINCT r.* FROM records r";
  const params: unknown[] = [];
  const conditions: string[] = [];

  if (filter?.studentId) {
    sql += " INNER JOIN record_students rs ON r.id = rs.record_id";
    conditions.push("rs.student_id = ?");
    params.push(filter.studentId);
  }

  if (filter?.type) {
    conditions.push("r.type = ?");
    params.push(filter.type);
  }

  if (filter?.from) {
    conditions.push("r.occurred_at >= ?");
    params.push(filter.from);
  }

  if (filter?.to) {
    conditions.push("r.occurred_at <= ?");
    params.push(filter.to);
  }

  if (conditions.length > 0) {
    sql += " WHERE " + conditions.join(" AND ");
  }

  sql += " ORDER BY r.occurred_at DESC";

  const stmt = db.prepare(sql);
  const rows = params.length > 0
    ? stmt.all(...params) as RecordRow[]
    : stmt.all() as RecordRow[];
  return rows.map(rowToStudentRecord);
}

export function getRecordById(id: string): StudentRecord | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM records WHERE id = ?")
    .get(id) as RecordRow | undefined;
  if (!row) return null;
  return rowToStudentRecord(row);
}

export function createRecord(input: {
  studentIds: string[];
  type: RecordType;
  occurredAt: string;
  title: string;
  summary: string;
  details?: string;
  involvedPeople?: string[];
  teacherAction?: string;
  followUp?: string;
  source: string;
  rawTranscript?: string;
  normalizedText?: string;
  aiStructuredJson?: Record<string, unknown>;
  reminders?: Array<{
    studentId?: string;
    dueAt: string;
    content: string;
  }>;
  voiceSessionId?: string;
}): { record: StudentRecord; createdReminderIds: string[] } {
  const db = getDb();
  const now = new Date().toISOString();
  const id = `rec_${crypto.randomUUID().slice(0, 8)}`;

  const createdReminderIds = transaction(() => {
    db.prepare(
      `INSERT INTO records (id, type, occurred_at, title, summary, details, involved_people_json, teacher_action, follow_up, source, raw_transcript, normalized_text, ai_structured_json, confirmed_by_teacher, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `,
    ).run(
      id,
      input.type,
      input.occurredAt,
      input.title,
      input.summary,
      input.details ?? null,
      JSON.stringify(input.involvedPeople ?? []),
      input.teacherAction ?? null,
      input.followUp ?? null,
      input.source,
      input.rawTranscript ?? null,
      input.normalizedText ?? null,
      input.aiStructuredJson ? JSON.stringify(input.aiStructuredJson) : null,
      now,
      now,
    );

    for (const studentId of input.studentIds) {
      db.prepare(
        `INSERT INTO record_students (record_id, student_id, role) VALUES (?, ?, ?)`,
      ).run(id, studentId, "primary");
    }

    const reminderIds: string[] = [];
    if (input.reminders) {
      for (const rem of input.reminders) {
        const remId = `rem_${crypto.randomUUID().slice(0, 8)}`;
        db.prepare(
          `INSERT INTO reminders (id, student_id, record_id, due_at, content, status, created_at)
           VALUES (?, ?, ?, ?, ?, 'pending', ?)
          `,
        ).run(remId, rem.studentId ?? null, id, rem.dueAt, rem.content, now);
        reminderIds.push(remId);
      }
    }

    return reminderIds;
  });

  const record = getRecordById(id)!;
  return { record, createdReminderIds };
}

export function updateRecord(
  id: string,
  input: Partial<{
    title: string;
    summary: string;
    details: string;
    involvedPeople: string[];
    teacherAction: string;
    followUp: string;
  }>,
): StudentRecord | null {
  const db = getDb();
  const existing = db
    .prepare("SELECT * FROM records WHERE id = ?")
    .get(id) as RecordRow | undefined;
  if (!existing) return null;

  const now = new Date().toISOString();

  db.prepare(
    `UPDATE records SET title = ?, summary = ?, details = ?, involved_people_json = ?, teacher_action = ?, follow_up = ?, updated_at = ? WHERE id = ?`,
  ).run(
    input.title ?? existing.title,
    input.summary ?? existing.summary,
    input.details ?? existing.details,
    JSON.stringify(
      input.involvedPeople ??
        JSON.parse(existing.involved_people_json ?? "[]"),
    ),
    input.teacherAction ?? existing.teacher_action,
    input.followUp ?? existing.follow_up,
    now,
    id,
  );

  return getRecordById(id);
}

export function deleteRecord(id: string): boolean {
  const db = getDb();

  const changes = transaction(() => {
    db.prepare("DELETE FROM record_students WHERE record_id = ?").run(id);
    db.prepare("UPDATE reminders SET record_id = NULL WHERE record_id = ?").run(id);
    const result = db.prepare("DELETE FROM records WHERE id = ?").run(id);
    return result.changes;
  });

  return changes > 0;
}
