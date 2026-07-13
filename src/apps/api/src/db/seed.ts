import { getDb } from "./index.js";

const db = getDb();

const now = new Date().toISOString();

const classId = `cls_${crypto.randomUUID().slice(0, 8)}`;
db.prepare(
  `INSERT OR IGNORE INTO classes (id, name, grade, school_year, created_at, updated_at)
   VALUES (?, ?, ?, ?, ?, ?)`,
).run(classId, "示例班级", "七年级", "2025-2026", now, now);

const students = [
  { name: "张三", gender: "male", aliases: ["三三"] },
  { name: "李四", gender: "female", aliases: ["四四"] },
  { name: "王五", gender: "male", aliases: [] },
];

for (const s of students) {
  const id = `stu_${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT OR IGNORE INTO students (id, class_id, name, gender, student_no, aliases_json, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    classId,
    s.name,
    s.gender,
    null,
    JSON.stringify(s.aliases),
    "示例学生，不是真实数据。",
    now,
    now,
  );
}

console.log("Seed data inserted.");
