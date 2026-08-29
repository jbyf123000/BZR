import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { resetDbForTesting } from "../src/db/index.js";
import {
  createSessionValue,
  SESSION_COOKIE_NAME,
} from "../src/modules/auth/service.js";
import { chatRoutes } from "../src/modules/chat/routes.js";
import type { ChatObjectStore } from "../src/adapters/s3/index.js";
import type { ChatModelContent } from "../src/adapters/text-model/index.js";

process.env.npm_lifecycle_event = "test";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

let app: FastifyInstance | null = null;
let cookieHeader = "";
let lastChatMessages: Array<{ role: string; content: ChatModelContent }> = [];

function authCookie() {
  const value = createSessionValue({
    userId: "user_teacher",
    displayName: "测试老师",
    createdAt: Date.now(),
  });
  return `${SESSION_COOKIE_NAME}=${value}`;
}

function createMemoryStore(): ChatObjectStore {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  return {
    configured: true,
    async putObject(input) {
      objects.set(input.key, {
        body: input.body,
        contentType: input.contentType,
      });
    },
    async getObject(key) {
      return objects.get(key) ?? null;
    },
    browserUrl(_key, attachmentId) {
      return `/api/chat/attachments/${attachmentId}`;
    },
    async modelUrl(key) {
      return `https://s3.test.example/${key}?X-Amz-Signature=fake`;
    },
  };
}

function unconfiguredStore(): ChatObjectStore {
  return {
    configured: false,
    async putObject() {
      throw new Error("should not put");
    },
    async getObject() {
      return null;
    },
    browserUrl() {
      return "";
    },
    async modelUrl() {
      return "";
    },
  };
}

function multipart(
  file: Buffer,
  filename: string,
  contentType: string,
) {
  const boundary = "----testboundary";
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    ),
    file,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return {
    payload,
    headers: {
      cookie: cookieHeader,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
  };
}

async function buildApp(objectStore: ChatObjectStore) {
  lastChatMessages = [];
  const instance = Fastify({
    logger: false,
    maxParamLength: 256,
    bodyLimit: 6 * 1024 * 1024,
  });
  await instance.register(cookie);
  await chatRoutes(instance, {
    objectStore,
    createAdapter: () => ({
      chat: async (input) => {
        lastChatMessages = input.messages.map((item) => ({
          role: item.role,
          content: item.content,
        }));
        return "已看到图片里的内容";
      },
      listModels: async () => [{ id: "mock" }],
    }),
  });
  await instance.ready();
  return instance;
}

beforeEach(async () => {
  resetDbForTesting(":memory:");
  cookieHeader = authCookie();
  app = await buildApp(createMemoryStore());
});

afterEach(async () => {
  if (app) {
    await app.close();
    app = null;
  }
  resetDbForTesting();
});

describe("chat attachments", () => {
  test("未登录上传与读取 401", async () => {
    assert.ok(app);
    const upload = await app.inject({
      method: "POST",
      url: "/api/chat/attachments",
      ...multipart(PNG_1X1, "dot.png", "image/png"),
      headers: {
        "content-type":
          "multipart/form-data; boundary=----testboundary",
      },
    });
    assert.equal(upload.statusCode, 401);
    assert.equal(upload.json().error.code, "UNAUTHORIZED");

    const get = await app.inject({
      method: "GET",
      url: "/api/chat/attachments/att_x",
    });
    assert.equal(get.statusCode, 401);
    assert.equal(get.json().error.code, "UNAUTHORIZED");
  });

  test("未配置存储不假装成功", async () => {
    if (app) await app.close();
    app = await buildApp(unconfiguredStore());
    const response = await app.inject({
      method: "POST",
      url: "/api/chat/attachments",
      ...multipart(PNG_1X1, "dot.png", "image/png"),
    });
    assert.equal(response.statusCode, 400);
    assert.equal(response.json().ok, false);
    assert.equal(response.json().error.message, "图片存储未配置。");
  });

  test("类型与大小 400 固定中文", async () => {
    assert.ok(app);
    const gif = await app.inject({
      method: "POST",
      url: "/api/chat/attachments",
      ...multipart(Buffer.from("GIF89a"), "x.gif", "image/gif"),
    });
    assert.equal(gif.statusCode, 400);
    assert.equal(gif.json().error.message, "仅支持 JPEG、PNG 或 WebP 图片。");

    const huge = Buffer.alloc(5 * 1024 * 1024 + 1, 1);
    const oversized = await app.inject({
      method: "POST",
      url: "/api/chat/attachments",
      ...multipart(huge, "big.png", "image/png"),
    });
    assert.equal(oversized.statusCode, 400);
    assert.equal(oversized.json().error.message, "图片不能超过 5MB。");
  });

  test("upload+send 后详情带 attachments.url，有图 chat body 为 image_url", async () => {
    assert.ok(app);
    const uploaded = await app.inject({
      method: "POST",
      url: "/api/chat/attachments",
      ...multipart(PNG_1X1, "dot.png", "image/png"),
    });
    assert.equal(uploaded.statusCode, 201);
    const attachment = uploaded.json().data as {
      id: string;
      url: string;
      contentType: string;
    };
    assert.equal(attachment.contentType, "image/png");
    assert.equal(attachment.url, `/api/chat/attachments/${attachment.id}`);

    const created = await app.inject({
      method: "POST",
      url: "/api/chat/conversations",
      headers: { cookie: cookieHeader, "content-type": "application/json" },
      payload: {},
    });
    const conversationId = created.json().data.id as string;
    const sent = await app.inject({
      method: "POST",
      url: `/api/chat/conversations/${conversationId}/messages`,
      headers: { cookie: cookieHeader, "content-type": "application/json" },
      payload: {
        content: "图里有什么",
        clientRequestId: "req_img_1",
        attachmentIds: [attachment.id],
      },
    });
    assert.equal(sent.statusCode, 201);
    const userMessage = sent.json().data.userMessage as {
      content: string;
      attachments: Array<{ id: string; url: string; contentType: string }>;
    };
    assert.equal(userMessage.attachments.length, 1);
    assert.equal(userMessage.attachments[0]?.id, attachment.id);
    assert.equal(userMessage.attachments[0]?.url, attachment.url);

    const detail = await app.inject({
      method: "GET",
      url: `/api/chat/conversations/${conversationId}`,
      headers: { cookie: cookieHeader },
    });
    const messages = detail.json().data.messages as Array<{
      role: string;
      attachments: Array<{ url: string }>;
    }>;
    const user = messages.find((item) => item.role === "user");
    assert.ok(user);
    assert.equal(user.attachments[0]?.url, attachment.url);

    const lastUser = [...lastChatMessages].reverse().find((item) => item.role === "user");
    assert.ok(lastUser);
    assert.equal(Array.isArray(lastUser.content), true);
    const parts = lastUser.content as Array<Record<string, unknown>>;
    assert.equal(parts[0]?.type, "text");
    assert.equal(parts[1]?.type, "image_url");
    const image = parts[1]?.image_url as { url?: string };
    assert.equal(image.url?.startsWith("https://s3.test.example/"), true);
    assert.equal(image.url?.includes("X-Amz-Signature="), true);
  });

  test("无图 chat body 仍是 string content", async () => {
    assert.ok(app);
    const created = await app.inject({
      method: "POST",
      url: "/api/chat/conversations",
      headers: { cookie: cookieHeader, "content-type": "application/json" },
      payload: {},
    });
    const conversationId = created.json().data.id as string;
    const sent = await app.inject({
      method: "POST",
      url: `/api/chat/conversations/${conversationId}/messages`,
      headers: { cookie: cookieHeader, "content-type": "application/json" },
      payload: { content: "只发文字", clientRequestId: "req_text_1" },
    });
    assert.equal(sent.statusCode, 201);
    const lastUser = [...lastChatMessages].reverse().find((item) => item.role === "user");
    assert.ok(lastUser);
    assert.equal(typeof lastUser.content, "string");
    assert.equal(lastUser.content, "只发文字");
  });

  test("纯图 content 存占位且 GET 可流式读回", async () => {
    assert.ok(app);
    const uploaded = await app.inject({
      method: "POST",
      url: "/api/chat/attachments",
      ...multipart(PNG_1X1, "dot.png", "image/png"),
    });
    const attachment = uploaded.json().data as { id: string };
    const created = await app.inject({
      method: "POST",
      url: "/api/chat/conversations",
      headers: { cookie: cookieHeader, "content-type": "application/json" },
      payload: {},
    });
    const conversationId = created.json().data.id as string;
    const sent = await app.inject({
      method: "POST",
      url: `/api/chat/conversations/${conversationId}/messages`,
      headers: { cookie: cookieHeader, "content-type": "application/json" },
      payload: {
        content: "",
        clientRequestId: "req_img_only",
        attachmentIds: [attachment.id],
      },
    });
    assert.equal(sent.statusCode, 201);
    assert.equal(sent.json().data.userMessage.content, "（图片）");

    const streamed = await app.inject({
      method: "GET",
      url: `/api/chat/attachments/${attachment.id}`,
      headers: { cookie: cookieHeader },
    });
    assert.equal(streamed.statusCode, 200);
    assert.equal(streamed.headers["content-type"], "image/png");
    assert.deepEqual(Buffer.from(streamed.rawPayload), PNG_1X1);
  });
});
