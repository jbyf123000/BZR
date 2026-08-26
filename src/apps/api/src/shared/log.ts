import fs from "node:fs";
import path from "node:path";
import { Writable } from "node:stream";
import config from "../config/index.js";

export const LOG_REDACT_PATHS = [
  "req.headers.cookie",
  "req.headers.authorization",
  "req.body.password",
  "req.body.audioBase64",
  "req.body.finalTranscript",
  "req.body.rawTranscript",
  "req.body.partialTranscript",
  "body.password",
  "body.audioBase64",
];

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_KEEP = 3;

export function createAppLoggerOptions(stream?: Writable) {
  return {
    level: "info" as const,
    redact: { paths: [...LOG_REDACT_PATHS], censor: "[Redacted]" },
    stream: stream ?? createLogStream(),
  };
}

export function createLogStream(options?: { dir?: string; maxBytes?: number; keep?: number }): Writable {
  const dir = options?.dir ?? config.LOG_DIR;
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BYTES;
  const keep = options?.keep ?? DEFAULT_KEEP;
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, "app.log");

  const rotate = () => {
    for (let index = keep - 1; index >= 1; index -= 1) {
      const from = `${filePath}.${index}`;
      const to = `${filePath}.${index + 1}`;
      if (fs.existsSync(from)) fs.renameSync(from, to);
    }
    if (fs.existsSync(filePath)) fs.renameSync(filePath, `${filePath}.1`);
    const extra = `${filePath}.${keep + 1}`;
    if (fs.existsSync(extra)) fs.rmSync(extra);
    fs.writeFileSync(filePath, "");
  };

  return new Writable({
    write(chunk, _encoding, callback) {
      try {
        process.stdout.write(chunk);
        fs.appendFileSync(filePath, chunk);
        if (fs.statSync(filePath).size >= maxBytes) rotate();
        callback();
      } catch (error) {
        callback(error instanceof Error ? error : new Error("log write failed"));
      }
    },
  });
}

export function scanLogLines(
  text: string,
  filter: { code?: string; requestId?: string; level?: number } = {},
): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof parsed !== "object" || parsed === null) continue;
    const row = parsed as Record<string, unknown>;
    if (filter.code !== undefined && row.code !== filter.code) continue;
    if (filter.requestId !== undefined && row.requestId !== filter.requestId) continue;
    if (filter.level !== undefined && row.level !== filter.level) continue;
    rows.push(row);
  }
  return rows;
}
