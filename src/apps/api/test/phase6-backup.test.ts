import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { resetDbForTesting } from "../src/db/index.js";
import { createClass } from "../src/modules/classes/service.js";
import { createStudent } from "../src/modules/students/service.js";
import { createRecord } from "../src/modules/records/service.js";
import { createReminder } from "../src/modules/reminders/service.js";
import { createVoiceSession } from "../src/modules/voice/service.js";
import { BackupError, createBackup, getBackupStatus, restoreBackup } from "../src/modules/backup/service.js";
import { backupRoutes } from "../src/modules/backup/routes.js";
import { createSessionValue, SESSION_COOKIE_NAME } from "../src/modules/auth/service.js";

let tmp = "";
let app: FastifyInstance | null = null;
let cookieHeader = "";
const originalEnv = {
  DATABASE_URL: process.env.DATABASE_URL,
  AUDIO_STORAGE_DIR: process.env.AUDIO_STORAGE_DIR,
  BACKUP_DIR: process.env.BACKUP_DIR,
};

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bzr-backup-"));
  const dbFile = path.join(tmp, "live.db");
  const audioDir = path.join(tmp, "audio");
  const backupDir = path.join(tmp, "backups");
  fs.mkdirSync(audioDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });
  process.env.DATABASE_URL = dbFile;
  process.env.AUDIO_STORAGE_DIR = audioDir;
  process.env.BACKUP_DIR = backupDir;
  resetDbForTesting(dbFile);
  cookieHeader = `${SESSION_COOKIE_NAME}=${createSessionValue({ userId: "teacher", displayName: "测试老师", createdAt: Date.now() })}`;
  app = Fastify({ logger: false });
  await app.register(cookie);
  await backupRoutes(app);
  await app.ready();
});

afterEach(async () => {
  if (app) await app.close();
  app = null;
  resetDbForTesting();
  if (originalEnv.DATABASE_URL === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalEnv.DATABASE_URL;
  if (originalEnv.AUDIO_STORAGE_DIR === undefined) delete process.env.AUDIO_STORAGE_DIR;
  else process.env.AUDIO_STORAGE_DIR = originalEnv.AUDIO_STORAGE_DIR;
  if (originalEnv.BACKUP_DIR === undefined) delete process.env.BACKUP_DIR;
  else process.env.BACKUP_DIR = originalEnv.BACKUP_DIR;
  fs.rmSync(tmp, { recursive: true, force: true });
});

function fixture() {
  const cls = createClass("Phase 6 备份班");
  const student = createStudent({ classId: cls.id, name: "备份学生" });
  const record = createRecord({
    studentIds: [student.id],
    type: "学习情况",
    occurredAt: "2026-08-01T10:00:00.000Z",
    title: "课堂观察",
    summary: "完成练习",
    source: "manual",
  }).record;
  createReminder({
    studentId: student.id,
    recordId: record.id,
    dueAt: new Date(Date.now() + 3_600_000).toISOString(),
    content: "跟进练习",
  });
  createVoiceSession();
  const audioRoot = process.env.AUDIO_STORAGE_DIR ?? "";
  fs.mkdirSync(path.join(audioRoot, "pending"), { recursive: true });
  fs.writeFileSync(path.join(audioRoot, "pending", "clip.pcm"), Buffer.from("pcm-fixture"));
  return { student, record };
}

describe("Phase 6 backup", () => {
  test("Phase 6 dry-run 不写备份目录", () => {
    fixture();
    const before = fs.readdirSync(process.env.BACKUP_DIR ?? "");
    const result = createBackup({ dryRun: true });
    assert.equal(result.dryRun, true);
    assert.equal(result.directory, null);
    assert.deepEqual(fs.readdirSync(process.env.BACKUP_DIR ?? ""), before);
  });

  test("Phase 6 一致性备份含 sqlite 清单校验和且可隔离恢复", () => {
    fixture();
    const created = createBackup();
    assert.equal(created.dryRun, false);
    assert.ok(created.directory);
    assert.ok(created.sqliteBytes > 0);
    assert.equal(created.audioFiles, 1);
    const manifestPath = path.join(created.directory ?? "", "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      schemaVersion: number;
      sqlite: { bytes: number };
      counts: Record<string, number>;
    };
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.counts.students, 1);
    assert.equal(manifest.counts.records, 1);
    assert.ok(manifest.sqlite.bytes > 0);
    const isolated = path.join(tmp, "restore-isolated");
    const restored = restoreBackup({ sourceDir: created.directory ?? "", targetDir: isolated });
    assert.equal(restored.integrityCheck, "ok");
    assert.equal(restored.counts.students, 1);
    assert.equal(restored.counts.records, 1);
    assert.ok(fs.existsSync(path.join(isolated, "app.db")));
    assert.ok(fs.existsSync(path.join(isolated, "audio", "pending", "clip.pcm")));
  });

  test("Phase 6 恢复拒绝写入在线数据库目录", () => {
    fixture();
    const created = createBackup();
    assert.throws(
      () => restoreBackup({ sourceDir: created.directory ?? "", targetDir: tmp }),
      (error: unknown) => error instanceof BackupError && error.code === "RESTORE_REFUSED_LIVE",
    );
  });

  test("Phase 6 production backup routes 鉴权、创建和状态", async () => {
    fixture();
    assert.equal((await app!.inject({ method: "GET", url: "/api/backup/status" })).statusCode, 401);
    assert.equal((await app!.inject({ method: "POST", url: "/api/backup" })).statusCode, 401);
    const headers = { cookie: cookieHeader };
    const empty = await app!.inject({ method: "GET", url: "/api/backup/status", headers });
    assert.equal(empty.statusCode, 200);
    assert.equal(empty.json().data.backupCount, 0);
    assert.equal(empty.json().data.stale, true);
    const created = await app!.inject({ method: "POST", url: "/api/backup", headers });
    assert.equal(created.statusCode, 201);
    assert.equal(created.json().data.dryRun, false);
    assert.ok(!("directory" in created.json().data));
    const status = await app!.inject({ method: "GET", url: "/api/backup/status", headers });
    assert.equal(status.statusCode, 200);
    assert.equal(status.json().data.backupCount, 1);
    assert.equal(status.json().data.lastBackupId, created.json().data.backupId);
    const unknown = await app!.inject({ method: "POST", url: "/api/backup", headers, payload: { extra: true } });
    assert.equal(unknown.statusCode, 400);
  });

  test("Phase 6 restore dry-run 不创建目标目录", () => {
    fixture();
    const created = createBackup();
    const isolated = path.join(tmp, "dry-restore");
    const restored = restoreBackup({ sourceDir: created.directory ?? "", targetDir: isolated, dryRun: true });
    assert.equal(restored.dryRun, true);
    assert.equal(fs.existsSync(isolated), false);
  });

  test("Phase 6 restore 拒绝非空目标且不覆盖已有文件", () => {
    fixture();
    const created = createBackup();
    const isolated = path.join(tmp, "occupied");
    fs.mkdirSync(isolated);
    fs.writeFileSync(path.join(isolated, "keep.txt"), "keep");
    assert.throws(
      () => restoreBackup({ sourceDir: created.directory ?? "", targetDir: isolated }),
      (error: unknown) => error instanceof BackupError && error.code === "RESTORE_TARGET_NOT_EMPTY",
    );
    assert.equal(fs.readFileSync(path.join(isolated, "keep.txt"), "utf8"), "keep");
    assert.equal(fs.existsSync(path.join(isolated, "app.db")), false);
  });

  test("Phase 6 restore 缺清单、坏 JSON、缺库、校验失败、缺音频均稳定拒绝且不写目标", () => {
    fixture();
    const cases: Array<{ mutate: (dir: string) => void; code: string }> = [
      { mutate: (dir) => { fs.rmSync(path.join(dir, "manifest.json")); }, code: "BACKUP_MANIFEST_MISSING" },
      { mutate: (dir) => { fs.writeFileSync(path.join(dir, "manifest.json"), "{not-json"); }, code: "BACKUP_MANIFEST_INVALID" },
      { mutate: (dir) => { fs.rmSync(path.join(dir, "app.db")); }, code: "BACKUP_SQLITE_MISSING" },
      { mutate: (dir) => { fs.appendFileSync(path.join(dir, "app.db"), "tamper"); }, code: "BACKUP_CHECKSUM" },
      { mutate: (dir) => { fs.rmSync(path.join(dir, "audio", "pending", "clip.pcm")); }, code: "BACKUP_AUDIO_MISSING" },
      { mutate: (dir) => { fs.writeFileSync(path.join(dir, "audio", "pending", "clip.pcm"), "changed"); }, code: "BACKUP_CHECKSUM" },
    ];
    for (const item of cases) {
      const created = createBackup();
      const dir = created.directory ?? "";
      item.mutate(dir);
      const isolated = path.join(tmp, `reject-${item.code}-${Math.random().toString(16).slice(2)}`);
      assert.throws(
        () => restoreBackup({ sourceDir: dir, targetDir: isolated }),
        (error: unknown) => error instanceof BackupError && error.code === item.code,
      );
      assert.equal(fs.existsSync(isolated), false);
    }
  });
});
