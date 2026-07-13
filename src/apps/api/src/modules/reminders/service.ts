import { getDb } from "../../db/index.js";
import type { Reminder } from "@bzr/shared";

interface ReminderRow {
  id: string;
  student_id: string | null;
  record_id: string | null;
  due_at: string;
  content: string;
  status: string;
  created_at: string;
  completed_at: string | null;
}

function rowToReminder(row: ReminderRow): Reminder {
  return {
    id: row.id,
    studentId: row.student_id,
    recordId: row.record_id,
    dueAt: row.due_at,
    content: row.content,
    status: row.status as Reminder["status"],
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

export function listReminders(status?: string): Reminder[] {
  const db = getDb();
  if (status) {
    const rows = db
      .prepare("SELECT * FROM reminders WHERE status = ? ORDER BY due_at ASC")
      .all(status) as ReminderRow[];
    return rows.map(rowToReminder);
  }
  const rows = db
    .prepare("SELECT * FROM reminders ORDER BY due_at ASC")
    .all() as ReminderRow[];
  return rows.map(rowToReminder);
}

export function createReminder(input: {
  studentId?: string;
  recordId?: string;
  dueAt: string;
  content: string;
}): Reminder {
  const db = getDb();
  const now = new Date().toISOString();
  const id = `rem_${crypto.randomUUID().slice(0, 8)}`;

  db.prepare(
    `INSERT INTO reminders (id, student_id, record_id, due_at, content, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?)
    `,
  ).run(
    id,
    input.studentId ?? null,
    input.recordId ?? null,
    input.dueAt,
    input.content,
    now,
  );

  return rowToReminder(
    db.prepare("SELECT * FROM reminders WHERE id = ?").get(id) as ReminderRow,
  );
}

export function updateReminder(
  id: string,
  input: Partial<{
    status: string;
    dueAt: string;
    content: string;
  }>,
): Reminder | null {
  const db = getDb();
  const existing = db
    .prepare("SELECT * FROM reminders WHERE id = ?")
    .get(id) as ReminderRow | undefined;
  if (!existing) return null;

  const now = new Date().toISOString();

  db.prepare(
    `UPDATE reminders SET status = ?, due_at = ?, content = ?, completed_at = ? WHERE id = ?`,
  ).run(
    input.status ?? existing.status,
    input.dueAt ?? existing.due_at,
    input.content ?? existing.content,
    input.status === "completed" ? now : existing.completed_at,
    id,
  );

  return rowToReminder(
    db.prepare("SELECT * FROM reminders WHERE id = ?").get(id) as ReminderRow,
  );
}
