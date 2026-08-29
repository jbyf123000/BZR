import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import type { FullDataExport, StudentDataExport } from "@bzr/shared";
import { getDb, resetDbForTesting } from "../src/db/index.js";
import { createClass } from "../src/modules/classes/service.js";
import { createStudent } from "../src/modules/students/service.js";
import { createRecord } from "../src/modules/records/service.js";
import { createReminder } from "../src/modules/reminders/service.js";
import { createVoiceSession } from "../src/modules/voice/service.js";
import { exportRoutes } from "../src/modules/export/routes.js";
import { createSessionValue, SESSION_COOKIE_NAME } from "../src/modules/auth/service.js";

let app: FastifyInstance | null = null;
let cookieHeader = "";

beforeEach(async () => {
  resetDbForTesting(":memory:");
  cookieHeader = `${SESSION_COOKIE_NAME}=${createSessionValue({ userId: "teacher", displayName: "测试老师", createdAt: Date.now() })}`;
  app = Fastify({ logger: false });
  await app.register(cookie);
  await exportRoutes(app);
  await app.ready();
});

afterEach(async () => {
  if (app) await app.close();
  app = null;
  resetDbForTesting();
});

function countRows(table: "classes" | "students" | "records" | "record_students" | "reminders" | "voice_sessions" | "chat_conversations" | "chat_messages"): number {
  const row: unknown = getDb().prepare(`SELECT COUNT(*) AS count FROM ${table}`).get();
  if (typeof row !== "object" || row === null || !("count" in row) || typeof row.count !== "number") {
    throw new Error("count query returned an invalid row");
  }
  return row.count;
}

function fixture() {
  const cls = createClass("Phase 6 导出班");
  const student = createStudent({ classId: cls.id, name: "导出学生甲" });
  const other = createStudent({ classId: cls.id, name: "导出学生乙" });
  const record = createRecord({
    studentIds: [student.id],
    type: "学习情况",
    occurredAt: "2026-07-20T10:00:00.000Z",
    title: "作业观察",
    summary: "完成课堂练习",
    source: "manual",
  }).record;
  const reminder = createReminder({
    studentId: student.id,
    recordId: record.id,
    dueAt: new Date(Date.now() + 3_600_000).toISOString(),
    content: "跟进课堂练习",
  });
  const voiceSession = createVoiceSession();
  return { cls, student, other, record, reminder, voiceSession };
}

function ids(rows: unknown[], key: string): Set<string> {
  const found = new Set<string>();
  for (const row of rows) {
    if (typeof row !== "object" || row === null || !(key in row)) throw new Error(`missing ${key}`);
    const value = row[key];
    if (typeof value !== "string") throw new Error(`${key} is not a string`);
    found.add(value);
  }
  return found;
}

describe("Phase 6 export", () => {
  test("Phase 6 未认证不能导出", async () => {
    assert.equal((await app!.inject({ method: "GET", url: "/api/export/all" })).statusCode, 401);
    assert.equal((await app!.inject({ method: "GET", url: "/api/export/student/stu_missing" })).statusCode, 401);
  });

  test("Phase 6 全量导出带版本元数据、完整表和引用一致性且零写入", async () => {
    const { cls, student, record, reminder, voiceSession } = fixture();
    const db = getDb();
    db.prepare(
      `INSERT INTO chat_conversations (id, title, created_at, updated_at)
       VALUES (?, ?, ?, ?)`,
    ).run(
      "chat_conv_export_1",
      "导出对话夹具",
      "2026-07-20T11:00:00.000Z",
      "2026-07-20T11:05:00.000Z",
    );
    db.prepare(
      `INSERT INTO chat_messages (id, conversation_id, role, content, status, client_request_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "chat_msg_user_1",
      "chat_conv_export_1",
      "user",
      "请总结本周课堂观察",
      "completed",
      "client_req_export_1",
      "2026-07-20T11:00:01.000Z",
    );
    db.prepare(
      `INSERT INTO chat_messages (id, conversation_id, role, content, status, client_request_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "chat_msg_assistant_failed_1",
      "chat_conv_export_1",
      "assistant",
      null,
      "failed",
      null,
      "2026-07-20T11:00:02.000Z",
    );
    const before = {
      classes: countRows("classes"),
      students: countRows("students"),
      records: countRows("records"),
      recordStudents: countRows("record_students"),
      reminders: countRows("reminders"),
      voiceSessions: countRows("voice_sessions"),
      chatConversations: countRows("chat_conversations"),
      chatMessages: countRows("chat_messages"),
    };
    const response = await app!.inject({ method: "GET", url: "/api/export/all", headers: { cookie: cookieHeader } });
    assert.equal(response.statusCode, 200);
    const data = response.json().data as FullDataExport;
    assert.equal(data.schemaVersion, 1);
    assert.equal(data.appVersion, process.env.APP_VERSION ?? "0.1.0");
    assert.match(data.generatedAt, /(?:Z|[+-]\d{2}:?\d{2})$/);
    assert.equal(data.exportedAt, data.generatedAt);
    assert.ok(!("aiLogs" in data));
    assert.ok(!JSON.stringify(data).includes("audioBase64"));
    assert.equal(data.classes.length, 1);
    assert.equal(data.students.length, 2);
    assert.equal(data.records.length, 1);
    assert.equal(data.recordStudents.length, 1);
    assert.equal(data.reminders.length, 1);
    assert.equal(data.voiceSessions.length, 1);
    assert.equal(data.chatConversations.length, 1);
    assert.equal(data.chatMessages.length, 2);
    assert.deepEqual(data.chatAttachments, []);
    assert.equal(data.backupNote, "数据库备份不含对象存储里的图。");
    assert.equal(JSON.stringify(data).includes("object_key"), false);
    const classIds = ids(data.classes, "id");
    const studentIds = ids(data.students, "id");
    const recordIds = ids(data.records, "id");
    const voiceIds = ids(data.voiceSessions, "id");
    assert.ok(classIds.has(cls.id));
    assert.ok(studentIds.has(student.id));
    assert.ok(recordIds.has(record.id));
    assert.ok(voiceIds.has(voiceSession.id));
    const failedMessage = data.chatMessages.find((row) => {
      return typeof row === "object" && row !== null && "id" in row && row.id === "chat_msg_assistant_failed_1";
    });
    assert.ok(failedMessage);
    if (typeof failedMessage !== "object" || failedMessage === null || !("content" in failedMessage) || !("status" in failedMessage)) {
      throw new Error("failed chat message shape invalid");
    }
    assert.equal(failedMessage.content, null);
    assert.equal(failedMessage.status, "failed");
    for (const row of data.students) {
      if (typeof row !== "object" || row === null || !("class_id" in row) || typeof row.class_id !== "string") {
        throw new Error("student class_id missing");
      }
      assert.ok(classIds.has(row.class_id));
    }
    for (const row of data.recordStudents) {
      if (typeof row !== "object" || row === null || !("record_id" in row) || !("student_id" in row)) {
        throw new Error("record_students keys missing");
      }
      assert.equal(typeof row.record_id, "string");
      assert.equal(typeof row.student_id, "string");
      if (typeof row.record_id === "string") assert.ok(recordIds.has(row.record_id));
      if (typeof row.student_id === "string") assert.ok(studentIds.has(row.student_id));
    }
    for (const row of data.reminders) {
      if (typeof row !== "object" || row === null || !("id" in row)) throw new Error("reminder id missing");
      assert.equal(row.id, reminder.id);
      if ("student_id" in row && row.student_id !== null) {
        assert.equal(typeof row.student_id, "string");
        if (typeof row.student_id === "string") assert.ok(studentIds.has(row.student_id));
      }
      if ("record_id" in row && row.record_id !== null) {
        assert.equal(typeof row.record_id, "string");
        if (typeof row.record_id === "string") assert.ok(recordIds.has(row.record_id));
      }
    }
    for (const row of data.records) {
      if (typeof row !== "object" || row === null || !("voice_session_id" in row)) continue;
      if (row.voice_session_id !== null && row.voice_session_id !== undefined) {
        assert.equal(typeof row.voice_session_id, "string");
        if (typeof row.voice_session_id === "string") assert.ok(voiceIds.has(row.voice_session_id));
      }
    }
    assert.deepEqual({
      classes: countRows("classes"),
      students: countRows("students"),
      records: countRows("records"),
      recordStudents: countRows("record_students"),
      reminders: countRows("reminders"),
      voiceSessions: countRows("voice_sessions"),
      chatConversations: countRows("chat_conversations"),
      chatMessages: countRows("chat_messages"),
    }, before);
  });

  test("Phase 6 学生导出隔离未知学生 404 且不泄露其他学生记录", async () => {
    const { student, other, record } = fixture();
    const headers = { cookie: cookieHeader };
    const missing = await app!.inject({ method: "GET", url: "/api/export/student/stu_missing", headers });
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.json().error.code, "STUDENT_NOT_FOUND");
    const response = await app!.inject({ method: "GET", url: `/api/export/student/${student.id}`, headers });
    assert.equal(response.statusCode, 200);
    const data = response.json().data as StudentDataExport;
    assert.equal(data.schemaVersion, 1);
    if (typeof data.student !== "object" || data.student === null || !("id" in data.student)) {
      throw new Error("student export missing id");
    }
    assert.equal(data.student.id, student.id);
    assert.deepEqual([...ids(data.records, "id")], [record.id]);
    for (const row of data.recordStudents) {
      if (typeof row !== "object" || row === null || !("student_id" in row)) throw new Error("record_students student_id missing");
      assert.equal(row.student_id, student.id);
    }
    assert.equal(JSON.stringify(data).includes(other.id), false);
    assert.ok(!("chatConversations" in data));
    assert.ok(!("chatMessages" in data));
    assert.ok(!("chatAttachments" in data));
  });

  test("Phase 6 全量导出空对话表为数组", async () => {
    fixture();
    const response = await app!.inject({ method: "GET", url: "/api/export/all", headers: { cookie: cookieHeader } });
    assert.equal(response.statusCode, 200);
    const data = response.json().data as FullDataExport;
    assert.deepEqual(data.chatConversations, []);
    assert.deepEqual(data.chatMessages, []);
    assert.deepEqual(data.chatAttachments, []);
    assert.equal(data.backupNote, "数据库备份不含对象存储里的图。");
    assert.ok(!("aiLogs" in data));
  });
});
