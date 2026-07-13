import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetDbForTesting, getDb } from "../src/db/index.js";
import { SCHEMA_SQL } from "../src/db/schema.js";

beforeEach(() => {
  resetDbForTesting(":memory:");
});

describe("migration", () => {
  test("首次执行 schema 创建全部业务表", () => {
    const db = getDb();
    const rows = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    const names = rows.map((row) => row.name);

    assert.ok(names.includes("classes"));
    assert.ok(names.includes("students"));
    assert.ok(names.includes("records"));
    assert.ok(names.includes("record_students"));
    assert.ok(names.includes("reminders"));
  });

  test("重复执行 schema 不报错（CREATE TABLE IF NOT EXISTS）", () => {
    const db = getDb();
    // getDb 内部已执行一次 SCHEMA_SQL，这里再执行一次验证幂等
    assert.doesNotThrow(() => db.exec(SCHEMA_SQL));
    // 再次确认表仍在
    const rows = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    assert.ok(rows.length >= 7);
  });
});
