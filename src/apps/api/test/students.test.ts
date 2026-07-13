import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetDbForTesting } from "../src/db/index.js";
import { createClass } from "../src/modules/classes/service.js";
import {
  createStudent,
  listStudents,
  getStudentById,
  updateStudent,
  deleteStudent,
} from "../src/modules/students/service.js";
import { createRecord } from "../src/modules/records/service.js";

beforeEach(() => {
  resetDbForTesting(":memory:");
});

function setupClass() {
  return createClass("高一（3）班", "高一", "2026-2027");
}

describe("students service", () => {
  test("createStudent 后 listStudents 能查到且 getStudentById 返回同一对象", () => {
    const cls = setupClass();
    const created = createStudent({
      classId: cls.id,
      name: "张三",
      gender: "男",
      studentNo: "202601",
      aliases: ["三三"],
      notes: "体育委员",
    });

    assert.equal(created.name, "张三");
    assert.deepEqual(created.aliases, ["三三"]);

    const all = listStudents(cls.id);
    assert.equal(all.length, 1);
    assert.equal(all[0].id, created.id);

    const found = getStudentById(created.id);
    assert.equal(found?.name, "张三");
  });

  test("getStudentById 不存在时返回 null", () => {
    assert.equal(getStudentById("stu_nope"), null);
  });

  test("updateStudent 更新字段后保持 id 不变", () => {
    const cls = setupClass();
    const created = createStudent({ classId: cls.id, name: "李四" });
    const updated = updateStudent(created.id, {
      name: "李四丰",
      gender: "男",
      studentNo: "202602",
      aliases: ["四丰"],
      notes: "更新备注",
    });

    assert.equal(updated?.id, created.id);
    assert.equal(updated?.name, "李四丰");
    assert.equal(updated?.studentNo, "202602");
    assert.deepEqual(updated?.aliases, ["四丰"]);
    assert.equal(updated?.notes, "更新备注");
  });

  test("updateStudent 不存在时返回 null", () => {
    assert.equal(updateStudent("stu_nope", { name: "x" }), null);
  });

  test("deleteStudent 无关联记录时成功", () => {
    const cls = setupClass();
    const created = createStudent({ classId: cls.id, name: "王五" });
    const result = deleteStudent(created.id);
    assert.equal(result.success, true);
    assert.equal(getStudentById(created.id), null);
  });

  test("deleteStudent 有关联记录时拒绝并返回原因", () => {
    const cls = setupClass();
    const student = createStudent({ classId: cls.id, name: "赵六" });
    createRecord({
      studentIds: [student.id],
      type: "情绪观察",
      occurredAt: "2026-07-13T10:00:00.000Z",
      title: "课堂观察",
      summary: "情绪稳定",
      source: "manual",
    });

    const result = deleteStudent(student.id);
    assert.equal(result.success, false);
    assert.ok(result.reason?.includes("关联记录"));
    // 学生仍存在
    assert.notEqual(getStudentById(student.id), null);
  });

  test("listStudents 按 classId 过滤，不同班级互不影响", () => {
    const clsA = createClass("A班");
    const clsB = createClass("B班");
    createStudent({ classId: clsA.id, name: "甲" });
    createStudent({ classId: clsA.id, name: "乙" });
    createStudent({ classId: clsB.id, name: "丙" });

    assert.equal(listStudents(clsA.id).length, 2);
    assert.equal(listStudents(clsB.id).length, 1);
    assert.equal(listStudents().length, 3);
  });
});
