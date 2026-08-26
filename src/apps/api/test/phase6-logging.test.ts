import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import Fastify from "fastify";
import { LOG_REDACT_PATHS, createAppLoggerOptions, createLogStream, scanLogLines } from "../src/shared/log.js";
import { registerSecurityHeaders } from "../src/shared/security-headers.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

describe("Phase 6 logging", () => {
  test("Phase 6 日志脱敏路径覆盖密钥、Cookie、转写和音频", () => {
    for (const required of [
      "req.headers.cookie",
      "req.body.password",
      "req.body.audioBase64",
      "req.body.finalTranscript",
      "req.body.rawTranscript",
    ]) {
      assert.ok(LOG_REDACT_PATHS.includes(required), required);
    }
  });

  test("Phase 6 logger 不会把密码写入输出", async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(String(chunk));
        callback();
      },
    });
    const app = Fastify({ logger: createAppLoggerOptions(stream) });
    app.post("/api/log-probe", async (req) => {
      req.log.info({ body: req.body }, "probe");
      return { ok: true };
    });
    await app.ready();
    const secret = "probe-password-value";
    await app.inject({
      method: "POST",
      url: "/api/log-probe",
      payload: { password: secret, audioBase64: "AAAA" },
    });
    const text = lines.join("");
    assert.equal(text.includes(secret), false);
    assert.equal(text.includes("AAAA"), false);
    assert.match(text, /\[Redacted\]/);
    await app.close();
  });

  test("Phase 6 日志按大小轮转并保留归档", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bzr-logs-"));
    dirs.push(dir);
    const stream = createLogStream({ dir, maxBytes: 64, keep: 2 });
    stream.write(`${"x".repeat(80)}\n`);
    stream.write(`${"y".repeat(80)}\n`);
    stream.end();
    assert.ok(fs.existsSync(path.join(dir, "app.log")));
    assert.ok(fs.existsSync(path.join(dir, "app.log.1")));
  });

  test("Phase 6 响应带安全头和 request id", async () => {
    const app = Fastify({ logger: false, genReqId: () => "req_test_1" });
    registerSecurityHeaders(app);
    app.get("/api/health-probe", async () => ({ ok: true }));
    await app.ready();
    const response = await app.inject({ method: "GET", url: "/api/health-probe" });
    assert.equal(response.headers["x-content-type-options"], "nosniff");
    assert.equal(response.headers["x-frame-options"], "DENY");
    assert.equal(response.headers["referrer-policy"], "no-referrer");
    assert.equal(response.headers["x-request-id"], "req_test_1");
    await app.close();
  });

  test("Phase 6 scanLogLines 按 code 与 requestId 过滤并忽略非 JSON", () => {
    const text = [
      "not-json",
      JSON.stringify({ code: "BACKUP_OK", requestId: "req_1", level: 30 }),
      JSON.stringify({ code: "BACKUP_CHECKSUM", requestId: "req_2", level: 50 }),
      JSON.stringify({ code: "BACKUP_OK", requestId: "req_3", level: 30 }),
    ].join("\n");
    const byCode = scanLogLines(text, { code: "BACKUP_OK" });
    assert.equal(byCode.length, 2);
    const byReq = scanLogLines(text, { requestId: "req_2" });
    assert.equal(byReq.length, 1);
    assert.equal(byReq[0]?.code, "BACKUP_CHECKSUM");
  });
});
