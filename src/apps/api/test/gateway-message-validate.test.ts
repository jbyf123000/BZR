// WS 网关消息校验规则回归测试
// 直接导入生产代码的验证函数，不复制规则
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  isValidBase64,
  isNonnullObject,
  isValidSeq,
  CLIENT_SESSION_ID_RE,
} from "../src/modules/voice/ws-gateway.js";

describe("消息校验：非 null 对象 (isNonnullObject)", () => {
  test("null → false", () => {
    assert.equal(isNonnullObject(null), false);
  });
  test("undefined → false", () => {
    assert.equal(isNonnullObject(undefined), false);
  });
  test("string → false", () => {
    assert.equal(isNonnullObject("hello"), false);
  });
  test("number → false", () => {
    assert.equal(isNonnullObject(42), false);
  });
  test("array → false（必须排除数组）", () => {
    assert.equal(isNonnullObject([]), false);
    assert.equal(isNonnullObject([1, 2, 3]), false);
    assert.equal(isNonnullObject(["start"]), false);
  });
  test("plain object → true", () => {
    assert.equal(isNonnullObject({ type: "start" }), true);
    assert.equal(isNonnullObject({}), true);
  });
});

describe("消息校验：clientSessionId 格式 (CLIENT_SESSION_ID_RE)", () => {
  test("voice_ 前缀 + hex 格式 → pass", () => {
    assert.ok(CLIENT_SESSION_ID_RE.test("voice_abc123ef-4567-8901-2345-6789abcdef01"));
  });
  test("voice_ 前缀 + 短 hex → pass (12 位)", () => {
    assert.ok(CLIENT_SESSION_ID_RE.test("voice_a1b2c3d4e5f6"));
  });
  test("空白或空 → fail", () => {
    assert.equal(CLIENT_SESSION_ID_RE.test(""), false);
  });
  test("无 voice_ 前缀 → fail", () => {
    assert.equal(CLIENT_SESSION_ID_RE.test("session_abc"), false);
  });
  test("包含特殊字符 → fail", () => {
    assert.equal(CLIENT_SESSION_ID_RE.test("voice_abc!def"), false);
  });
  test("过短 (11 位) → fail", () => {
    assert.equal(CLIENT_SESSION_ID_RE.test("voice_abcdefghijk"), false);
  });
  test("过长 (37 位) → fail", () => {
    assert.equal(CLIENT_SESSION_ID_RE.test("voice_" + "a".repeat(37)), false);
  });
});

describe("消息校验：base64 格式 (isValidBase64)", () => {
  test("标准 base64 → valid", () => {
    assert.ok(isValidBase64("SGVsbG8gV29ybGQ="));
  });
  test("无填充且长度非 4 倍数 → invalid（严格规则拒绝）", () => {
    assert.equal(isValidBase64("SGVsbG8"), false);
  });
  test("双重填充 (==) → valid", () => {
    assert.ok(isValidBase64("YQ=="));
  });
  test("URL 安全 base64（含 -_）→ invalid", () => {
    assert.equal(isValidBase64("aGVsbG8-"), false);
  });
  test("含空格 → invalid", () => {
    assert.equal(isValidBase64("SGVs bG8="), false);
  });
  test("空字符串 → invalid", () => {
    assert.equal(isValidBase64(""), false);
  });
  test("padding 错误：= 在中间 → invalid", () => {
    assert.equal(isValidBase64("SGVsb=G8="), false);
  });
  test("base64 超长 → invalid", () => {
    const tooLong = "A".repeat(350001);
    assert.equal(isValidBase64(tooLong), false);
  });
  test("仅 padding → invalid", () => {
    assert.equal(isValidBase64("===="), false);
  });
  test("长度不为 4 倍数（含 padding）→ invalid", () => {
    // Buffer.from("AA") 长度为 1 个字节，base64 编码为 "AA=="，这是合法的 (4 字符)
    // 但 "AAA" (3 字符) 不是合法 base64 字符串（除非有 1 个 padding）
    assert.equal(isValidBase64("AAA"), false); // 3 chars, no padding = 3%4=3 ≠ 0
    assert.equal(isValidBase64("A"), false);    // 1 char, no padding = 1%4=1 ≠ 0
  });
  test("最大有效长度附近的 base64 → valid", () => {
    const large = "A".repeat(262144); // ~196KB 当解码后
    assert.ok(isValidBase64(large));
  });
});

describe("seq 安全整数校验（ws-gateway 生产导出）", () => {

  test("正整数 0 → valid", () => { assert.ok(isValidSeq(0)); });
  test("正整数 1 → valid", () => { assert.ok(isValidSeq(1)); });
  test("负整数 → invalid", () => { assert.equal(isValidSeq(-1), false); });
  test("浮点数 → invalid", () => { assert.equal(isValidSeq(1.5), false); });
  test("NaN → invalid", () => { assert.equal(isValidSeq(NaN), false); });
  test("Infinity → invalid", () => { assert.equal(isValidSeq(Infinity), false); });
  test("Number.MAX_SAFE_INTEGER → valid", () => { assert.ok(isValidSeq(Number.MAX_SAFE_INTEGER)); });
  test("Number.MAX_SAFE_INTEGER + 1 → invalid", () => {
    assert.equal(isValidSeq(Number.MAX_SAFE_INTEGER + 1), false);
  });
  test("null → invalid", () => { assert.equal(isValidSeq(null), false); });
  test("string number → invalid", () => { assert.equal(isValidSeq("42"), false); });
});
