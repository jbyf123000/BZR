import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SCHEMA_SQL } from "./schema.js";
import fs from "node:fs";
import config from "../config/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveDbPath(): string {
  const raw = config.DATABASE_URL;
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
  if (dir) {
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
