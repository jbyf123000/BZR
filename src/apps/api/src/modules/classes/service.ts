import { getDb } from "../../db/index.js";
import type { Class } from "@bzr/shared";

interface ClassRow {
  id: string;
  name: string;
  grade: string | null;
  school_year: string | null;
  created_at: string;
  updated_at: string;
}

function rowToClass(row: ClassRow): Class {
  return {
    id: row.id,
    name: row.name,
    grade: row.grade,
    schoolYear: row.school_year,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listClasses(): Class[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM classes ORDER BY created_at DESC")
    .all() as ClassRow[];
  return rows.map(rowToClass);
}

export function createClass(
  name: string,
  grade?: string,
  schoolYear?: string,
): Class {
  const db = getDb();
  const now = new Date().toISOString();
  const id = `cls_${crypto.randomUUID().slice(0, 8)}`;

  db.prepare(
    `INSERT INTO classes (id, name, grade, school_year, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
    `,
  ).run(id, name, grade ?? null, schoolYear ?? null, now, now);

  return rowToClass(
    db.prepare("SELECT * FROM classes WHERE id = ?").get(id) as ClassRow,
  );
}

export function deleteClass(id: string): { success: boolean; reason?: string } {
  const db = getDb();
  const existing = db.prepare("SELECT id FROM classes WHERE id = ?").get(id) as
    | { id: string }
    | undefined;
  if (!existing) return { success: false };

  const students = db
    .prepare("SELECT COUNT(*) AS count FROM students WHERE class_id = ?")
    .get(id) as { count: number };
  if (students.count > 0) {
    return {
      success: false,
      reason: `该班级还有 ${students.count} 名学生，无法删除。请先处理学生数据。`,
    };
  }

  const changes = db.prepare("DELETE FROM classes WHERE id = ?").run(id).changes;
  return { success: changes > 0 };
}
