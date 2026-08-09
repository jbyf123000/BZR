import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { parseRecordTimeRange } from "@bzr/shared";
import { resetDbForTesting } from "../src/db/index.js";
import { createClass } from "../src/modules/classes/service.js";
import { createStudent } from "../src/modules/students/service.js";
import { createRecord, getRecordById, listRecordTimeline, updateRecord, deleteRecord } from "../src/modules/records/service.js";
import { ensureVoiceSession, updateVoiceSession } from "../src/modules/voice/service.js";
import { createReminder, listReminders, updateReminder } from "../src/modules/reminders/service.js";
import { exportAll, exportByStudent } from "../src/modules/export/service.js";
import { recordRoutes } from "../src/modules/records/routes.js";
import { createSessionValue, SESSION_COOKIE_NAME } from "../src/modules/auth/service.js";

let app: FastifyInstance | null = null;
let cookieHeader = "";

beforeEach(async () => {
  resetDbForTesting(":memory:");
  cookieHeader = `${SESSION_COOKIE_NAME}=${createSessionValue({ userId: "teacher", displayName: "测试老师", createdAt: Date.now() })}`;
  app = Fastify({ logger: false });
  await app.register(cookie);
  await recordRoutes(app);
  await app.ready();
});

afterEach(async () => {
  if (app) await app.close();
  app = null;
  resetDbForTesting();
});

function fixture() {
  const cls = createClass("Phase 5 测试班");
  const student = createStudent({ classId: cls.id, name: "目标学生" });
  const other = createStudent({ classId: cls.id, name: "其他学生" });
  return { student, other };
}

function record(studentId: string, occurredAt: string, title: string) {
  return createRecord({ studentIds: [studentId], type: "课堂状态", occurredAt, title, summary: title, source: "manual" }).record;
}

describe("Phase 5 record query", () => {
  test("Phase 5 预设和自定义时间范围遵守边界", () => {
    const now = new Date("2026-07-31T12:00:00.000Z");
    const range = parseRecordTimeRange({ preset: 30 }, now);
    assert.equal(range.from, "2026-07-01T12:00:00.000Z");
    assert.equal(range.to, "2026-07-31T12:00:00.000Z");
    assert.throws(() => parseRecordTimeRange({ from: "2026-07-01", to: "2026-07-02T00:00:00Z" }), /带时区/);
    assert.throws(() => parseRecordTimeRange({ from: "2026-07-03T00:00:00Z", to: "2026-07-02T00:00:00Z" }), /from < to/);
    assert.throws(() => parseRecordTimeRange({ from: "2025-01-01T00:00:00Z", to: "2026-01-02T00:00:00Z" }), /365/);
  });

  test("Phase 5 游标按相同发生时间稳定分页无重复漏项", () => {
    const { student } = fixture();
    const occurredAt = "2026-07-20T10:00:00.000Z";
    const created = [record(student.id, occurredAt, "一"), record(student.id, occurredAt, "二"), record(student.id, occurredAt, "三")];
    const first = listRecordTimeline({ studentId: student.id, timeRange: { from: "2026-07-01T00:00:00Z", to: "2026-08-01T00:00:00Z" }, limit: 2 });
    assert.equal(first.items.length, 2);
    assert.ok(first.nextCursor);
    const second = listRecordTimeline({ studentId: student.id, timeRange: { from: "2026-07-01T00:00:00Z", to: "2026-08-01T00:00:00Z" }, limit: 2, cursor: first.nextCursor ?? undefined });
    assert.equal(second.items.length, 1);
    assert.equal(new Set([...first.items, ...second.items].map((item) => item.id)).size, 3);
    assert.deepEqual(new Set([...first.items, ...second.items].map((item) => item.id)), new Set(created.map((item) => item.id)));
  });

  test("Phase 5 生产时间线路由支持类型和鉴权", async () => {
    const { student } = fixture();
    record(student.id, "2026-07-20T10:00:00.000Z", "命中");
    const response = await app!.inject({ method: "GET", url: `/api/records/timeline?studentId=${student.id}&preset=30&type=${encodeURIComponent("课堂状态")}`, headers: { cookie: cookieHeader } });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().data.items.length, 1);
    const unauthorized = await app!.inject({ method: "GET", url: `/api/records/timeline?studentId=${student.id}&preset=30` });
    assert.equal(unauthorized.statusCode, 401);
    const unknown = await app!.inject({ method: "GET", url: `/api/records/timeline?studentId=${student.id}&preset=30&days=30`, headers: { cookie: cookieHeader } });
    assert.equal(unknown.statusCode, 400);
  });
  test("Phase 5 7/30/90 预设边界、类型排除和 limit 上限", () => {
    const now = new Date("2026-07-31T12:00:00.000Z");
    for (const preset of [7, 30, 90] as const) {
      const range = parseRecordTimeRange({ preset }, now);
      assert.equal(Date.parse(range.to) - Date.parse(range.from), preset * 24 * 60 * 60 * 1000);
    }
    const { student } = fixture();
    const classroom = record(student.id, "2026-07-20T10:00:00.000Z", "课堂记录");
    createRecord({ studentIds: [student.id], type: "学习情况", occurredAt: classroom.occurredAt, title: "学习记录", summary: "学习", source: "manual" });
    const page = listRecordTimeline({ studentId: student.id, timeRange: { preset: 30 }, type: "课堂状态", limit: 1 });
    assert.deepEqual(page.items.map((item) => item.type), ["课堂状态"]);
    assert.throws(() => listRecordTimeline({ studentId: student.id, timeRange: { preset: 30 }, limit: 51 }), /limit/);
  });

  test("Phase 5 cursor 篡改、换学生、换类型和换 limit 都稳定拒绝", () => {
    const { student, other } = fixture();
    record(student.id, "2026-07-20T10:00:00.000Z", "一");
    record(student.id, "2026-07-19T10:00:00.000Z", "二");
    const first = listRecordTimeline({ studentId: student.id, timeRange: { preset: 90 }, limit: 1 });
    assert.ok(first.nextCursor);
    const cursor = first.nextCursor!;
    const altered = `${cursor.slice(0, -1)}${cursor.endsWith("A") ? "B" : "A"}`;
    assert.throws(() => listRecordTimeline({ studentId: student.id, timeRange: { preset: 90 }, limit: 1, cursor: altered }), /游标/);
    assert.throws(() => listRecordTimeline({ studentId: other.id, timeRange: { preset: 90 }, limit: 1, cursor }), /游标/);
    assert.throws(() => listRecordTimeline({ studentId: student.id, timeRange: { preset: 90 }, type: "学习情况", limit: 1, cursor }), /游标/);
    assert.throws(() => listRecordTimeline({ studentId: student.id, timeRange: { preset: 90 }, limit: 2, cursor }), /游标/);
  });
  test("Phase 5 记录详情始终严格绑定 studentId", async () => {
    const { student, other } = fixture();
    const target = record(student.id, "2026-07-20T10:00:00.000Z", "目标详情");
    const headers = { cookie: cookieHeader };
    const valid = await app!.inject({ method: "GET", url: `/api/records/${target.id}?studentId=${student.id}`, headers });
    assert.equal(valid.statusCode, 200);
    assert.equal(valid.json().data.id, target.id);
    for (const url of [
      `/api/records/${target.id}`,
      `/api/records/${target.id}?studentId=`,
      `/api/records/${target.id}?studentId=${student.id}&studentId=${other.id}`,
      `/api/records/${target.id}?studentId=${student.id}&unexpected=true`,
      `/api/records/${target.id}?studentId=${other.id}`,
    ]) {
      const response = await app!.inject({ method: "GET", url, headers });
      assert.ok(response.statusCode >= 400 && response.statusCode < 500);
      assert.equal(response.json().error.code, "RECORD_UNAVAILABLE");
      assert.equal(response.json().data, undefined);
    }
  });

  test("Phase 5 tombstone 清空正文、阻止导出泄露和记录复活", () => {
    const { student } = fixture();
    const voiceSessionId = "phase5_tombstone_voice";
    const secret = "删除前不可见正文-Phase5";
    ensureVoiceSession(voiceSessionId);
    updateVoiceSession(voiceSessionId, { status: "completed", finalTranscript: secret });
    const created = createRecord({
      studentIds: [student.id], type: "课堂状态", occurredAt: "2026-07-20T10:00:00.000Z",
      title: secret, summary: secret, details: secret, involvedPeople: [secret], teacherAction: secret,
      followUp: secret, source: "voice", rawTranscript: secret, normalizedText: secret,
      aiStructuredJson: { intent: "create_record", confidence: 0.9 }, voiceSessionId,
    });
    const reminder = createReminder({ studentId: student.id, recordId: created.record.id, dueAt: new Date(Date.now() + 3_600_000).toISOString(), content: "保留历史" });
    const completed = updateReminder(reminder.id, { status: "completed" });
    const completedAt = completed?.completedAt;
    assert.equal(deleteRecord(created.record.id), true);

    const allExport = exportAll();
    const studentExport = exportByStudent(student.id);
    assert.ok(!JSON.stringify(allExport.records).includes(secret));
    assert.ok(!JSON.stringify(studentExport.records).includes(secret));
    const tombstone = (allExport.records as Array<Record<string, unknown>>).find((row) => row.id === created.record.id);
    assert.equal(tombstone?.source, "__phase5_deleted_record__");
    assert.equal(tombstone?.title, "[已删除记录]");
    assert.equal(tombstone?.summary, "[已删除记录]");
    assert.equal(tombstone?.details, null);
    assert.equal(tombstone?.involved_people_json, "[]");
    assert.equal(tombstone?.teacher_action, null);
    assert.equal(tombstone?.follow_up, null);
    assert.equal(tombstone?.raw_transcript, null);
    assert.equal(tombstone?.normalized_text, null);
    assert.equal(tombstone?.ai_structured_json, null);
    assert.equal(tombstone?.voice_session_id, null);
    assert.equal(tombstone?.confirmed_by_teacher, 0);
    assert.equal(getRecordById(created.record.id), null);
    assert.equal(updateRecord(created.record.id, { title: "复活" }), null);
    assert.equal(listRecordTimeline({ studentId: student.id, timeRange: { from: "2026-07-01T00:00:00Z", to: "2026-08-01T00:00:00Z" } }).items.length, 0);

    const history = listReminders("completed", student.id).find((item) => item.id === reminder.id);
    assert.equal(history?.recordId, created.record.id);
    assert.equal(history?.associationUnavailable, true);
    assert.equal(history?.completedAt, completedAt);

    const retry = createRecord({
      studentIds: [student.id], type: "课堂状态", occurredAt: "2026-07-21T10:00:00.000Z",
      title: "重试记录", summary: "重试记录", source: "voice", rawTranscript: secret,
      normalizedText: secret, aiStructuredJson: { intent: "create_record", confidence: 0.9 }, voiceSessionId,
    });
    assert.equal(retry.created, true);
    assert.notEqual(retry.record.id, created.record.id);
  });
});
