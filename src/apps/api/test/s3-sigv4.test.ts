import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  createS3ObjectStore,
  isS3Configured,
  presignGetObjectUrl,
} from "../src/adapters/s3/index.js";

const KEYS = [
  "S3_ENDPOINT",
  "S3_REGION",
  "S3_BUCKET",
  "S3_ACCESS_KEY",
  "S3_SECRET_KEY",
  "S3_PUBLIC_BASE_URL",
  "S3_FORCE_PATH_STYLE",
] as const;

const previous: Record<string, string | undefined> = {};

function snapshotEnv() {
  for (const key of KEYS) previous[key] = process.env[key];
}

function restoreEnv() {
  for (const key of KEYS) {
    const value = previous[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function setConfiguredEnv(extra?: Record<string, string>) {
  process.env.S3_ENDPOINT = "https://s3.test.example";
  process.env.S3_REGION = "us-east-1";
  process.env.S3_BUCKET = "bzr-test";
  process.env.S3_ACCESS_KEY = "AKIATEST";
  process.env.S3_SECRET_KEY = "test-secret-not-real";
  process.env.S3_FORCE_PATH_STYLE = "true";
  delete process.env.S3_PUBLIC_BASE_URL;
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      process.env[key] = value;
    }
  }
}

snapshotEnv();
afterEach(() => {
  restoreEnv();
});

describe("s3 sigv4", () => {
  test("未配齐密钥时 isS3Configured 为 false", () => {
    delete process.env.S3_ENDPOINT;
    delete process.env.S3_BUCKET;
    delete process.env.S3_ACCESS_KEY;
    delete process.env.S3_SECRET_KEY;
    assert.equal(isS3Configured(), false);
  });

  test("有 PUBLIC_BASE_URL 时浏览器与模型共用公网 URL", async () => {
    setConfiguredEnv({
      S3_PUBLIC_BASE_URL: "https://cdn.test.example/chat-media",
    });
    const store = createS3ObjectStore();
    assert.equal(store.configured, true);
    assert.equal(
      store.browserUrl("chat/2026/08/att_x.png", "att_x"),
      "https://cdn.test.example/chat-media/chat/2026/08/att_x.png",
    );
    assert.equal(
      await store.modelUrl("chat/2026/08/att_x.png"),
      "https://cdn.test.example/chat-media/chat/2026/08/att_x.png",
    );
  });

  test("无 PUBLIC_BASE_URL 时浏览器走本站代理，模型用预签名", async () => {
    setConfiguredEnv();
    const store = createS3ObjectStore({
      now: () => new Date("2026-08-01T00:00:00.000Z"),
    });
    assert.equal(
      store.browserUrl("chat/2026/08/att_x.png", "att_x"),
      "/api/chat/attachments/att_x",
    );
    const modelUrl = await store.modelUrl("chat/2026/08/att_x.png");
    assert.equal(modelUrl.includes("localhost"), false);
    assert.equal(modelUrl.includes("/api/chat/attachments"), false);
    assert.match(modelUrl, /X-Amz-Signature=/);
    assert.match(modelUrl, /^https:\/\/s3\.test\.example\/bzr-test\//);
  });

  test("PutObject 发送 SigV4 Authorization 且不含密钥明文于 query", async () => {
    setConfiguredEnv();
    let seenUrl = "";
    let seenAuth = "";
    const store = createS3ObjectStore({
      fetchImpl: async (url, init) => {
        seenUrl = String(url);
        seenAuth = String(
          new Headers(init?.headers).get("Authorization") ?? "",
        );
        return new Response(null, { status: 200 });
      },
      now: () => new Date("2026-08-01T00:00:00.000Z"),
    });
    await store.putObject({
      key: "chat/2026/08/att_x.png",
      body: Buffer.from("png"),
      contentType: "image/png",
    });
    assert.equal(
      seenUrl,
      "https://s3.test.example/bzr-test/chat/2026/08/att_x.png",
    );
    assert.match(seenAuth, /^AWS4-HMAC-SHA256 Credential=AKIATEST\//);
    assert.equal(seenUrl.includes("test-secret-not-real"), false);
    assert.equal(seenAuth.includes("test-secret-not-real"), false);
  });

  test("预签名 GET 稳定且使用 UNSIGNED-PAYLOAD", () => {
    setConfiguredEnv();
    const url = presignGetObjectUrl(
      "chat/2026/08/att_x.png",
      new Date("2026-08-01T00:00:00.000Z"),
    );
    const again = presignGetObjectUrl(
      "chat/2026/08/att_x.png",
      new Date("2026-08-01T00:00:00.000Z"),
    );
    assert.equal(url, again);
    assert.match(url, /X-Amz-Algorithm=AWS4-HMAC-SHA256/);
    assert.match(url, /X-Amz-Expires=3600/);
  });
});
