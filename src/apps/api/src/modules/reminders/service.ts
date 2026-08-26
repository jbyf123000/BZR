import { getDb } from "../../db/index.js";
import type { Reminder, ReminderCreateRequest, ReminderUpdateRequest } from "@bzr/shared";
import { DELETED_RECORD_SOURCE } from "../records/service.js";

interface ReminderRow {
  id: string;
  student_id: string | null;
  record_id: string | null;
  due_at: string;
  content: string;
  status: string;
  created_at: string;
  completed_at: string | null;
  student_available?: number;
  record_available?: number;
}

export class ReminderServiceError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "ReminderServiceError";
  }
}

function rowToReminder(row: ReminderRow): Reminder {
  const studentAvailable = row.student_available === undefined ? undefined : Boolean(row.student_available);
  const recordAvailable = row.record_available === undefined ? undefined : Boolean(row.record_available);
  return {
    id: row.id,
    studentId: row.student_id,
    recordId: row.record_id,
    dueAt: row.due_at,
    content: row.content,
    status: row.status as Reminder["status"],
    createdAt: row.created_at,
    completedAt: row.completed_at,
    ...(studentAvailable === undefined ? {} : { studentAvailable }),
    ...(recordAvailable === undefined ? {} : { recordAvailable }),
    ...(studentAvailable === false || recordAvailable === false ? { associationUnavailable: true } : {}),
  };
}

function parseFutureIso(value: unknown): string {
  if (typeof value !== "string" || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) || Number.isNaN(Date.parse(value))) {
    throw new ReminderServiceError("VALIDATION_ERROR", "dueAt 必须是带时区的合法 ISO 时间。");
  }
  const normalized = new Date(value).toISOString();
  if (Date.parse(normalized) <= Date.now()) throw new ReminderServiceError("INVALID_DUE_AT", "提醒时间必须晚于当前时间。");
  return normalized;
}

function validateAssociations(studentId?: string, recordId?: string): void {
  const db = getDb();
  if (studentId && !db.prepare("SELECT id FROM students WHERE id = ?").get(studentId)) throw new ReminderServiceError("INVALID_ASSOCIATION", "关联学生不存在。");
  if (recordId) {
    const record = db.prepare("SELECT id, source FROM records WHERE id = ?").get(recordId) as { id: string; source: string } | undefined;
    if (!record || record.source === DELETED_RECORD_SOURCE) throw new ReminderServiceError("INVALID_ASSOCIATION", "关联记录不存在或不可用。");
  }
  if (studentId && recordId && !db.prepare("SELECT 1 FROM record_students WHERE record_id = ? AND student_id = ?").get(recordId, studentId)) {
    throw new ReminderServiceError("INVALID_ASSOCIATION", "关联记录不属于该学生。");
  }
}

function selectSql(status?: string, studentId?: string, reminderId?: string): { sql: string; params: string[] } {
  const conditions: string[] = [];
  const params: string[] = [DELETED_RECORD_SOURCE];
  if (status) { conditions.push("rem.status = ?"); params.push(status); }
  if (studentId) {
    conditions.push("(rem.student_id = ? OR (rem.student_id IS NULL AND EXISTS (SELECT 1 FROM record_students filter_rs WHERE filter_rs.record_id = rem.record_id AND filter_rs.student_id = ?)))");
    params.push(studentId, studentId);
  }
  if (reminderId) { conditions.push("rem.id = ?"); params.push(reminderId); }
  const order = status === "completed"
    ? "ORDER BY rem.completed_at DESC, rem.id DESC"
    : status === "pending"
      ? "ORDER BY rem.due_at ASC, rem.id ASC"
      : "ORDER BY CASE rem.status WHEN 'pending' THEN 0 ELSE 1 END, rem.due_at ASC, rem.completed_at DESC, rem.id ASC";
  return {
    sql: `SELECT rem.*,
      CASE WHEN rem.student_id IS NULL THEN 1 WHEN s.id IS NOT NULL THEN 1 ELSE 0 END AS student_available,
      CASE WHEN rem.record_id IS NULL THEN 1 WHEN r.id IS NOT NULL AND r.source != ? THEN 1 ELSE 0 END AS record_available
      FROM reminders rem
      LEFT JOIN students s ON s.id = rem.student_id
      LEFT JOIN records r ON r.id = rem.record_id
      ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""} ${order}`,
    params,
  };
}

function loadReminder(id: string): Reminder | null {
  const query = selectSql(undefined, undefined, id);
  const row = getDb().prepare(query.sql).get(...query.params) as ReminderRow | undefined;
  return row ? rowToReminder(row) : null;
}

export function listReminders(status?: string, studentId?: string): Reminder[] {
  if (status !== undefined && status !== "pending" && status !== "completed") throw new ReminderServiceError("INVALID_STATUS", "提醒状态无效。");
  if (studentId !== undefined && typeof studentId !== "string") throw new ReminderServiceError("VALIDATION_ERROR", "studentId 必须是字符串。");
  const query = selectSql(status, studentId);
  return (getDb().prepare(query.sql).all(...query.params) as ReminderRow[]).map(rowToReminder);
}

export function createReminder(input: ReminderCreateRequest): Reminder {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ReminderServiceError("VALIDATION_ERROR", "提醒创建请求无效。");
  if (input.studentId !== undefined && typeof input.studentId !== "string") throw new ReminderServiceError("VALIDATION_ERROR", "studentId 必须是字符串。");
  if (input.recordId !== undefined && typeof input.recordId !== "string") throw new ReminderServiceError("VALIDATION_ERROR", "recordId 必须是字符串。");
  if (typeof input.content !== "string") throw new ReminderServiceError("VALIDATION_ERROR", "提醒内容必须是字符串。");
  const content = input.content.trim();
  if (!content || content.length > 5000) throw new ReminderServiceError("VALIDATION_ERROR", "提醒内容不能为空且不能超过 5000 字符。");
  const dueAt = parseFutureIso(input.dueAt);
  validateAssociations(input.studentId, input.recordId);
  const db = getDb();
  const now = new Date().toISOString();
  const id = `rem_${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(`INSERT INTO reminders (id, student_id, record_id, due_at, content, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)`).run(id, input.studentId ?? null, input.recordId ?? null, dueAt, content, now);
  return loadReminder(id)!;
}

export function updateReminder(id: string, input: ReminderUpdateRequest): Reminder | null {
  const db = getDb();
  const existing = db.prepare("SELECT * FROM reminders WHERE id = ?").get(id) as ReminderRow | undefined;
  if (!existing) return null;
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ReminderServiceError("VALIDATION_ERROR", "提醒更新请求无效。");
  if (input.status !== undefined && input.status !== "pending" && input.status !== "completed") throw new ReminderServiceError("INVALID_STATUS", "提醒状态无效。");
  if (input.content !== undefined && typeof input.content !== "string") throw new ReminderServiceError("VALIDATION_ERROR", "提醒内容必须是字符串。");
  if (input.status === undefined && input.dueAt === undefined && input.content === undefined) throw new ReminderServiceError("VALIDATION_ERROR", "提醒更新请求不能为空。");
  if (existing.status === "completed") {
    if (input.status === "completed" && input.content === undefined && input.dueAt === undefined) return loadReminder(id);
    throw new ReminderServiceError("INVALID_STATUS_TRANSITION", "已完成提醒不能回退状态或修改。");
  }
  const content = input.content === undefined ? existing.content : input.content.trim();
  if (!content || content.length > 5000) throw new ReminderServiceError("VALIDATION_ERROR", "提醒内容不能为空且不能超过 5000 字符。");
  const dueAt = input.dueAt === undefined ? existing.due_at : parseFutureIso(input.dueAt);
  const completing = input.status === "completed";
  db.prepare("UPDATE reminders SET status = ?, due_at = ?, content = ?, completed_at = CASE WHEN ? = 'completed' THEN COALESCE(completed_at, ?) ELSE completed_at END WHERE id = ? AND status = 'pending'")
    .run(completing ? "completed" : "pending", dueAt, content, completing ? "completed" : "pending", new Date().toISOString(), id);
  return loadReminder(id);
}
