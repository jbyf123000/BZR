import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { resetDbForTesting } from "../src/db/index.js";
import { createClass } from "../src/modules/classes/service.js";
import { createStudent } from "../src/modules/students/service.js";
import { createRecord } from "../src/modules/records/service.js";
import { deleteRecord } from "../src/modules/records/service.js";
import { reminderRoutes } from "../src/modules/reminders/routes.js";
import { createReminder, listReminders, updateReminder, ReminderServiceError } from "../src/modules/reminders/service.js";
import { createSessionValue, SESSION_COOKIE_NAME } from "../src/modules/auth/service.js";

let app: FastifyInstance | null = null;
let cookieHeader = "";

beforeEach(async () => {
  resetDbForTesting(":memory:");
  cookieHeader = `${SESSION_COOKIE_NAME}=${createSessionValue({ userId: "teacher", displayName: "测试老师", createdAt: Date.now() })}`;
  app = Fastify({ logger: false });
  await app.register(cookie);
  await reminderRoutes(app);
  await app.ready();
});

afterEach(async () => {
  if (app) await app.close();
  app = null;
  resetDbForTesting();
});

function future(hours = 2) { return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString(); }
function fixture() {
  const cls = createClass("Phase 5 提醒班");
  const student = createStudent({ classId: cls.id, name: "提醒学生" });
  const record = createRecord({ studentIds: [student.id], type: "跟进提醒", occurredAt: new Date().toISOString(), title: "跟进", summary: "跟进内容", source: "manual" }).record;
  return { student, record };
}

describe("Phase 5 reminders", () => {
  test("Phase 5 创建、关联校验、完成和重复完成幂等", () => {
    const { student, record } = fixture();
    const reminder = createReminder({ studentId: student.id, recordId: record.id, dueAt: future(), content: "  课后跟进  " });
    assert.equal(reminder.content, "课后跟进");
    const changed = updateReminder(reminder.id, { status: "pending", content: "修改后的提醒" });
    assert.equal(changed?.content, "修改后的提醒");
    assert.throws(() => updateReminder(reminder.id, { status: "cancelled" as never }), (error: unknown) => error instanceof ReminderServiceError && error.code === "INVALID_STATUS");
    const completed = updateReminder(reminder.id, { status: "completed" });
    assert.equal(completed?.status, "completed");
    const completedAt = completed?.completedAt;
    const repeated = updateReminder(reminder.id, { status: "completed" });
    assert.equal(repeated?.completedAt, completedAt);
    assert.throws(() => createReminder({ dueAt: new Date(Date.now() - 1000).toISOString(), content: "过去" }), (error: unknown) => error instanceof ReminderServiceError && error.code === "INVALID_DUE_AT");
    assert.throws(() => createReminder({ studentId: "stu_missing", dueAt: future(), content: "无效关联" }), (error: unknown) => error instanceof ReminderServiceError && error.code === "INVALID_ASSOCIATION");
    assert.throws(() => createReminder({ studentId: student.id, recordId: "rec_missing", dueAt: future(), content: "无效关联" }), (error: unknown) => error instanceof ReminderServiceError && error.code === "INVALID_ASSOCIATION");
  });

  test("Phase 5 production reminder routes支持 pending/completed 列表", async () => {
    const { student } = fixture();
    const headers = { cookie: cookieHeader, "content-type": "application/json" };
    const created = await app!.inject({ method: "POST", url: "/api/reminders", headers, payload: { studentId: student.id, dueAt: future(), content: "路线提醒" } });
    assert.equal(created.statusCode, 201);
    const id = created.json().data.id as string;
    const pending = await app!.inject({ method: "GET", url: "/api/reminders?status=pending", headers });
    assert.equal(pending.statusCode, 200);
    assert.equal(pending.json().data.length, 1);
    const completed = await app!.inject({ method: "PATCH", url: `/api/reminders/${id}`, headers, payload: { status: "completed" } });
    assert.equal(completed.statusCode, 200);
    const history = await app!.inject({ method: "GET", url: "/api/reminders?status=completed", headers });
    assert.equal(history.json().data[0].id, id);
    const invalid = await app!.inject({ method: "GET", url: "/api/reminders?status=cancelled", headers });
    assert.equal(invalid.statusCode, 400);
  });
  test("Phase 5 列表按 studentId 隔离普通和 record-only 提醒", () => {
    const cls = createClass("Phase 5 隔离班");
    const studentA = createStudent({ classId: cls.id, name: "学生甲" });
    const studentB = createStudent({ classId: cls.id, name: "学生乙" });
    const recordA = createRecord({ studentIds: [studentA.id], type: "跟进提醒", occurredAt: new Date().toISOString(), title: "甲记录", summary: "甲", source: "manual" }).record;
    const own = createReminder({ studentId: studentA.id, dueAt: future(3), content: "甲提醒" });
    const other = createReminder({ studentId: studentB.id, dueAt: future(4), content: "乙提醒" });
    const recordOnly = createReminder({ recordId: recordA.id, dueAt: future(5), content: "甲记录提醒" });
    assert.deepEqual(new Set(listReminders("pending", studentA.id).map((item) => item.id)), new Set([own.id, recordOnly.id]));
    assert.deepEqual(listReminders("pending", studentB.id).map((item) => item.id), [other.id]);
    updateReminder(own.id, { status: "completed" });
    updateReminder(other.id, { status: "completed" });
    assert.equal(listReminders("completed", studentA.id).length, 1);
    assert.equal(listReminders("completed", studentB.id).length, 1);
  });

  test("Phase 5 删除记录保留原 recordId、pending/completed 历史和不可用标记", () => {
    const { student, record } = fixture();
    const pending = createReminder({ studentId: student.id, recordId: record.id, dueAt: future(3), content: "待办历史" });
    const completed = createReminder({ studentId: student.id, recordId: record.id, dueAt: future(4), content: "完成历史" });
    const done = updateReminder(completed.id, { status: "completed" });
    const completedAt = done?.completedAt;
    assert.equal(deleteRecord(record.id), true);
    assert.equal(listReminders("pending", student.id)[0]?.recordId, record.id);
    assert.equal(listReminders("pending", student.id)[0]?.associationUnavailable, true);
    const history = listReminders("completed", student.id).find((item) => item.id === completed.id);
    assert.equal(history?.recordId, record.id);
    assert.equal(history?.associationUnavailable, true);
    assert.equal(history?.completedAt, completedAt);
    assert.ok(pending.id);
  });

  test("Phase 5 路由拒绝非法 JSON 类型和未知字段", async () => {
    const headers = { cookie: cookieHeader, "content-type": "application/json" };
    const invalidCreate = await app!.inject({ method: "POST", url: "/api/reminders", headers, payload: { dueAt: 123, content: "x" } });
    assert.equal(invalidCreate.statusCode, 400);
    const invalidUnknown = await app!.inject({ method: "POST", url: "/api/reminders", headers, payload: { dueAt: future(), content: "x", extra: true } });
    assert.equal(invalidUnknown.statusCode, 400);
    const invalidUpdate = await app!.inject({ method: "PATCH", url: "/api/reminders/rem_missing", headers, payload: { status: 123 } });
    assert.equal(invalidUpdate.statusCode, 400);
    const invalidList = await app!.inject({ method: "GET", url: "/api/reminders?studentId[]=bad", headers });
    assert.equal(invalidList.statusCode, 400);
  });

  test("Phase 5 完成操作并发调用保持同一 completedAt", async () => {
    const reminder = createReminder({ dueAt: future(3), content: "并发完成" });
    const results = await Promise.all([Promise.resolve(updateReminder(reminder.id, { status: "completed" })), Promise.resolve(updateReminder(reminder.id, { status: "completed" }))]);
    assert.equal(results[0]?.completedAt, results[1]?.completedAt);
    assert.equal(results[0]?.status, "completed");
  });
});
