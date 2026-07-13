import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SCHEMA_SQL } from "./schema.js";
import fs from "node:fs";
import config from "../config/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveDbPath(): string {
  const raw = config.DATABASE_URL;
  // 内存数据库直接透传，供测试使用
  if (raw === ":memory:") return ":memory:";
  const cleaned = raw.replace(/^file:/, "");
  if (path.isAbsolute(cleaned)) {
    return cleaned;
  }
  return path.resolve(__dirname, cleaned);
}

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  const dbPath = resolveDbPath();
  const dir = path.dirname(dbPath);
  // 内存数据库没有目录，跳过创建
  if (dbPath !== ":memory:" && dir) {
    fs.mkdirSync(dir, { recursive: true });
  }

  dbInstance = new DatabaseSync(dbPath);
  dbInstance.exec("PRAGMA journal_mode = WAL;");
  dbInstance.exec("PRAGMA foreign_keys = ON;");
  dbInstance.exec(SCHEMA_SQL);

  return dbInstance;
}

export function initDb(): DatabaseSync {
  return getDb();
}

// 仅供测试：关闭并重置单例，可同时切换 DATABASE_URL（如 ":memory:"）
export function resetDbForTesting(dbPath?: string): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
  if (dbPath) {
    process.env.DATABASE_URL = dbPath;
  }
}

export function transaction<T>(fn: () => T): T {
  const db = getDb();
  db.exec("BEGIN TRANSACTION");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
