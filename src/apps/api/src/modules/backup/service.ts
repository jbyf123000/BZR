import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { BackupCreateResult, BackupStatus } from "@bzr/shared";
import config from "../../config/index.js";
import { getDatabaseFilePath, getDb } from "../../db/index.js";
import { recordDiagnostic } from "../../shared/diagnostics.js";

const BACKUP_SCHEMA_VERSION = 1;
const BACKUP_ID_RE = /^backup-\d{8}T\d{9}Z-[0-9a-f]{4}$/;

export class BackupError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "BackupError";
  }
}

interface AudioEntry {
  relativePath: string;
  sha256: string;
  bytes: number;
}

interface BackupManifest {
  schemaVersion: number;
  backupId: string;
  generatedAt: string;
  appVersion: string;
  sqlite: { fileName: string; sha256: string; bytes: number };
  audio: AudioEntry[];
  counts: Record<string, number>;
}

export interface BackupRunResult extends BackupCreateResult {
  directory: string | null;
}

export interface RestoreResult {
  dryRun: boolean;
  sourceId: string;
  targetDir: string | null;
  integrityCheck: string;
  counts: Record<string, number>;
}

function sha256File(filePath: string): { sha256: string; bytes: number } {
  const buffer = fs.readFileSync(filePath);
  return {
    sha256: createHash("sha256").update(buffer).digest("hex"),
    bytes: buffer.byteLength,
  };
}

function sqliteLiteral(filePath: string): string {
  return filePath.replaceAll("\\", "/").replaceAll("'", "''");
}

function newBackupId(at = new Date()): string {
  const stamp = at.toISOString().replaceAll("-", "").replaceAll(":", "").replace(".", "");
  const suffix = Math.random().toString(16).slice(2, 6).padEnd(4, "0");
  return `backup-${stamp}-${suffix}`;
}

function countTables(db: DatabaseSync): Record<string, number> {
  const tables = ["classes", "students", "records", "record_students", "reminders", "voice_sessions"] as const;
  const counts: Record<string, number> = {};
  for (const table of tables) {
    const row = db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number };
    counts[table] = row.count;
  }
  return counts;
}

function listAudioFiles(root: string): string[] {
  if (!fs.existsSync(root)) return [];
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (entry.name.endsWith(".tmp")) continue;
      found.push(full);
    }
  };
  walk(root);
  return found.sort();
}

function audioEntries(root: string): AudioEntry[] {
  return listAudioFiles(root).map((full) => {
    const hash = sha256File(full);
    return {
      relativePath: path.relative(root, full).split(path.sep).join("/"),
      sha256: hash.sha256,
      bytes: hash.bytes,
    };
  });
}

function writeSqliteSnapshot(destFile: string): void {
  const livePath = getDatabaseFilePath();
  const db = getDb();
  if (livePath === ":memory:") {
    db.exec(`VACUUM INTO '${sqliteLiteral(destFile)}'`);
    return;
  }
  db.exec(`VACUUM INTO '${sqliteLiteral(destFile)}'`);
}

function assertIntegrity(dbPath: string): string {
  const db = new DatabaseSync(dbPath);
  try {
    const row = db.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
    if (row.integrity_check !== "ok") {
      throw new BackupError("BACKUP_INTEGRITY_FAILED", "备份数据库完整性检查失败。");
    }
    return row.integrity_check;
  } finally {
    db.close();
  }
}

function readManifest(dir: string): BackupManifest {
  const manifestPath = path.join(dir, "manifest.json");
  if (!fs.existsSync(manifestPath)) throw new BackupError("BACKUP_MANIFEST_MISSING", "备份缺少 manifest.json。");
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch {
    throw new BackupError("BACKUP_MANIFEST_INVALID", "备份清单无效。");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new BackupError("BACKUP_MANIFEST_INVALID", "备份清单无效。");
  }
  if (
    !("backupId" in parsed) || typeof parsed.backupId !== "string" ||
    !("generatedAt" in parsed) || typeof parsed.generatedAt !== "string" ||
    !("sqlite" in parsed) || typeof parsed.sqlite !== "object" || parsed.sqlite === null
  ) {
    throw new BackupError("BACKUP_MANIFEST_INVALID", "备份清单无效。");
  }
  return parsed as BackupManifest;
}

export function createBackup(input: { targetDir?: string; dryRun?: boolean } = {}): BackupRunResult {
  const started = Date.now();
  const generatedAt = new Date().toISOString();
  const backupId = newBackupId();
  const parent = input.targetDir ? path.resolve(input.targetDir) : config.BACKUP_DIR;
  try {
    const counts = countTables(getDb());
    const audio = audioEntries(config.AUDIO_STORAGE_DIR);
    if (input.dryRun) {
      recordDiagnostic({
        at: generatedAt,
        code: "BACKUP_DRY_RUN",
        level: "info",
        stage: "backup.create",
        outcome: "ok",
        durationMs: Date.now() - started,
        message: "backup dry-run completed",
      });
      return {
        backupId,
        generatedAt,
        schemaVersion: BACKUP_SCHEMA_VERSION,
        appVersion: config.APP_VERSION,
        sqliteBytes: 0,
        audioFiles: audio.length,
        dryRun: true,
        directory: null,
      };
    }
    fs.mkdirSync(parent, { recursive: true });
    const finalDir = path.join(parent, backupId);
    const partialDir = `${finalDir}.partial`;
    if (fs.existsSync(finalDir) || fs.existsSync(partialDir)) {
      throw new BackupError("BACKUP_EXISTS", "备份目录已存在。");
    }
    fs.mkdirSync(partialDir, { recursive: true });
    const sqliteFile = path.join(partialDir, "app.db");
    const audioDir = path.join(partialDir, "audio");
    try {
      writeSqliteSnapshot(sqliteFile);
      if (!fs.existsSync(sqliteFile) || fs.statSync(sqliteFile).size === 0) {
        throw new BackupError("BACKUP_EMPTY", "备份数据库为空，已拒绝。");
      }
      assertIntegrity(sqliteFile);
      const sqliteHash = sha256File(sqliteFile);
      fs.mkdirSync(audioDir, { recursive: true });
      for (const entry of audio) {
        const from = path.join(config.AUDIO_STORAGE_DIR, ...entry.relativePath.split("/"));
        const to = path.join(audioDir, ...entry.relativePath.split("/"));
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
        const copied = sha256File(to);
        if (copied.sha256 !== entry.sha256) throw new BackupError("BACKUP_CHECKSUM", "音频复制后校验和不匹配。");
      }
      const manifest: BackupManifest = {
        schemaVersion: BACKUP_SCHEMA_VERSION,
        backupId,
        generatedAt,
        appVersion: config.APP_VERSION,
        sqlite: { fileName: "app.db", sha256: sqliteHash.sha256, bytes: sqliteHash.bytes },
        audio,
        counts,
      };
      fs.writeFileSync(path.join(partialDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
      fs.renameSync(partialDir, finalDir);
      recordDiagnostic({
        at: generatedAt,
        code: "BACKUP_OK",
        level: "info",
        stage: "backup.create",
        outcome: "ok",
        durationMs: Date.now() - started,
        message: "backup completed",
      });
      return {
        backupId,
        generatedAt,
        schemaVersion: BACKUP_SCHEMA_VERSION,
        appVersion: config.APP_VERSION,
        sqliteBytes: sqliteHash.bytes,
        audioFiles: audio.length,
        dryRun: false,
        directory: finalDir,
      };
    } catch (error) {
      fs.rmSync(partialDir, { recursive: true, force: true });
      throw error instanceof BackupError ? error : new BackupError("BACKUP_FAILED", error instanceof Error ? error.message : "备份失败。");
    }
  } catch (error) {
    const code = error instanceof BackupError ? error.code : "BACKUP_FAILED";
    recordDiagnostic({
      at: new Date().toISOString(),
      code,
      level: "error",
      stage: "backup.create",
      outcome: "fail",
      durationMs: Date.now() - started,
      message: "backup failed",
    });
    throw error instanceof BackupError ? error : new BackupError("BACKUP_FAILED", error instanceof Error ? error.message : "备份失败。");
  }
}

export function listBackups(root = config.BACKUP_DIR): Array<{ backupId: string; generatedAt: string; directory: string }> {
  if (!fs.existsSync(root)) return [];
  const items: Array<{ backupId: string; generatedAt: string; directory: string }> = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !BACKUP_ID_RE.test(entry.name)) continue;
    const directory = path.join(root, entry.name);
    try {
      const manifest = readManifest(directory);
      items.push({ backupId: manifest.backupId, generatedAt: manifest.generatedAt, directory });
    } catch {
      continue;
    }
  }
  items.sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
  return items;
}

export function getBackupStatus(): BackupStatus {
  const items = listBackups();
  const latest = items[0];
  const maxAgeMs = config.BACKUP_MAX_AGE_HOURS * 60 * 60 * 1000;
  const stale = !latest || Date.now() - Date.parse(latest.generatedAt) > maxAgeMs;
  return {
    lastBackupId: latest?.backupId ?? null,
    lastBackupAt: latest?.generatedAt ?? null,
    stale,
    backupCount: items.length,
  };
}

export function restoreBackup(input: { sourceDir: string; targetDir: string; dryRun?: boolean }): RestoreResult {
  const started = Date.now();
  try {
    const sourceDir = path.resolve(input.sourceDir);
    const targetDir = path.resolve(input.targetDir);
    const liveDb = getDatabaseFilePath();
    if (liveDb !== ":memory:") {
      const liveDir = path.dirname(path.resolve(liveDb));
      if (targetDir === liveDir || targetDir === path.resolve(liveDb)) {
        throw new BackupError("RESTORE_REFUSED_LIVE", "恢复目标不能是当前在线数据库路径。");
      }
    }
    const manifest = readManifest(sourceDir);
    const sqliteSource = path.join(sourceDir, manifest.sqlite.fileName);
    if (!fs.existsSync(sqliteSource)) throw new BackupError("BACKUP_SQLITE_MISSING", "备份缺少 SQLite 文件。");
    const sqliteHash = sha256File(sqliteSource);
    if (sqliteHash.sha256 !== manifest.sqlite.sha256) throw new BackupError("BACKUP_CHECKSUM", "SQLite 校验和不匹配。");
    for (const entry of manifest.audio) {
      const file = path.join(sourceDir, "audio", ...entry.relativePath.split("/"));
      if (!fs.existsSync(file)) throw new BackupError("BACKUP_AUDIO_MISSING", `备份缺少音频 ${entry.relativePath}。`);
      const hash = sha256File(file);
      if (hash.sha256 !== entry.sha256) throw new BackupError("BACKUP_CHECKSUM", `音频校验和不匹配：${entry.relativePath}`);
    }
    const integrityCheck = assertIntegrity(sqliteSource);
    if (input.dryRun) {
      recordDiagnostic({
        at: new Date().toISOString(),
        code: "RESTORE_DRY_RUN",
        level: "info",
        stage: "backup.restore",
        outcome: "ok",
        durationMs: Date.now() - started,
        message: "restore dry-run completed",
      });
      return { dryRun: true, sourceId: manifest.backupId, targetDir: null, integrityCheck, counts: manifest.counts };
    }
    if (fs.existsSync(targetDir) && fs.readdirSync(targetDir).length > 0) {
      throw new BackupError("RESTORE_TARGET_NOT_EMPTY", "恢复目标目录必须为空。");
    }
    fs.mkdirSync(targetDir, { recursive: true });
    fs.copyFileSync(sqliteSource, path.join(targetDir, "app.db"));
    const audioTarget = path.join(targetDir, "audio");
    for (const entry of manifest.audio) {
      const from = path.join(sourceDir, "audio", ...entry.relativePath.split("/"));
      const to = path.join(audioTarget, ...entry.relativePath.split("/"));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
    }
    const restored = new DatabaseSync(path.join(targetDir, "app.db"));
    let counts: Record<string, number>;
    try {
      counts = countTables(restored);
    } finally {
      restored.close();
    }
    recordDiagnostic({
      at: new Date().toISOString(),
      code: "RESTORE_OK",
      level: "info",
      stage: "backup.restore",
      outcome: "ok",
      durationMs: Date.now() - started,
      message: "restore completed",
    });
    return { dryRun: false, sourceId: manifest.backupId, targetDir, integrityCheck, counts };
  } catch (error) {
    const code = error instanceof BackupError ? error.code : "RESTORE_FAILED";
    recordDiagnostic({
      at: new Date().toISOString(),
      code,
      level: "error",
      stage: "backup.restore",
      outcome: "fail",
      durationMs: Date.now() - started,
      message: "restore failed",
    });
    throw error instanceof BackupError ? error : new BackupError("RESTORE_FAILED", error instanceof Error ? error.message : "恢复失败。");
  }
}
