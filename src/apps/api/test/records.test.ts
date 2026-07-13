import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetDbForTesting } from "../src/db/index.js";
import { createClass } from "../src/modules/classes/service.js";
import { createStudent } from "../src/modules/students/service.js";
import {
  listRecords,
  getRecordById,
  createRecord,
  updateRecord,
  deleteRecord,
} from "../src/modules/records/service.js";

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
});
