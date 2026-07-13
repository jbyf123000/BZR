import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetDbForTesting } from "../src/db/index.js";
import config from "../src/config/index.js";
import {
  createSessionValue,
  parseSessionValue,
  isSessionValid,
  verifyPassword,
  SESSION_COOKIE_NAME,
} from "../src/modules/auth/service.js";
import { requireAuth } from "../src/modules/auth/middleware.js";

beforeEach(() => {
  resetDbForTesting(":memory:");
});

describe("auth service", () => {
  test("verifyPassword 匹配配置密码，拒绝空与错误", () => {
    const pwd = config.AUTH_SINGLE_USER_PASSWORD;
    assert.equal(verifyPassword(pwd), true);
    assert.equal(verifyPassword("definitely-wrong"), false);
    assert.equal(verifyPassword(""), false);
  });

  test("createSessionValue 产出可被 isSessionValid 识别的值", () => {
    const value = createSessionValue({
      userId: "u1",
      displayName: "老师",
      createdAt: Date.now(),
    });
    assert.equal(isSessionValid(value), true);
  });

  test("parseSessionValue 还原 payload", () => {
    const createdAt = Date.now();
    const value = createSessionValue({
      userId: "u1",
      displayName: "老师",
      createdAt,
    });
    const payload = parseSessionValue(value);
    assert.equal(payload?.userId, "u1");
    assert.equal(payload?.displayName, "老师");
    assert.equal(payload?.createdAt, createdAt);
  });

  test("篡改签名后 isSessionValid 返回 false", () => {
    const value = createSessionValue({
      userId: "u1",
      displayName: "老师",
      createdAt: Date.now(),
    });
    const tampered = value.slice(0, -2) + "ZZ";
    assert.equal(isSessionValid(tampered), false);
  });

  test("isSessionValid 对空值返回 false", () => {
    assert.equal(isSessionValid(undefined), false);
    assert.equal(isSessionValid(""), false);
  });

  test("过期 session 返回 false", () => {
    // 8 天前，超过 7 天 TTL
    const expired = Date.now() - 8 * 24 * 60 * 60 * 1000;
    const value = createSessionValue({
      userId: "u1",
      displayName: "老师",
      createdAt: expired,
    });
    assert.equal(isSessionValid(value), false);
  });
});

describe("requireAuth middleware", () => {
  test("无 cookie 时返回 401", async () => {
    let sentStatus: number | null = null;
    let sentBody: unknown = null;
    const reply = {
      status(code: number) {
        sentStatus = code;
        return {
          send(body: unknown) {
            sentBody = body;
          },
        };
      },
    };
    const req = { cookies: {} };

    await requireAuth(req as never, reply as never);
    assert.equal(sentStatus, 401);
    assert.deepEqual(sentBody, {
      ok: false,
      error: { code: "UNAUTHORIZED", message: "未登录或登录已过期。" },
    });
  });

  test("有效 cookie 时不发送 401", async () => {
    const session = createSessionValue({
      userId: "u1",
      displayName: "老师",
      createdAt: Date.now(),
    });
    let sentStatus: number | null = null;
    const reply = {
      status(code: number) {
        sentStatus = code;
        return { send: () => undefined };
      },
    };
    const req = { cookies: { [SESSION_COOKIE_NAME]: session } };

    await requireAuth(req as never, reply as never);
    assert.equal(sentStatus, null);
  });
});
