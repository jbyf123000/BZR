import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { getDb, resetDbForTesting } from "../src/db/index.js";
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
function countRows(table: "records" | "record_students" | "reminders"): number {
  const row: unknown = getDb().prepare(`SELECT COUNT(*) AS count FROM ${table}`).get();
  if (typeof row !== "object" || row === null || !("count" in row) || typeof row.count !== "number") {
    throw new Error("count query returned an invalid row");
  }
  return row.count;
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
  test("Phase 5 production reminder routes拒绝未认证和不存在 ID", async () => {
    const { student } = fixture();
    const headers = { cookie: cookieHeader, "content-type": "application/json" };
    assert.equal((await app!.inject({ method: "GET", url: "/api/reminders" })).statusCode, 401);
    assert.equal((await app!.inject({ method: "POST", url: "/api/reminders", payload: { dueAt: future(), content: "未认证" } })).statusCode, 401);
    assert.equal((await app!.inject({ method: "PATCH", url: "/api/reminders/rem_missing", payload: { status: "completed" } })).statusCode, 401);
    const missing = await app!.inject({ method: "PATCH", url: "/api/reminders/rem_missing", headers, payload: { status: "completed" } });
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.json().error.code, "NOT_FOUND");
    assert.ok(student.id);
  });

  test("Phase 5 production reminder route禁止完成后回退或编辑并保持失败零写入", async () => {
    const { student, record } = fixture();
    const headers = { cookie: cookieHeader, "content-type": "application/json" };
    const created = await app!.inject({ method: "POST", url: "/api/reminders", headers, payload: { studentId: student.id, dueAt: future(), content: "完成后不可改" } });
    assert.equal(created.statusCode, 201);
    const id = created.json().data.id as string;
    const completed = await app!.inject({ method: "PATCH", url: `/api/reminders/${id}`, headers, payload: { status: "completed" } });
    assert.equal(completed.statusCode, 200);
    const completedAt = completed.json().data.completedAt;
    const repeated = await app!.inject({ method: "PATCH", url: `/api/reminders/${id}`, headers, payload: { status: "completed" } });
    assert.equal(repeated.statusCode, 200);
    assert.equal(repeated.json().data.completedAt, completedAt);
    const revert = await app!.inject({ method: "PATCH", url: `/api/reminders/${id}`, headers, payload: { status: "pending" } });
    assert.equal(revert.statusCode, 400);
    assert.equal(revert.json().error.code, "INVALID_STATUS_TRANSITION");
    const edit = await app!.inject({ method: "PATCH", url: `/api/reminders/${id}`, headers, payload: { content: "不应修改" } });
    assert.equal(edit.statusCode, 400);
    assert.equal(edit.json().error.code, "INVALID_STATUS_TRANSITION");
    const otherClass = createClass("Phase 5 无效提醒关联班");
    const otherStudent = createStudent({ classId: otherClass.id, name: "其他提醒学生" });
    const stable = { records: countRows("records"), recordStudents: countRows("record_students"), reminders: countRows("reminders") };
    for (const payload of [
      { dueAt: new Date(Date.now() - 1000).toISOString(), content: "过去" },
      { studentId: "stu_missing", dueAt: future(), content: "无效学生" },
      { recordId: "rec_missing", dueAt: future(), content: "无效记录" },
      { studentId: otherStudent.id, recordId: record.id, dueAt: future(), content: "不一致关联" },
    ]) {
      const response = await app!.inject({ method: "POST", url: "/api/reminders", headers, payload });
      assert.equal(response.statusCode, 400);
    }
    assert.deepEqual({ records: countRows("records"), recordStudents: countRows("record_students"), reminders: countRows("reminders") }, stable);
  });

  test("Phase 5 production reminder list按学生过滤并保留删除后的完成历史", async () => {
    const cls = createClass("Phase 5 提醒列表班");
    const studentA = createStudent({ classId: cls.id, name: "提醒学生甲" });
    const studentB = createStudent({ classId: cls.id, name: "提醒学生乙" });
    const recordA = createRecord({ studentIds: [studentA.id], type: "跟进提醒", occurredAt: new Date().toISOString(), title: "甲记录", summary: "甲", source: "manual" }).record;
    const headers = { cookie: cookieHeader, "content-type": "application/json" };
    const own = await app!.inject({ method: "POST", url: "/api/reminders", headers, payload: { studentId: studentA.id, dueAt: future(3), content: "甲提醒" } });
    const other = await app!.inject({ method: "POST", url: "/api/reminders", headers, payload: { studentId: studentB.id, dueAt: future(4), content: "乙提醒" } });
    const recordOnly = await app!.inject({ method: "POST", url: "/api/reminders", headers, payload: { recordId: recordA.id, dueAt: future(5), content: "甲记录提醒" } });
    assert.equal(own.statusCode, 201);
    assert.equal(other.statusCode, 201);
    assert.equal(recordOnly.statusCode, 201);
    const ownId = own.json().data.id as string;
    const recordOnlyId = recordOnly.json().data.id as string;
    const pendingA = await app!.inject({ method: "GET", url: `/api/reminders?status=pending&studentId=${studentA.id}`, headers });
    assert.deepEqual(new Set(pendingA.json().data.map((item: { id: string }) => item.id)), new Set([ownId, recordOnlyId]));
    const pendingB = await app!.inject({ method: "GET", url: `/api/reminders?status=pending&studentId=${studentB.id}`, headers });
    assert.deepEqual(pendingB.json().data.map((item: { id: string }) => item.id), [other.json().data.id]);
    const completed = await app!.inject({ method: "PATCH", url: `/api/reminders/${recordOnlyId}`, headers, payload: { status: "completed" } });
    assert.equal(completed.statusCode, 200);
    const completedAt = completed.json().data.completedAt;
    assert.equal(deleteRecord(recordA.id), true);
    const history = await app!.inject({ method: "GET", url: `/api/reminders?status=completed&studentId=${studentA.id}`, headers });
    const deletedHistory = history.json().data.find((item: { id: string }) => item.id === recordOnlyId);
    assert.equal(deletedHistory.recordId, recordA.id);
    assert.equal(deletedHistory.completedAt, completedAt);
    assert.equal(deletedHistory.associationUnavailable, true);
  });

  test("Phase 5 production reminder route拒绝已完成提醒的 status+可变字段组合 PATCH", async () => {
    const { student } = fixture();
    const headers = { cookie: cookieHeader, "content-type": "application/json" };
    const dueAt = future(6);
    const created = await app!.inject({
      method: "POST",
      url: "/api/reminders",
      headers,
      payload: { studentId: student.id, dueAt, content: "完成态不可改字段" },
    });
    assert.equal(created.statusCode, 201);
    const createdBody = created.json().data as {
      id: string;
      content: string;
      dueAt: string;
      status: string;
      studentId: string | null;
      recordId: string | null;
      completedAt: string | null;
    };
    const completed = await app!.inject({
      method: "PATCH",
      url: `/api/reminders/${createdBody.id}`,
      headers,
      payload: { status: "completed" },
    });
    assert.equal(completed.statusCode, 200);
    const before = completed.json().data as typeof createdBody;
    assert.equal(before.status, "completed");
    assert.ok(before.completedAt);
    const snapshots = {
      content: before.content,
      dueAt: before.dueAt,
      completedAt: before.completedAt,
      studentId: before.studentId,
      recordId: before.recordId,
      status: before.status,
    };
    for (const payload of [
      { status: "completed", content: "试图改内容" },
      { status: "completed", dueAt: future(8) },
      { status: "completed", content: "试图改内容", dueAt: future(9) },
    ]) {
      const response = await app!.inject({
        method: "PATCH",
        url: `/api/reminders/${createdBody.id}`,
        headers,
        payload,
      });
      assert.equal(response.statusCode, 400);
      assert.equal(response.json().error.code, "INVALID_STATUS_TRANSITION");
      const listed = await app!.inject({
        method: "GET",
        url: `/api/reminders?status=completed&studentId=${student.id}`,
        headers,
      });
      assert.equal(listed.statusCode, 200);
      const persisted = listed.json().data.find((item: { id: string }) => item.id === createdBody.id);
      assert.deepEqual(
        {
          content: persisted.content,
          dueAt: persisted.dueAt,
          completedAt: persisted.completedAt,
          studentId: persisted.studentId,
          recordId: persisted.recordId,
          status: persisted.status,
        },
        snapshots,
      );
    }
  });

  test("Phase 5 production completed list按 studentId 严格隔离已完成提醒", async () => {
    const cls = createClass("Phase 5 已完成隔离班");
    const studentA = createStudent({ classId: cls.id, name: "完成隔离甲" });
    const studentB = createStudent({ classId: cls.id, name: "完成隔离乙" });
    const headers = { cookie: cookieHeader, "content-type": "application/json" };
    const createdA = await app!.inject({
      method: "POST",
      url: "/api/reminders",
      headers,
      payload: { studentId: studentA.id, dueAt: future(3), content: "甲已完成" },
    });
    const createdB = await app!.inject({
      method: "POST",
      url: "/api/reminders",
      headers,
      payload: { studentId: studentB.id, dueAt: future(4), content: "乙已完成" },
    });
    assert.equal(createdA.statusCode, 201);
    assert.equal(createdB.statusCode, 201);
    const idA = createdA.json().data.id as string;
    const idB = createdB.json().data.id as string;
    const completeA = await app!.inject({
      method: "PATCH",
      url: `/api/reminders/${idA}`,
      headers,
      payload: { status: "completed" },
    });
    const completeB = await app!.inject({
      method: "PATCH",
      url: `/api/reminders/${idB}`,
      headers,
      payload: { status: "completed" },
    });
    assert.equal(completeA.statusCode, 200);
    assert.equal(completeB.statusCode, 200);
    const listA = await app!.inject({
      method: "GET",
      url: `/api/reminders?status=completed&studentId=${studentA.id}`,
      headers,
    });
    const listB = await app!.inject({
      method: "GET",
      url: `/api/reminders?status=completed&studentId=${studentB.id}`,
      headers,
    });
    assert.equal(listA.statusCode, 200);
    assert.equal(listB.statusCode, 200);
    assert.deepEqual(listA.json().data.map((item: { id: string }) => item.id), [idA]);
    assert.deepEqual(listB.json().data.map((item: { id: string }) => item.id), [idB]);
    assert.equal(listA.json().data[0].studentId, studentA.id);
    assert.equal(listB.json().data[0].studentId, studentB.id);
  });
});
