import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getDb, resetDbForTesting } from "../src/db/index.js";
import { createClass } from "../src/modules/classes/service.js";
import { createStudent } from "../src/modules/students/service.js";
import {
  listRecords,
  getRecordById,
  createRecord,
  updateRecord,
  deleteRecord,
  RecordServiceError,
} from "../src/modules/records/service.js";
import {
  ensureVoiceSession,
  updateVoiceSession,
} from "../src/modules/voice/service.js";

beforeEach(() => {
  resetDbForTesting(":memory:");
});

function setupStudent() {
  const cls = createClass("高一（3）班");
  const student = createStudent({ classId: cls.id, name: "张三" });
  return { cls, student };
}

describe("records service", () => {
  test("createRecord 后 listRecords 包含该记录且可按学生读取", () => {
    const { student } = setupStudent();
    const { record } = createRecord({
      studentIds: [student.id],
      type: "情绪观察",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "课堂观察",
      summary: "情绪稳定",
      source: "manual",
    });

    assert.equal(record.title, "课堂观察");
    assert.equal(record.confirmedByTeacher, true);

    const all = listRecords();
    assert.equal(all.length, 1);
    assert.equal(all[0].id, record.id);

    // 学生时间线可读取
    const byStudent = listRecords({ studentId: student.id });
    assert.equal(byStudent.length, 1);
    assert.equal(byStudent[0].id, record.id);
  });

  test("listRecords 按 occurredAt 倒序", () => {
    const { student } = setupStudent();
    const { record: early } = createRecord({
      studentIds: [student.id],
      type: "学习情况",
      occurredAt: "2026-07-10T10:00:00.000Z",
      title: "较早",
      summary: "s1",
      source: "manual",
    });
    const { record: late } = createRecord({
      studentIds: [student.id],
      type: "学习情况",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "较晚",
      summary: "s2",
      source: "manual",
    });

    const ordered = listRecords({ studentId: student.id });
    assert.equal(ordered[0].id, late.id);
    assert.equal(ordered[1].id, early.id);
  });

  test("listRecords 按 type 筛选", () => {
    const { student } = setupStudent();
    createRecord({
      studentIds: [student.id],
      type: "情绪观察",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "t1",
      summary: "s1",
      source: "manual",
    });
    createRecord({
      studentIds: [student.id],
      type: "课堂状态",
      occurredAt: "2026-07-13T11:00:00.000Z",
      title: "t2",
      summary: "s2",
      source: "manual",
    });

    const filtered = listRecords({ studentId: student.id, type: "情绪观察" });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].type, "情绪观察");
  });

  test("listRecords 按 from/to 日期筛选", () => {
    const { student } = setupStudent();
    createRecord({
      studentIds: [student.id],
      type: "情绪观察",
      occurredAt: "2026-07-09T10:00:00.000Z",
      title: "t1",
      summary: "s1",
      source: "manual",
    });
    createRecord({
      studentIds: [student.id],
      type: "情绪观察",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "t2",
      summary: "s2",
      source: "manual",
    });

    const ranged = listRecords({
      studentId: student.id,
      from: "2026-07-12T00:00:00.000Z",
      to: "2026-07-14T00:00:00.000Z",
    });
    assert.equal(ranged.length, 1);
    assert.equal(ranged[0].title, "t2");
  });

  test("getRecordById 存在与不存在", () => {
    const { student } = setupStudent();
    const { record } = createRecord({
      studentIds: [student.id],
      type: "情绪观察",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "t",
      summary: "s",
      source: "manual",
    });

    assert.equal(getRecordById(record.id)?.id, record.id);
    assert.equal(getRecordById("rec_nope"), null);
  });

  test("updateRecord 更新文本字段", () => {
    const { student } = setupStudent();
    const { record } = createRecord({
      studentIds: [student.id],
      type: "情绪观察",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "原标题",
      summary: "原摘要",
      source: "manual",
    });

    const updated = updateRecord(record.id, {
      title: "新标题",
      summary: "新摘要",
      details: "补充详情",
      teacherAction: "已谈话",
      followUp: "持续关注",
    });

    assert.equal(updated?.title, "新标题");
    assert.equal(updated?.summary, "新摘要");
    assert.equal(updated?.details, "补充详情");
    assert.equal(updated?.teacherAction, "已谈话");
    assert.equal(updated?.followUp, "持续关注");
  });

  test("updateRecord 不存在时返回 null", () => {
    assert.equal(updateRecord("rec_nope", { title: "x" }), null);
  });

  test("deleteRecord 后 listRecords 不再包含", () => {
    const { student } = setupStudent();
    const { record } = createRecord({
      studentIds: [student.id],
      type: "情绪观察",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "t",
      summary: "s",
      source: "manual",
    });

    assert.equal(deleteRecord(record.id), true);
    assert.equal(listRecords({ studentId: student.id }).length, 0);
    assert.equal(getRecordById(record.id), null);
  });

  test("deleteRecord 不存在时返回 false", () => {
    assert.equal(deleteRecord("rec_nope"), false);
  });

  test("多学生关联记录：按任一学生筛选均可命中", () => {
    const { cls } = setupStudent();
    const a = createStudent({ classId: cls.id, name: "甲" });
    const b = createStudent({ classId: cls.id, name: "乙" });
    createRecord({
      studentIds: [a.id, b.id],
      type: "同伴关系",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "课间互动",
      summary: "两人合作",
      source: "manual",
    });

    assert.equal(listRecords({ studentId: a.id }).length, 1);
    assert.equal(listRecords({ studentId: b.id }).length, 1);
    assert.equal(listRecords().length, 1);
  });

  test("旧 records 表通过生产初始化路径兼容迁移且可重入", () => {
    const originalDatabaseUrl = process.env.DATABASE_URL;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "bzr-records-"));
    const dbPath = path.join(tempDir, "legacy.db");
    let legacyDb: DatabaseSync | null = null;

    try {
      legacyDb = new DatabaseSync(dbPath);
      legacyDb.exec(`
        CREATE TABLE records (
          id TEXT PRIMARY KEY,
          type TEXT NOT NULL,
          occurred_at TEXT NOT NULL,
          title TEXT NOT NULL,
          summary TEXT NOT NULL,
          details TEXT,
          involved_people_json TEXT NOT NULL DEFAULT '[]',
          teacher_action TEXT,
          follow_up TEXT,
          source TEXT NOT NULL,
          raw_transcript TEXT,
          normalized_text TEXT,
          ai_structured_json TEXT,
          confirmed_by_teacher INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
      legacyDb
        .prepare(
          `INSERT INTO records (
            id, type, occurred_at, title, summary, source, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          "rec_legacy",
          "课堂状态",
          "2026-07-13T10:00:00.000Z",
          "旧记录",
          "旧摘要",
          "manual",
          "2026-07-13T10:00:00.000Z",
          "2026-07-13T10:00:00.000Z",
        );
      legacyDb.close();
      legacyDb = null;

      resetDbForTesting(`file:${dbPath}`);
      const migrated = getDb();
      const columns = migrated
        .prepare("PRAGMA table_info(records)")
        .all() as Array<{ name: string }>;
      assert.ok(columns.some((column) => column.name === "voice_session_id"));
      const legacyRecord = migrated
        .prepare(
          "SELECT id, title, summary, voice_session_id FROM records WHERE id = ?",
        )
        .get("rec_legacy") as
        | {
            id: string;
            title: string;
            summary: string;
            voice_session_id: string | null;
          }
        | undefined;
      assert.ok(legacyRecord);
      assert.equal(legacyRecord.id, "rec_legacy");
      assert.equal(legacyRecord.title, "旧记录");
      assert.equal(legacyRecord.summary, "旧摘要");
      assert.equal(legacyRecord.voice_session_id, null);
      const index = migrated
        .prepare(
          "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?",
        )
        .get("idx_records_voice_session_id") as { sql: string } | undefined;
      assert.match(index?.sql ?? "", /WHERE voice_session_id IS NOT NULL/);

      resetDbForTesting(`file:${dbPath}`);
      assert.doesNotThrow(() => getDb());
      assert.equal(
        getDb()
          .prepare("SELECT voice_session_id FROM records WHERE id = ?")
          .get("rec_legacy")
          ?.voice_session_id,
        null,
      );
    } finally {
      legacyDb?.close();
      resetDbForTesting();
      if (originalDatabaseUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = originalDatabaseUrl;
      }
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("同一 voiceSessionId 重复保存返回同一记录且不覆盖", () => {
    const { student } = setupStudent();
    const sessionId = "voice_confirm_001";
    const transcript = "测试学生甲今天课堂上主动完成了任务";
    ensureVoiceSession(sessionId);
    updateVoiceSession(sessionId, {
      status: "completed",
      finalTranscript: transcript,
    });

    const first = createRecord({
      studentIds: [student.id],
      type: "正向表现",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "主动完成任务",
      summary: "课堂积极",
      source: "voice",
      rawTranscript: transcript,
      normalizedText: transcript,
      aiStructuredJson: { intent: "create_record", confidence: 0.9 },
      voiceSessionId: sessionId,
    });
    assert.equal(first.created, true);
    assert.equal(first.record.voiceSessionId, sessionId);
    assert.equal(first.record.rawTranscript, transcript);

    const second = createRecord({
      studentIds: [student.id],
      type: "纪律事件",
      occurredAt: "2026-07-14T10:00:00.000Z",
      title: "应被忽略",
      summary: "不应覆盖",
      source: "voice",
      rawTranscript: transcript,
      normalizedText: "覆盖失败",
      voiceSessionId: sessionId,
    });
    assert.equal(second.created, false);
    assert.equal(second.record.id, first.record.id);
    assert.equal(second.record.title, "主动完成任务");
    assert.equal(listRecords().length, 1);
  });

  test("语音记录在 service 层拒绝未校验元数据和 reminders 且零写入", () => {
    const { student } = setupStudent();
    const transcript = "测试学生甲今天课堂上主动完成了任务";

    for (const [sessionId, aiStructuredJson, reminders] of [
      [
        "voice_metadata_extra",
        { intent: "create_record", confidence: 0.9, prompt: "恶意字段" },
        undefined,
      ],
      [
        "voice_metadata_intent",
        { intent: "unknown", confidence: 0.9 },
        undefined,
      ],
      [
        "voice_metadata_confidence",
        { intent: "clarify", confidence: Number.POSITIVE_INFINITY },
        undefined,
      ],
      [
        "voice_reminder_forbidden",
        { intent: "create_record", confidence: 0.9 },
        [{ dueAt: "2026-07-14T10:00:00.000Z", content: "不应创建" }],
      ],
    ] as const) {
      ensureVoiceSession(sessionId);
      updateVoiceSession(sessionId, {
        status: "completed",
        finalTranscript: transcript,
      });
      assert.throws(
        () =>
          createRecord({
            studentIds: [student.id],
            type: "正向表现",
            occurredAt: "2026-07-13T10:00:00.000Z",
            title: "应拒绝",
            summary: "不应写入",
            source: "voice",
            rawTranscript: transcript,
            normalizedText: transcript,
            aiStructuredJson,
            reminders,
            voiceSessionId: sessionId,
          }),
        (error: unknown) =>
          error instanceof RecordServiceError && error.code === "VALIDATION_ERROR",
      );
    }

    assert.equal(listRecords().length, 0);
    assert.equal(
      (getDb().prepare("SELECT COUNT(*) AS count FROM reminders").get() as {
        count: number;
      }).count,
      0,
    );

    const manual = createRecord({
      studentIds: [student.id],
      type: "跟进提醒",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "手动提醒",
      summary: "保留既有行为",
      source: "manual",
      reminders: [{ dueAt: "2026-07-14T10:00:00.000Z", content: "手动创建" }],
    });
    assert.equal(manual.createdReminderIds.length, 1);
  });

  test("voice transcript 不匹配时拒绝写入", () => {
    const { student } = setupStudent();
    const sessionId = "voice_confirm_002";
    ensureVoiceSession(sessionId);
    updateVoiceSession(sessionId, {
      status: "completed",
      finalTranscript: "测试学生甲今天课堂上主动完成了任务",
    });

    assert.throws(
      () =>
        createRecord({
          studentIds: [student.id],
          type: "正向表现",
          occurredAt: "2026-07-13T10:00:00.000Z",
          title: "主动完成任务",
          summary: "课堂积极",
          source: "voice",
          rawTranscript: "不一致的转写",
          voiceSessionId: sessionId,
        }),
      (error: unknown) =>
        error instanceof RecordServiceError &&
        error.code === "VOICE_TRANSCRIPT_MISMATCH",
    );
    assert.equal(listRecords().length, 0);
  });

  test("不存在的学生不能写入语音记录", () => {
    const sessionId = "voice_confirm_003";
    const transcript = "测试学生甲今天课堂上主动完成了任务";
    ensureVoiceSession(sessionId);
    updateVoiceSession(sessionId, {
      status: "completed",
      finalTranscript: transcript,
    });

    assert.throws(
      () =>
        createRecord({
          studentIds: ["stu_missing"],
          type: "正向表现",
          occurredAt: "2026-07-13T10:00:00.000Z",
          title: "主动完成任务",
          summary: "课堂积极",
          source: "voice",
          rawTranscript: transcript,
          voiceSessionId: sessionId,
          aiStructuredJson: { intent: "create_record", confidence: 0.9 },
        }),
      (error: unknown) =>
        error instanceof RecordServiceError && error.code === "VALIDATION_ERROR",
    );
    assert.equal(listRecords().length, 0);
  });
});
