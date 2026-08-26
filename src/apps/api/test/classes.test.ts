import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { resetDbForTesting } from "../src/db/index.js";
import { createClass, deleteClass, listClasses } from "../src/modules/classes/service.js";
import { createStudent } from "../src/modules/students/service.js";

beforeEach(() => {
  resetDbForTesting(":memory:");
});

describe("classes service", () => {
  test("空班级可以删除", () => {
    const item = createClass("待删除班级");
    assert.deepEqual(deleteClass(item.id), { success: true });
    assert.equal(listClasses().some((entry) => entry.id === item.id), false);
  });

  test("有学生的班级拒绝删除并保留数据", () => {
    const item = createClass("有学生班级");
    createStudent({ classId: item.id, name: "测试学生" });
    const result = deleteClass(item.id);
    assert.equal(result.success, false);
    assert.match(result.reason ?? "", /还有 1 名学生/);
    assert.equal(listClasses().some((entry) => entry.id === item.id), true);
  });

  test("不存在的班级返回失败", () => {
    assert.deepEqual(deleteClass("cls_missing"), { success: false });
  });
});
