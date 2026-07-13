import { getDb } from "../../db/index.js";

export function exportAll(): {
  classes: unknown[];
  students: unknown[];
  records: unknown[];
  reminders: unknown[];
  exportedAt: string;
} {
  const db = getDb();

  return {
    classes: db.prepare("SELECT * FROM classes").all(),
    students: db.prepare("SELECT * FROM students").all(),
    records: db.prepare("SELECT * FROM records").all(),
    reminders: db.prepare("SELECT * FROM reminders").all(),
    exportedAt: new Date().toISOString(),
  };
}

export function exportByStudent(studentId: string): {
  student: unknown;
  records: unknown[];
  reminders: unknown[];
  exportedAt: string;
} {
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

  const reminders = db
    .prepare("SELECT * FROM reminders WHERE student_id = ? ORDER BY due_at ASC")
    .all(studentId);

  return {
    student,
    records,
    reminders,
    exportedAt: new Date().toISOString(),
  };
}
