import { getDb, transaction } from "../../db/index.js";
import type { Student } from "@bzr/shared";

interface StudentRow {
  id: string;
  class_id: string;
  name: string;
  gender: string | null;
  student_no: string | null;
  aliases_json: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

function rowToStudent(row: StudentRow): Student {
  return {
    id: row.id,
    classId: row.class_id,
    name: row.name,
    gender: row.gender,
    studentNo: row.student_no,
    aliases: JSON.parse(row.aliases_json ?? "[]") as string[],
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listStudents(classId?: string): Student[] {
  const db = getDb();
  if (classId) {
    const rows = db
      .prepare("SELECT * FROM students WHERE class_id = ? ORDER BY name")
      .all(classId) as StudentRow[];
    return rows.map(rowToStudent);
  }
  const rows = db
    .prepare("SELECT * FROM students ORDER BY name")
    .all() as StudentRow[];
  return rows.map(rowToStudent);
}

export function getStudentById(id: string): Student | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM students WHERE id = ?")
    .get(id) as StudentRow | undefined;
  if (!row) return null;
  return rowToStudent(row);
}

export function createStudent(input: {
  classId: string;
  name: string;
  gender?: string;
  studentNo?: string;
  aliases?: string[];
  notes?: string;
}): Student {
  const db = getDb();
  const now = new Date().toISOString();
  const id = `stu_${crypto.randomUUID().slice(0, 8)}`;

  db.prepare(
    `INSERT INTO students (id, class_id, name, gender, student_no, aliases_json, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
  ).run(
    id,
    input.classId,
    input.name,
    input.gender ?? null,
    input.studentNo ?? null,
    JSON.stringify(input.aliases ?? []),
    input.notes ?? null,
    now,
    now,
  );

  return rowToStudent(
    db.prepare("SELECT * FROM students WHERE id = ?").get(id) as StudentRow,
  );
}

export function createStudentsBatch(
  classId: string,
  items: Array<{
    name: string;
    gender?: string;
    studentNo?: string;
    aliases?: string[];
  }>,
): Student[] {
  const exists = getDb()
    .prepare("SELECT id FROM classes WHERE id = ?")
    .get(classId) as { id: string } | undefined;
  if (!exists) return [];
  return transaction(() =>
    items.map((item) =>
      createStudent({
        classId,
        name: item.name,
        gender: item.gender,
        studentNo: item.studentNo,
        aliases: item.aliases,
      }),
    ),
  );
}

export function updateStudent(
  id: string,
  input: Partial<{
    name: string;
    gender: string;
    studentNo: string;
    aliases: string[];
    notes: string;
  }>,
): Student | null {
  const db = getDb();
  const existing = db
    .prepare("SELECT * FROM students WHERE id = ?")
    .get(id) as StudentRow | undefined;
  if (!existing) return null;

  const now = new Date().toISOString();

  db.prepare(
    `UPDATE students SET name = ?, gender = ?, student_no = ?, aliases_json = ?, notes = ?, updated_at = ? WHERE id = ?`,
  ).run(
    input.name ?? existing.name,
    input.gender ?? existing.gender,
    input.studentNo ?? existing.student_no,
    input.aliases ? JSON.stringify(input.aliases) : existing.aliases_json,
    input.notes ?? existing.notes,
    now,
    id,
  );

  return getStudentById(id);
}

export function deleteStudent(id: string): { success: boolean; reason?: string } {
  const db = getDb();

  const linkedRecords = db
    .prepare("SELECT COUNT(*) as cnt FROM record_students WHERE student_id = ?")
    .get(id) as { cnt: number };

  if (linkedRecords.cnt > 0) {
    return {
      success: false,
      reason: `该学生有 ${linkedRecords.cnt} 条关联记录，无法删除。请先处理相关记录。`,
    };
  }

  const changes = transaction(() => {
    db.prepare("UPDATE reminders SET student_id = NULL WHERE student_id = ?").run(id);
    const result = db.prepare("DELETE FROM students WHERE id = ?").run(id);
    return result.changes;
  });

  return { success: changes > 0 };
}
