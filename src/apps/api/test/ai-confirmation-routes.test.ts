import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { resetDbForTesting, getDb } from "../src/db/index.js";
import { createClass } from "../src/modules/classes/service.js";
import { createStudent } from "../src/modules/students/service.js";
import {
  ensureVoiceSession,
  updateVoiceSession,
} from "../src/modules/voice/service.js";
import { createSessionValue, SESSION_COOKIE_NAME } from "../src/modules/auth/service.js";
import { aiRoutes } from "../src/modules/ai/routes.js";
import { recordRoutes } from "../src/modules/records/routes.js";
import { listRecords } from "../src/modules/records/service.js";

const FIXED_TRANSCRIPT = "测试学生甲今天课堂上主动完成了任务";

let app: FastifyInstance | null = null;
let cookieHeader = "";

async function buildApp() {
  const instance = Fastify({ logger: false });
  await instance.register(cookie);
  await aiRoutes(instance);
  await recordRoutes(instance);
  await instance.ready();
  return instance;
}

function authCookie() {
  const value = createSessionValue({
    userId: "user_teacher",
    displayName: "测试老师",
    createdAt: Date.now(),
  });
  return `${SESSION_COOKIE_NAME}=${value}`;
}

beforeEach(async () => {
  resetDbForTesting(":memory:");
  cookieHeader = authCookie();
  app = await buildApp();
});

afterEach(async () => {
  if (app) {
    await app.close();
    app = null;
  }
  resetDbForTesting();
});

async function inject(
  method: "GET" | "POST",
  url: string,
  body?: unknown,
) {
  assert.ok(app);
  return app.inject({
    method,
    url,
    headers: {
      cookie: cookieHeader,
      "content-type": "application/json",
    },
    payload: body,
  });
}

function setupFixture(options?: {
  alias?: boolean;
  sameName?: boolean;
  noStudent?: boolean;
}) {
  const cls = createClass("测试班路由");
  let studentA = null as ReturnType<typeof createStudent> | null;
  let studentB = null as ReturnType<typeof createStudent> | null;
  if (!options?.noStudent) {
    if (options?.sameName) {
      studentA = createStudent({ classId: cls.id, name: "同名学生" });
      studentB = createStudent({ classId: cls.id, name: "同名学生" });
    } else {
      studentA = createStudent({
        classId: cls.id,
        name: "测试学生甲",
        aliases: options?.alias ? ["甲同学"] : [],
      });
      studentB = createStudent({ classId: cls.id, name: "测试学生乙" });
    }
  }
  const sessionId = `voice_${crypto.randomUUID().slice(0, 12)}`;
  ensureVoiceSession(sessionId);
  updateVoiceSession(sessionId, {
    status: "completed",
    finalTranscript: FIXED_TRANSCRIPT,
  });
  return { cls, studentA, studentB, sessionId };
}

describe("AI confirmation routes integration", () => {
  test("prepare 只生成草稿，确认后写入 raw/normalized/confirmed", async () => {
    const { cls, studentA, sessionId } = setupFixture();
    assert.ok(studentA);

    const prepare = await inject("POST", "/api/ai/prepare-confirmation", {
      classId: cls.id,
      voiceSessionId: sessionId,
    });
    assert.equal(prepare.statusCode, 200);
    const prepareBody = prepare.json() as {
      ok: true;
      data: {
        studentCandidates: Array<{ studentId: string }>;
        normalizedText: string;
        confidence: number;
        intent: string;
      };
    };
    assert.equal(prepareBody.ok, true);
    assert.equal(prepareBody.data.studentCandidates.length, 1);
    assert.equal(prepareBody.data.studentCandidates[0]?.studentId, studentA.id);
    assert.equal(listRecords().length, 0);

    const save = await inject("POST", "/api/records", {
      studentIds: [studentA.id],
      type: "正向表现",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "主动完成任务",
      summary: "课堂积极",
      source: "voice",
      rawTranscript: FIXED_TRANSCRIPT,
      normalizedText: prepareBody.data.normalizedText,
      aiStructuredJson: {
        intent: prepareBody.data.intent,
        confidence: prepareBody.data.confidence,
      },
      voiceSessionId: sessionId,
    });
    assert.equal(save.statusCode, 201);
    const saveBody = save.json() as {
      ok: true;
      data: {
        record: {
          id: string;
          rawTranscript: string;
          normalizedText: string;
          confirmedByTeacher: boolean;
          voiceSessionId: string | null;
        };
        created: boolean;
      };
    };
    assert.equal(saveBody.data.created, true);
    assert.equal(saveBody.data.record.rawTranscript, FIXED_TRANSCRIPT);
    assert.equal(
      saveBody.data.record.normalizedText,
      prepareBody.data.normalizedText,
    );
    assert.equal(saveBody.data.record.confirmedByTeacher, true);
    assert.equal(saveBody.data.record.voiceSessionId, sessionId);

    const timeline = listRecords({ studentId: studentA.id });
    assert.equal(timeline.length, 1);
    assert.equal(timeline[0]?.id, saveBody.data.record.id);
  });

  test("别名候选、多候选与无候选合同", async () => {
    const aliasCase = setupFixture({ alias: true });
    updateVoiceSession(aliasCase.sessionId, {
      status: "completed",
      finalTranscript: "甲同学今天课堂上主动完成了任务",
    });
    const aliasPrepare = await inject("POST", "/api/ai/prepare-confirmation", {
      classId: aliasCase.cls.id,
      voiceSessionId: aliasCase.sessionId,
      finalTranscript: "甲同学今天课堂上主动完成了任务",
    });
    assert.equal(aliasPrepare.statusCode, 200);
    const aliasBody = aliasPrepare.json() as {
      data: { studentCandidates: Array<{ studentId: string; reason: string }> };
    };
    assert.equal(aliasBody.data.studentCandidates.length, 1);
    assert.ok(aliasBody.data.studentCandidates[0]?.reason.includes("别名"));

    const multi = setupFixture({ sameName: true });
    updateVoiceSession(multi.sessionId, {
      status: "completed",
      finalTranscript: "同名学生今天课堂上主动完成了任务",
    });
    const multiPrepare = await inject("POST", "/api/ai/prepare-confirmation", {
      classId: multi.cls.id,
      voiceSessionId: multi.sessionId,
      finalTranscript: "同名学生今天课堂上主动完成了任务",
    });
    const multiBody = multiPrepare.json() as {
      data: { intent: string; needsClarification: boolean; studentCandidates: unknown[] };
    };
    assert.equal(multiBody.data.intent, "clarify");
    assert.equal(multiBody.data.needsClarification, true);
    assert.equal(multiBody.data.studentCandidates.length, 2);

    const empty = setupFixture({ noStudent: true });
    updateVoiceSession(empty.sessionId, {
      status: "completed",
      finalTranscript: "某位同学今天表现很好",
    });
    const emptyPrepare = await inject("POST", "/api/ai/prepare-confirmation", {
      classId: empty.cls.id,
      voiceSessionId: empty.sessionId,
      finalTranscript: "某位同学今天表现很好",
    });
    const emptyBody = emptyPrepare.json() as {
      data: { intent: string; needsClarification: boolean; studentCandidates: unknown[] };
    };
    assert.equal(emptyBody.data.intent, "clarify");
    assert.equal(emptyBody.data.studentCandidates.length, 0);
  });

  test("cancel/AI 失败路径不写 records；重复保存幂等", async () => {
    const { cls, studentA, sessionId } = setupFixture();
    assert.ok(studentA);

    const bad = await inject("POST", "/api/ai/prepare-confirmation", {
      classId: "cls_missing",
      voiceSessionId: sessionId,
    });
    assert.equal(bad.statusCode, 404);
    assert.equal(listRecords().length, 0);

    const first = await inject("POST", "/api/records", {
      studentIds: [studentA.id],
      type: "正向表现",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "首次确认",
      summary: "首次摘要",
      source: "voice",
      rawTranscript: FIXED_TRANSCRIPT,
      normalizedText: FIXED_TRANSCRIPT,
      aiStructuredJson: { intent: "create_record", confidence: 0.9 },
      voiceSessionId: sessionId,
    });
    assert.equal(first.statusCode, 201);
    const firstBody = first.json() as {
      data: { record: { id: string; title: string }; created: boolean };
    };

    const second = await inject("POST", "/api/records", {
      studentIds: [studentA.id],
      type: "纪律事件",
      occurredAt: "2026-07-14T10:00:00.000Z",
      title: "第二次应忽略",
      summary: "覆盖失败",
      source: "voice",
      rawTranscript: FIXED_TRANSCRIPT,
      normalizedText: "覆盖失败",
      voiceSessionId: sessionId,
    });
    assert.equal(second.statusCode, 200);
    const secondBody = second.json() as {
      data: { record: { id: string; title: string }; created: boolean };
    };
    assert.equal(secondBody.data.created, false);
    assert.equal(secondBody.data.record.id, firstBody.data.record.id);
    assert.equal(secondBody.data.record.title, "首次确认");
    assert.equal(listRecords().length, 1);
  });

  test("production records route 拒绝语音恶意元数据和 reminders 且零写入", async () => {
    const { studentA, sessionId } = setupFixture();
    assert.ok(studentA);
    const base = {
      studentIds: [studentA.id],
      type: "正向表现",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "应拒绝",
      summary: "不应写入",
      source: "voice",
      rawTranscript: FIXED_TRANSCRIPT,
      normalizedText: FIXED_TRANSCRIPT,
      voiceSessionId: sessionId,
    };

    const extraMetadata = await inject("POST", "/api/records", {
      ...base,
      aiStructuredJson: {
        intent: "create_record",
        confidence: 0.9,
        prompt: "恶意额外字段",
      },
    });
    assert.equal(extraMetadata.statusCode, 400);
    assert.equal(
      (extraMetadata.json() as { error: { code: string } }).error.code,
      "VALIDATION_ERROR",
    );

    const reminder = await inject("POST", "/api/records", {
      ...base,
      aiStructuredJson: { intent: "create_record", confidence: 0.9 },
      reminders: [
        { dueAt: "2026-07-14T10:00:00.000Z", content: "不应创建" },
      ],
    });
    assert.equal(reminder.statusCode, 400);
    assert.equal(listRecords().length, 0);
    const reminderCount = getDb()
      .prepare("SELECT COUNT(*) AS count FROM reminders")
      .get() as { count: number };
    assert.equal(reminderCount.count, 0);
  });

  test("会话不存在/未完成/转写不一致/学生不存在返回安全错误", async () => {
    const { cls, studentA } = setupFixture();
    assert.ok(studentA);

    const missing = await inject("POST", "/api/records", {
      studentIds: [studentA.id],
      type: "正向表现",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "t",
      summary: "s",
      source: "voice",
      rawTranscript: FIXED_TRANSCRIPT,
      voiceSessionId: "voice_missing",
    });
    assert.equal(missing.statusCode, 404);
    assert.equal(
      (missing.json() as { error: { code: string } }).error.code,
      "VOICE_SESSION_NOT_FOUND",
    );

    const incompleteId = `voice_${crypto.randomUUID().slice(0, 12)}`;
    ensureVoiceSession(incompleteId);
    const incomplete = await inject("POST", "/api/records", {
      studentIds: [studentA.id],
      type: "正向表现",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "t",
      summary: "s",
      source: "voice",
      rawTranscript: FIXED_TRANSCRIPT,
      voiceSessionId: incompleteId,
    });
    assert.equal(incomplete.statusCode, 400);
    assert.equal(
      (incomplete.json() as { error: { code: string } }).error.code,
      "VOICE_SESSION_NOT_COMPLETED",
    );

    const mismatchSession = `voice_${crypto.randomUUID().slice(0, 12)}`;
    ensureVoiceSession(mismatchSession);
    updateVoiceSession(mismatchSession, {
      status: "completed",
      finalTranscript: FIXED_TRANSCRIPT,
    });
    const mismatch = await inject("POST", "/api/records", {
      studentIds: [studentA.id],
      type: "正向表现",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "t",
      summary: "s",
      source: "voice",
      rawTranscript: "不一致转写",
      voiceSessionId: mismatchSession,
    });
    assert.equal(mismatch.statusCode, 400);
    assert.equal(
      (mismatch.json() as { error: { code: string } }).error.code,
      "VOICE_TRANSCRIPT_MISMATCH",
    );

    const badStudentSession = `voice_${crypto.randomUUID().slice(0, 12)}`;
    ensureVoiceSession(badStudentSession);
    updateVoiceSession(badStudentSession, {
      status: "completed",
      finalTranscript: FIXED_TRANSCRIPT,
    });
    const badStudent = await inject("POST", "/api/records", {
      studentIds: ["stu_missing"],
      type: "正向表现",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "t",
      summary: "s",
      source: "voice",
      rawTranscript: FIXED_TRANSCRIPT,
      voiceSessionId: badStudentSession,
    });
    assert.equal(badStudent.statusCode, 400);
    assert.equal(
      (badStudent.json() as { error: { code: string } }).error.code,
      "VALIDATION_ERROR",
    );
    assert.equal(listRecords().length, 0);

    // ensure class still present for scope checks
    assert.ok(getDb().prepare("SELECT id FROM classes WHERE id = ?").get(cls.id));
  });
});
