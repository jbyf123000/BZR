import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetDbForTesting, getDb } from "../src/db/index.js";
import { createClass } from "../src/modules/classes/service.js";
import { createStudent } from "../src/modules/students/service.js";
import {
  prepareConfirmation,
  AiServiceError,
} from "../src/modules/ai/service.js";
import {
  ensureVoiceSession,
  updateVoiceSession,
} from "../src/modules/voice/service.js";
import type { TextModelAdapter } from "../src/adapters/text-model/index.js";
import { MockTextModelAdapter } from "../src/adapters/text-model/index.js";
import { listRecords } from "../src/modules/records/service.js";
import {
  parseConfirmationDraft,
  parseModelConfirmationOutput,
  SchemaValidationError,
} from "@bzr/shared";

const FIXED_TRANSCRIPT = "测试学生甲今天课堂上主动完成了任务";

beforeEach(() => {
  resetDbForTesting(":memory:");
});

function setupClassWithStudents() {
  const cls = createClass("测试班一班");
  const studentA = createStudent({
    classId: cls.id,
    name: "测试学生甲",
    aliases: ["甲同学"],
  });
  const studentB = createStudent({
    classId: cls.id,
    name: "测试学生乙",
  });
  return { cls, studentA, studentB };
}

describe("AI confirmation service", () => {
  test("唯一姓名候选可预选 create_record，且不写 records", async () => {
    const { cls, studentA } = setupClassWithStudents();
    const draft = await prepareConfirmation({
      classId: cls.id,
      finalTranscript: FIXED_TRANSCRIPT,
    });

    assert.equal(draft.intent, "create_record");
    assert.equal(draft.needsClarification, false);
    assert.equal(draft.studentCandidates.length, 1);
    assert.equal(draft.studentCandidates[0]?.studentId, studentA.id);
    assert.equal(draft.reminderDrafts.length, 0);
    assert.ok(draft.recordDraft?.occurredAt);
    assert.ok(draft.recordDraft?.title);
    assert.notEqual(draft.recordDraft.title, "自动生成");
    assert.notEqual(draft.recordDraft.title, "语音记录");
    assert.equal(listRecords().length, 0);
  });

  test("别名精确匹配生成唯一候选", async () => {
    const { cls, studentA } = setupClassWithStudents();
    const draft = await prepareConfirmation({
      classId: cls.id,
      finalTranscript: "甲同学今天课堂上主动完成了任务",
    });
    assert.equal(draft.studentCandidates.length, 1);
    assert.equal(draft.studentCandidates[0]?.studentId, studentA.id);
    assert.ok(draft.studentCandidates[0]?.reason.includes("别名匹配"));
  });

  test("同名或多候选时强制 clarify", async () => {
    const cls = createClass("测试班二班");
    createStudent({ classId: cls.id, name: "同名学生" });
    createStudent({ classId: cls.id, name: "同名学生" });
    const draft = await prepareConfirmation({
      classId: cls.id,
      finalTranscript: "同名学生今天课堂上主动完成了任务",
    });
    assert.equal(draft.intent, "clarify");
    assert.equal(draft.needsClarification, true);
    assert.equal(draft.studentCandidates.length, 2);
  });

  test("无候选时强制 clarify", async () => {
    const { cls } = setupClassWithStudents();
    const draft = await prepareConfirmation({
      classId: cls.id,
      finalTranscript: "某位同学今天表现很好",
    });
    assert.equal(draft.intent, "clarify");
    assert.equal(draft.needsClarification, true);
    assert.equal(draft.studentCandidates.length, 0);
  });

  test("JSON 非法时允许一次修复重试", async () => {
    const { cls } = setupClassWithStudents();
    const draft = await prepareConfirmation(
      {
        classId: cls.id,
        finalTranscript: `__FORCE_REPAIRABLE_JSON__\n转写文本：${FIXED_TRANSCRIPT}`,
      },
      new MockTextModelAdapter(),
    );
    assert.equal(draft.normalizedText, FIXED_TRANSCRIPT);
    assert.ok(draft.recordDraft);
  });

  test("缺字段、非法类型和占位标题会被整理成可保存草稿", async () => {
    const { cls } = setupClassWithStudents();
    const adapter: TextModelAdapter = {
      async complete() {
        return [
          "这是整理结果：",
          "```json",
          JSON.stringify({
            intent: "create_record",
            confidence: "0.7",
            normalizedText: FIXED_TRANSCRIPT,
            recordDraft: {
              type: "未知类型",
              title: "自动生成",
              summary: FIXED_TRANSCRIPT,
            },
            needsClarification: "false",
          }),
          "```",
        ].join("\n");
      },
    };
    const draft = await prepareConfirmation(
      {
        classId: cls.id,
        finalTranscript: FIXED_TRANSCRIPT,
      },
      adapter,
    );
    assert.equal(draft.recordDraft?.type, "情绪观察");
    assert.notEqual(draft.recordDraft?.title, "自动生成");
    assert.ok(draft.recordDraft?.title);
    assert.ok(draft.recordDraft?.occurredAt);
    assert.ok(!Number.isNaN(Date.parse(draft.recordDraft.occurredAt)));
    assert.equal(listRecords().length, 0);
  });

  test("两次都无法解析 JSON 时回退本地草稿且不写 records", async () => {
    const { cls } = setupClassWithStudents();
    const adapter: TextModelAdapter = {
      async complete() {
        return "still-not-json";
      },
    };
    const draft = await prepareConfirmation(
      {
        classId: cls.id,
        finalTranscript: FIXED_TRANSCRIPT,
      },
      adapter,
    );
    assert.equal(draft.normalizedText, FIXED_TRANSCRIPT);
    assert.ok(draft.recordDraft);
    assert.ok(draft.recordDraft.occurredAt);
    assert.notEqual(draft.recordDraft.title, "语音记录");
    assert.equal(listRecords().length, 0);
  });

  test("adapter 抛错映射为 AI_PREPARE_FAILED", async () => {
    const { cls } = setupClassWithStudents();
    const failing: TextModelAdapter = {
      async complete() {
        throw new Error("network down");
      },
    };
    await assert.rejects(
      () =>
        prepareConfirmation(
          {
            classId: cls.id,
            finalTranscript: FIXED_TRANSCRIPT,
          },
          failing,
        ),
      (error: unknown) =>
        error instanceof AiServiceError && error.code === "AI_PREPARE_FAILED",
    );
  });

  test("voiceSessionId 路径使用服务端转写且可校验 mismatch", async () => {
    const { cls } = setupClassWithStudents();
    const sessionId = "voice_ai_001";
    ensureVoiceSession(sessionId);
    updateVoiceSession(sessionId, {
      status: "completed",
      finalTranscript: FIXED_TRANSCRIPT,
    });

    const draft = await prepareConfirmation({
      classId: cls.id,
      voiceSessionId: sessionId,
    });
    assert.equal(draft.normalizedText, FIXED_TRANSCRIPT);

    await assert.rejects(
      () =>
        prepareConfirmation({
          classId: cls.id,
          voiceSessionId: sessionId,
          finalTranscript: "不一致转写",
        }),
      (error: unknown) =>
        error instanceof AiServiceError &&
        error.code === "VOICE_TRANSCRIPT_MISMATCH",
    );
  });

  test("运行时解析拒绝未知字段", () => {
    assert.throws(
      () =>
        parseModelConfirmationOutput({
          intent: "create_record",
          confidence: 0.8,
          normalizedText: FIXED_TRANSCRIPT,
          recordDraft: {
            type: "正向表现",
            occurredAt: null,
            occurredAtText: null,
            title: "标题",
            summary: "摘要",
            details: null,
            teacherAction: null,
            followUp: null,
          },
          needsClarification: false,
          clarifyingQuestion: null,
          unexpected: true,
        }),
      (error: unknown) => error instanceof SchemaValidationError,
    );
  });

  test("运行时解析拒绝缺失字段、错误 nullability 和 reminder 草稿", () => {
    const modelOutput = {
      intent: "create_record",
      confidence: 0.8,
      normalizedText: FIXED_TRANSCRIPT,
      recordDraft: {
        type: "正向表现",
        occurredAt: null,
        occurredAtText: null,
        title: "标题",
        summary: "摘要",
        details: null,
        teacherAction: null,
        followUp: null,
      },
      needsClarification: false,
      clarifyingQuestion: null,
    };
    assert.throws(
      () => {
        const { needsClarification: _needsClarification, ...missing } = modelOutput;
        parseModelConfirmationOutput(missing);
      },
      (error: unknown) => error instanceof SchemaValidationError,
    );
    assert.throws(
      () => {
        const { clarifyingQuestion: _clarifyingQuestion, ...missing } = modelOutput;
        parseModelConfirmationOutput(missing);
      },
      (error: unknown) => error instanceof SchemaValidationError,
    );
    assert.throws(
      () =>
        parseModelConfirmationOutput({
          ...modelOutput,
          needsClarification: null,
          clarifyingQuestion: false,
        }),
      (error: unknown) => error instanceof SchemaValidationError,
    );

    const confirmationDraft = {
      intent: "clarify",
      confidence: 0.5,
      normalizedText: FIXED_TRANSCRIPT,
      studentCandidates: [],
      recordDraft: null,
      reminderDrafts: [],
      needsClarification: true,
      clarifyingQuestion: null,
    };
    assert.throws(
      () => {
        const { needsClarification: _needsClarification, ...missing } =
          confirmationDraft;
        parseConfirmationDraft(missing);
      },
      (error: unknown) => error instanceof SchemaValidationError,
    );
    assert.throws(
      () =>
        parseConfirmationDraft({
          ...confirmationDraft,
          clarifyingQuestion: undefined,
        }),
      (error: unknown) => error instanceof SchemaValidationError,
    );
    assert.throws(
      () =>
        parseConfirmationDraft({
          ...confirmationDraft,
          reminderDrafts: [{ dueAt: null, dueAtText: null, content: "不允许" }],
        }),
      (error: unknown) => error instanceof SchemaValidationError,
    );
    assert.throws(
      () =>
        parseConfirmationDraft({
          ...confirmationDraft,
          reminderDrafts: [null],
        }),
      (error: unknown) => error instanceof SchemaValidationError,
    );
  });

  test("prepareConfirmation 不写 records", async () => {
    const { cls } = setupClassWithStudents();
    await prepareConfirmation({
      classId: cls.id,
      finalTranscript: FIXED_TRANSCRIPT,
    });
    const count = getDb()
      .prepare("SELECT COUNT(*) AS c FROM records")
      .get() as { c: number };
    assert.equal(count.c, 0);
  });
});
