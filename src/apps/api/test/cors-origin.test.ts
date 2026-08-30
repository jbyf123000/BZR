import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { FastifyRequest } from "fastify";
import { isAllowedWebOrigin, isTailscaleHost } from "../src/shared/cors-origin.js";
import { sessionCookieOptions } from "../src/modules/auth/service.js";

describe("Tailscale CORS origin", () => {
  test("允许本机、无 Origin 和 *.ts.net", () => {
    assert.equal(isAllowedWebOrigin(undefined, "http://localhost:5173"), true);
    assert.equal(isAllowedWebOrigin("http://localhost:5173", "http://localhost:5173"), true);
    assert.equal(isAllowedWebOrigin("http://127.0.0.1:5173", "http://localhost:5173"), true);
    assert.equal(isAllowedWebOrigin("http://desktop-lfv7pv8.tail48036e.ts.net:5173", "http://localhost:5173"), true);
    assert.equal(isAllowedWebOrigin("https://iphone184.tail48036e.ts.net", "http://localhost:5173"), true);
    assert.equal(isAllowedWebOrigin("http://100.64.1.2:5173", "http://localhost:5173"), true);
  });

  test("拒绝无关域名", () => {
    assert.equal(isAllowedWebOrigin("https://evil.example", "http://localhost:5173"), false);
    assert.equal(isAllowedWebOrigin("not-a-url", "http://localhost:5173"), false);
    assert.equal(isAllowedWebOrigin("http://8.8.8.8:5173", "http://localhost:5173"), false);
    assert.equal(isTailscaleHost("100.63.1.1"), false);
  });

  test("HTTPS Tailscale 登录 cookie 为 None+Secure", () => {
    const options = sessionCookieOptions({
      protocol: "http",
      headers: {
        origin: "https://iphone184.tail48036e.ts.net",
        "x-forwarded-proto": "https",
      },
    } as FastifyRequest);
    assert.equal(options.sameSite, "none");
    assert.equal(options.secure, true);
  });

  test("本机 HTTP 登录 cookie 为 Lax", () => {
    const options = sessionCookieOptions({
      protocol: "http",
      headers: { origin: "http://localhost:5173" },
    } as FastifyRequest);
    assert.equal(options.sameSite, "lax");
  });
});
