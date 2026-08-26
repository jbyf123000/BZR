import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { Writable } from "node:stream";
import { createSessionValue, SESSION_COOKIE_NAME } from "../src/modules/auth/service.js";
import { diagnosticRoutes } from "../src/modules/diagnostics/routes.js";
import { getDiagnosticSummary, resetDiagnosticsForTesting, recordDiagnostic } from "../src/shared/diagnostics.js";
import { registerErrorHandler, registerRequestDiagnostics, statusForError } from "../src/shared/errors.js";
import { scanLogLines } from "../src/shared/log.js";

let app: FastifyInstance | null = null;
let cookieHeader = "";

beforeEach(async () => {
  resetDiagnosticsForTesting();
  cookieHeader = `${SESSION_COOKIE_NAME}=${createSessionValue({ userId: "teacher", displayName: "测试老师", createdAt: Date.now() })}`;
  app = Fastify({ logger: false });
  await app.register(cookie);
  await diagnosticRoutes(app);
  await app.ready();
});

afterEach(async () => {
  if (app) await app.close();
  app = null;
  resetDiagnosticsForTesting();
});

describe("Phase 6 diagnostics", () => {
  test("Phase 6 诊断环可按 code 过滤且摘要计数", () => {
    recordDiagnostic({
      at: "2026-08-26T00:00:00.000Z",
      code: "BACKUP_OK",
      level: "info",
      stage: "backup.create",
      outcome: "ok",
      message: "backup completed",
    });
    recordDiagnostic({
      at: "2026-08-26T00:00:01.000Z",
      code: "BACKUP_CHECKSUM",
      level: "error",
      stage: "backup.restore",
      outcome: "fail",
      requestId: "req_a",
      message: "restore failed",
    });
    const filtered = getDiagnosticSummary();
    assert.equal(filtered.errorCount, 1);
    assert.deepEqual(filtered.byCode.map((row) => row.code).sort(), ["BACKUP_CHECKSUM", "BACKUP_OK"]);
    assert.equal(filtered.recent[0]?.code, "BACKUP_CHECKSUM");
  });

  test("Phase 6 production diagnostics 未认证拒绝，登录后不含敏感正文", async () => {
    recordDiagnostic({
      at: "2026-08-26T00:00:00.000Z",
      code: "HTTP_ERROR",
      level: "warn",
      stage: "POST /api/backup",
      outcome: "fail",
      requestId: "req_b",
      message: "request failed",
    });
    assert.equal((await app!.inject({ method: "GET", url: "/api/diagnostics/summary" })).statusCode, 401);
    const response = await app!.inject({
      method: "GET",
      url: "/api/diagnostics/summary",
      headers: { cookie: cookieHeader },
    });
    assert.equal(response.statusCode, 200);
    const text = JSON.stringify(response.json());
    assert.equal(text.includes("password"), false);
    assert.equal(text.includes("audioBase64"), false);
    assert.equal(response.json().data.errorCount, 1);
    assert.equal(response.json().data.recent[0].requestId, "req_b");
  });

  test("Phase 6 未捕获异常不把堆栈返回客户端", async () => {
    const probe = Fastify({ logger: false });
    registerErrorHandler(probe);
    probe.get("/api/boom", async () => {
      throw new Error("secret-stack-should-not-leak");
    });
    await probe.ready();
    const response = await probe.inject({ method: "GET", url: "/api/boom" });
    assert.equal(response.statusCode, 500);
    assert.equal(response.json().error.code, "INTERNAL_ERROR");
    assert.equal(response.json().error.message, "服务暂时不可用。");
    assert.equal(JSON.stringify(response.json()).includes("secret-stack-should-not-leak"), false);
    await probe.close();
  });

  test("Phase 6 请求日志含 code、requestId、durationMs 且可按 code 挑出", async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(String(chunk));
        callback();
      },
    });
    const probe = Fastify({
      logger: { level: "info", stream },
      genReqId: () => "req_pick_1",
    });
    registerRequestDiagnostics(probe);
    probe.get("/api/ok-probe", async () => ({ ok: true }));
    await probe.ready();
    await probe.inject({ method: "GET", url: "/api/ok-probe" });
    const rows = scanLogLines(lines.join(""), { code: "HTTP_OK", requestId: "req_pick_1" });
    assert.ok(rows.length >= 1);
    assert.equal(rows[0]?.code, "HTTP_OK");
    assert.equal(rows[0]?.requestId, "req_pick_1");
    assert.equal(typeof rows[0]?.durationMs, "number");
    await probe.close();
  });

  test("Phase 6 statusForError 区分客户端错误与内部错误", () => {
    assert.equal(statusForError(new Error("x")).code, "INTERNAL_ERROR");
    assert.equal(statusForError(new Error("x")).message.includes("x"), false);
    const mapped = statusForError({ code: "BACKUP_CHECKSUM", message: "SQLite 校验和不匹配。" });
    assert.equal(mapped.statusCode, 400);
    assert.equal(mapped.code, "BACKUP_CHECKSUM");
  });
});
