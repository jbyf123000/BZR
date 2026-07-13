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
