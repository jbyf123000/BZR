// WS 断线重连决策纯函数测试（跨包引用前端 lib，纯函数零 DOM 依赖）
// 覆盖：用户主动断开 ignore、达上限/离线 fallback、指数退避序列、边界值
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { decideReconnect } from "../../web/src/lib/reconnect-policy.js";

const BASE = {
  cancelled: false,
  stopped: false,
  attempt: 0,
  online: true,
  maxAttempts: 3,
  baseDelayMs: 1000,
} as const;

describe("重连决策：ignore 分支", () => {
  test("用户已 cancel → ignore", () => {
    const d = decideReconnect({ ...BASE, cancelled: true });
    assert.deepEqual(d, { action: "ignore" });
  });

  test("用户已 stop → ignore", () => {
    const d = decideReconnect({ ...BASE, stopped: true });
    assert.deepEqual(d, { action: "ignore" });
  });

  test("cancel 优先于其他条件（即使离线+达上限也 ignore）", () => {
    const d = decideReconnect({
      ...BASE,
      cancelled: true,
      attempt: 99,
      online: false,
    });
    assert.deepEqual(d, { action: "ignore" });
  });
});

describe("重连决策：fallback 分支", () => {
  test("达到最大重连次数 → fallback", () => {
    const d = decideReconnect({ ...BASE, attempt: 3 });
    assert.deepEqual(d, { action: "fallback" });
  });

  test("超过最大重连次数 → fallback", () => {
    const d = decideReconnect({ ...BASE, attempt: 5 });
    assert.deepEqual(d, { action: "fallback" });
  });

  test("离线 → fallback（即使次数未满）", () => {
    const d = decideReconnect({ ...BASE, attempt: 1, online: false });
    assert.deepEqual(d, { action: "fallback" });
  });

  test("上限边界：attempt=maxAttempts-1 仍可重连", () => {
    const d = decideReconnect({ ...BASE, attempt: 2 });
    assert.equal(d.action, "reconnect");
  });
});

describe("重连决策：reconnect 分支与退避序列", () => {
  test("首次断开 → delay=1000ms, nextAttempt=1", () => {
    const d = decideReconnect(BASE);
    assert.deepEqual(d, { action: "reconnect", delayMs: 1000, nextAttempt: 1 });
  });

  test("第二次 → delay=2000ms, nextAttempt=2", () => {
    const d = decideReconnect({ ...BASE, attempt: 1 });
    assert.deepEqual(d, { action: "reconnect", delayMs: 2000, nextAttempt: 2 });
  });

  test("第三次 → delay=4000ms, nextAttempt=3（指数 1s/2s/4s）", () => {
    const d = decideReconnect({ ...BASE, attempt: 2 });
    assert.deepEqual(d, { action: "reconnect", delayMs: 4000, nextAttempt: 3 });
  });

  test("自定义 baseDelayMs 生效", () => {
    const d = decideReconnect({ ...BASE, baseDelayMs: 500, attempt: 2 });
    assert.deepEqual(d, { action: "reconnect", delayMs: 2000, nextAttempt: 3 });
  });

  test("连续退避序列验证：1→2→4s 后耗尽", () => {
    let attempt = 0;
    const delays: number[] = [];
    while (true) {
      const d = decideReconnect({ ...BASE, attempt });
      if (d.action !== "reconnect") break;
      delays.push(d.delayMs);
      attempt = d.nextAttempt;
    }
    assert.deepEqual(delays, [1000, 2000, 4000]);
    assert.equal(attempt, 3);
  });
});
