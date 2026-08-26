import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { getDb, resetDbForTesting } from "../src/db/index.js";
import { createClass } from "../src/modules/classes/service.js";
import { createStudent } from "../src/modules/students/service.js";
import { createRecord, deleteRecord } from "../src/modules/records/service.js";
import { aiRoutes } from "../src/modules/ai/routes.js";
import { createSessionValue, SESSION_COOKIE_NAME } from "../src/modules/auth/service.js";

let app: FastifyInstance | null = null;
let cookieHeader = "";

beforeEach(async () => {
  resetDbForTesting(":memory:");
  cookieHeader = `${SESSION_COOKIE_NAME}=${createSessionValue({ userId: "teacher", displayName: "测试老师", createdAt: Date.now() })}`;
  app = Fastify({ logger: false });
  await app.register(cookie);
  await aiRoutes(app);
  await app.ready();
});

afterEach(async () => {
  if (app) await app.close();
  app = null;
  resetDbForTesting();
});

function fixture() {
  const cls = createClass("Phase 5 路由班");
  const student = createStudent({ classId: cls.id, name: "目标学生" });
  const record = createRecord({ studentIds: [student.id], type: "学习情况", occurredAt: "2026-07-20T10:00:00.000Z", title: "作业", summary: "完成作业", source: "manual" }).record;
  return { student, record };
}

function countRows(table: "records" | "record_students" | "reminders"): number {
  const row: unknown = getDb().prepare(`SELECT COUNT(*) AS count FROM ${table}`).get();
  if (typeof row !== "object" || row === null || !("count" in row) || typeof row.count !== "number") {
    throw new Error("count query returned an invalid row");
  }
  return row.count;
}

describe("Phase 5 AI production routes", () => {
  test("Phase 5 三个生成路由完成生产 handler 闭环", async () => {
    const { student, record } = fixture();
    const headers = { cookie: cookieHeader, "content-type": "application/json" };
    const range = { from: "2026-07-01T00:00:00Z", to: "2026-08-01T00:00:00Z" };
    const query = await app!.inject({ method: "POST", url: "/api/ai/query-student", headers, payload: { studentId: student.id, timeRange: range } });
    assert.equal(query.statusCode, 200);
    assert.equal(query.json().data.facts[0].citations[0].recordId, record.id);
    assert.equal(query.json().data.facts[0].citations[0].sourceText, record.summary);
    assert.equal(query.json().data.context.usedRecordCount, 1);
    const card = await app!.inject({ method: "POST", url: "/api/ai/generate-talk-card", headers, payload: { studentId: student.id, timeRange: range, recordIds: [record.id] } });
    assert.equal(card.statusCode, 200);
    assert.equal(card.json().data.reviewPrompt, "内容仅供老师复核，不替代事实记录或专业判断。");
    const message = await app!.inject({ method: "POST", url: "/api/ai/generate-parent-message", headers, payload: { studentId: student.id, timeRange: range, recordId: record.id } });
    assert.equal(message.statusCode, 200);
    assert.equal(message.json().data.reviewPrompt, "发送前请老师复核");
    assert.equal(message.json().data.citations[0].sourceText, record.summary);
    const sendRoute = await app!.inject({ method: "POST", url: "/api/messages/send", headers, payload: {} });
    assert.equal(sendRoute.statusCode, 404);
  });

  test("Phase 5 路由拒绝缺失选择和未认证请求", async () => {
    const { student } = fixture();
    const invalid = await app!.inject({ method: "POST", url: "/api/ai/generate-talk-card", headers: { cookie: cookieHeader, "content-type": "application/json" }, payload: { studentId: student.id, recordIds: [] } });
    assert.equal(invalid.statusCode, 400);
    const unauthorized = await app!.inject({ method: "POST", url: "/api/ai/query-student", payload: { studentId: student.id } });
    assert.equal(unauthorized.statusCode, 401);
    const daysBypass = await app!.inject({ method: "POST", url: "/api/ai/query-student", headers: { cookie: cookieHeader, "content-type": "application/json" }, payload: { studentId: student.id, days: 30 } });
    assert.equal(daysBypass.statusCode, 400);
    const invalidDate = await app!.inject({ method: "POST", url: "/api/ai/query-student", headers: { cookie: cookieHeader, "content-type": "application/json" }, payload: { studentId: student.id, timeRange: { from: "2026-07-01", to: "2026-07-02T00:00:00Z" } } });
    assert.equal(invalidDate.statusCode, 400);
    const unknownField = await app!.inject({ method: "POST", url: "/api/ai/query-student", headers: { cookie: cookieHeader, "content-type": "application/json" }, payload: { studentId: student.id, unknown: true } });
    assert.equal(unknownField.statusCode, 400);
  });

  test("Phase 5 无数据返回安全空结果且三个生成路由均拒绝未认证", async () => {
    const cls = createClass("Phase 5 空数据班");
    const student = createStudent({ classId: cls.id, name: "无记录学生" });
    const headers = { cookie: cookieHeader, "content-type": "application/json" };
    const response = await app!.inject({ method: "POST", url: "/api/ai/query-student", headers, payload: { studentId: student.id, timeRange: { from: "2026-07-01T00:00:00Z", to: "2026-08-01T00:00:00Z" } } });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().data.insufficientData, true);
    assert.deepEqual(response.json().data.facts, []);
    assert.deepEqual(response.json().data.context, { matchedRecordCount: 0, usedRecordCount: 0, recordsTruncated: false, textFieldsTruncated: false });
    assert.equal(response.json().data.reviewPrompt, "内容仅供老师复核，不替代事实记录或专业判断。");
    for (const [url, payload] of [
      ["/api/ai/query-student", { studentId: student.id }],
      ["/api/ai/generate-talk-card", { studentId: student.id, recordIds: ["rec_missing"] }],
      ["/api/ai/generate-parent-message", { studentId: student.id, recordId: "rec_missing" }],
    ] as const) {
      const unauthorized = await app!.inject({ method: "POST", url, payload });
      assert.equal(unauthorized.statusCode, 401);
    }
  });

  test("Phase 5 talk-card 与 parent-message 拒绝范围外、跨学生、未确认和已删除记录", async () => {
    const cls = createClass("Phase 5 选中记录班");
    const student = createStudent({ classId: cls.id, name: "目标学生" });
    const other = createStudent({ classId: cls.id, name: "其他学生" });
    const make = (studentId: string, occurredAt: string, title: string) => createRecord({ studentIds: [studentId], type: "课堂状态", occurredAt, title, summary: title, source: "manual" }).record;
    const outOfRange = make(student.id, "2026-01-10T10:00:00.000Z", "范围外");
    const otherRecord = make(other.id, "2026-07-20T10:00:00.000Z", "跨学生");
    const unconfirmed = make(student.id, "2026-07-21T10:00:00.000Z", "未确认");
    const deleted = make(student.id, "2026-07-22T10:00:00.000Z", "已删除");
    getDb().prepare("UPDATE records SET confirmed_by_teacher = 0 WHERE id = ?").run(unconfirmed.id);
    assert.equal(deleteRecord(deleted.id), true);
    const headers = { cookie: cookieHeader, "content-type": "application/json" };
    const range = { from: "2026-07-01T00:00:00Z", to: "2026-08-01T00:00:00Z" };
    for (const recordId of [outOfRange.id, otherRecord.id, unconfirmed.id, deleted.id]) {
      const card = await app!.inject({ method: "POST", url: "/api/ai/generate-talk-card", headers, payload: { studentId: student.id, timeRange: range, recordIds: [recordId] } });
      assert.equal(card.statusCode, 400);
      assert.equal(card.json().error.code, "CONTEXT_VALIDATION_FAILED");
      const message = await app!.inject({ method: "POST", url: "/api/ai/generate-parent-message", headers, payload: { studentId: student.id, timeRange: range, recordId } });
      assert.equal(message.statusCode, 400);
      assert.equal(message.json().error.code, "CONTEXT_VALIDATION_FAILED");
    }
  });

  test("Phase 5 三类生成成功、无数据和失败路径均零写入", async () => {
    const { student, record } = fixture();
    const noDataStudent = createStudent({ classId: createClass("Phase 5 零写入空数据班").id, name: "无数据学生" });
    const headers = { cookie: cookieHeader, "content-type": "application/json" };
    const range = { from: "2026-07-01T00:00:00Z", to: "2026-08-01T00:00:00Z" };
    const before = { records: countRows("records"), recordStudents: countRows("record_students"), reminders: countRows("reminders") };
    assert.equal((await app!.inject({ method: "POST", url: "/api/ai/query-student", headers, payload: { studentId: student.id, timeRange: range } })).statusCode, 200);
    assert.equal((await app!.inject({ method: "POST", url: "/api/ai/generate-talk-card", headers, payload: { studentId: student.id, timeRange: range, recordIds: [record.id] } })).statusCode, 200);
    assert.equal((await app!.inject({ method: "POST", url: "/api/ai/generate-parent-message", headers, payload: { studentId: student.id, timeRange: range, recordId: record.id } })).statusCode, 200);
    assert.equal((await app!.inject({ method: "POST", url: "/api/ai/query-student", headers, payload: { studentId: noDataStudent.id, timeRange: range } })).statusCode, 200);
    assert.equal((await app!.inject({ method: "POST", url: "/api/ai/query-student", headers, payload: { studentId: student.id, timeRange: range, unknown: true } })).statusCode, 400);
    assert.equal((await app!.inject({ method: "POST", url: "/api/ai/generate-talk-card", headers, payload: { studentId: student.id, timeRange: range, recordIds: ["rec_missing"] } })).statusCode, 400);
    assert.equal((await app!.inject({ method: "POST", url: "/api/ai/generate-parent-message", headers, payload: { studentId: student.id, timeRange: range, recordId: "rec_missing" } })).statusCode, 400);
    assert.deepEqual({ records: countRows("records"), recordStudents: countRows("record_students"), reminders: countRows("reminders") }, before);
  });
});
