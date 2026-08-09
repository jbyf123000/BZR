import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { resetDbForTesting } from "../src/db/index.js";
import { createClass } from "../src/modules/classes/service.js";
import { createStudent } from "../src/modules/students/service.js";
import { createRecord } from "../src/modules/records/service.js";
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

describe("Phase 5 AI production routes", () => {
  test("Phase 5 三个生成路由完成生产 handler 闭环", async () => {
    const { student, record } = fixture();
    const headers = { cookie: cookieHeader, "content-type": "application/json" };
    const range = { from: "2026-07-01T00:00:00Z", to: "2026-08-01T00:00:00Z" };
    const query = await app!.inject({ method: "POST", url: "/api/ai/query-student", headers, payload: { studentId: student.id, timeRange: range } });
    assert.equal(query.statusCode, 200);
    assert.equal(query.json().data.facts[0].citations[0].recordId, record.id);
    const card = await app!.inject({ method: "POST", url: "/api/ai/generate-talk-card", headers, payload: { studentId: student.id, timeRange: range, recordIds: [record.id] } });
    assert.equal(card.statusCode, 200);
    const message = await app!.inject({ method: "POST", url: "/api/ai/generate-parent-message", headers, payload: { studentId: student.id, timeRange: range, recordId: record.id } });
    assert.equal(message.statusCode, 200);
    assert.equal(message.json().data.reviewPrompt, "发送前请老师复核");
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
});
