import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { Student } from "@bzr/shared";
import {
  homeCaptureAction,
  matchStudentsFromTranscript,
} from "../../web/src/lib/student-match.js";

function student(partial: Pick<Student, "id" | "name"> & Partial<Student>): Student {
  return {
    classId: "class-1",
    gender: null,
    studentNo: null,
    aliases: [],
    notes: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...partial,
  };
}

describe("homeCaptureAction", () => {
  test("记录走确认写入，查询不走确认", () => {
    assert.equal(homeCaptureAction("record"), "prepare_confirmation");
    assert.equal(homeCaptureAction("query"), "query");
  });
});

describe("matchStudentsFromTranscript", () => {
  const zhang = student({ id: "stu-1", name: "张三", aliases: ["小张"] });
  const li = student({ id: "stu-2", name: "李四" });

  test("唯一姓名匹配", () => {
    const matches = matchStudentsFromTranscript("张三今天情绪低落", [zhang, li]);
    assert.equal(matches.length, 1);
    assert.equal(matches[0]?.studentId, "stu-1");
    assert.equal(matches[0]?.reason, "姓名精确匹配");
  });

  test("别名匹配", () => {
    const matches = matchStudentsFromTranscript("小张近况怎么样", [zhang, li]);
    assert.equal(matches.length, 1);
    assert.equal(matches[0]?.studentId, "stu-1");
    assert.equal(matches[0]?.reason, "别名匹配：小张");
  });

  test("未匹配时不能自动查询", () => {
    const matches = matchStudentsFromTranscript("今天班级纪律不错", [zhang, li]);
    assert.equal(matches.length, 0);
  });

  test("多名匹配时不能自动查询", () => {
    const matches = matchStudentsFromTranscript("张三和李四最近怎么样", [zhang, li]);
    assert.equal(matches.length, 2);
  });
});
