import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { resetDbForTesting, getDb } from "../src/db/index.js";
import {
  createSessionValue,
  SESSION_COOKIE_NAME,
} from "../src/modules/auth/service.js";
import { chatRoutes } from "../src/modules/chat/routes.js";

process.env.npm_lifecycle_event = "test";

type ChatFactory = () => {
  chat: (input: {
    messages: Array<{
      role: "system" | "user" | "assistant";
      content: string | Array<{ type: string; text?: string; image_url?: { url: string } }>;
    }>;
    model?: string;
    signal?: AbortSignal;
  }) => Promise<string>;
  listModels(): Promise<Array<{ id: string }>>;
};

let app: FastifyInstance | null = null;
let cookieHeader = "";
let createAdapter: ChatFactory | undefined;

function authCookie() {
  const value = createSessionValue({
    userId: "user_teacher",
    displayName: "测试老师",
    createdAt: Date.now(),
  });
  return `${SESSION_COOKIE_NAME}=${value}`;
}

async function buildApp() {
  const instance = Fastify({ logger: false, maxParamLength: 256 });
  await instance.register(cookie);
  await chatRoutes(instance, {
    createAdapter,
  });
  await instance.ready();
  return instance;
}

beforeEach(async () => {
  resetDbForTesting(":memory:");
  cookieHeader = authCookie();
  createAdapter = undefined;
  app = await buildApp();
});

afterEach(async () => {
  if (app) {
    await app.close();
    app = null;
  }
  resetDbForTesting();
});

async function inject(
  method: "GET" | "POST" | "DELETE",
  url: string,
  body?: unknown,
  authed = true,
) {
  assert.ok(app);
  const headers: Record<string, string> = {};
  if (authed) headers.cookie = cookieHeader;
  if (body !== undefined) headers["content-type"] = "application/json";
  return app.inject({
    method,
    url,
    headers,
    payload: body,
  });
}

async function rebuildWithAdapter(factory: ChatFactory) {
  if (app) {
    await app.close();
    app = null;
  }
  createAdapter = factory;
  app = await buildApp();
}

describe("chat routes", () => {
  test("未登录全部 401", async () => {
    const urls: Array<{
      method: "GET" | "POST" | "DELETE";
      url: string;
      body?: unknown;
    }> = [
      { method: "GET", url: "/api/chat/conversations" },
      { method: "POST", url: "/api/chat/conversations", body: {} },
      { method: "GET", url: "/api/chat/conversations/chat_x" },
      { method: "DELETE", url: "/api/chat/conversations/chat_x" },
      {
        method: "POST",
        url: "/api/chat/conversations/chat_x/messages",
        body: { content: "hi", clientRequestId: "req_1" },
      },
      {
        method: "POST",
        url: "/api/chat/conversations/chat_x/messages/msg_x/retry",
        body: { clientRequestId: "req_2" },
      },
      {
        method: "POST",
        url: "/api/chat/conversations/chat_x/generations/req_3/stop",
      },
      { method: "GET", url: "/api/chat/models" },
      { method: "POST", url: "/api/chat/attachments" },
      { method: "GET", url: "/api/chat/attachments/att_x" },
    ];
    for (const item of urls) {
      const response = await inject(item.method, item.url, item.body, false);
      assert.equal(response.statusCode, 401);
      const payload = response.json();
      assert.equal(payload.ok, false);
      assert.equal(payload.error.code, "UNAUTHORIZED");
      assert.equal(payload.error.message, "未登录或登录已过期。");
    }
  });

  test("POST {} 创建 201 title 新对话", async () => {
    const response = await inject("POST", "/api/chat/conversations", {});
    assert.equal(response.statusCode, 201);
    const payload = response.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.data.title, "新对话");
    assert.ok(String(payload.data.id).startsWith("chat_"));
  });

  test("发送两轮、GET 详情顺序、DELETE 后 GET 404", async () => {
    const created = await inject("POST", "/api/chat/conversations", {});
    const conversationId = created.json().data.id as string;

    const first = await inject(
      "POST",
      `/api/chat/conversations/${conversationId}/messages`,
      { content: "第一轮内容", clientRequestId: "req_round_1" },
    );
    assert.equal(first.statusCode, 201);
    assert.equal(first.json().data.assistantMessage.status, "completed");

    const second = await inject(
      "POST",
      `/api/chat/conversations/${conversationId}/messages`,
      { content: "第二轮内容", clientRequestId: "req_round_2" },
    );
    assert.equal(second.statusCode, 201);

    const detail = await inject(
      "GET",
      `/api/chat/conversations/${conversationId}`,
    );
    assert.equal(detail.statusCode, 200);
    const messages = detail.json().data.messages as Array<{
      content: string | null;
      role: string;
    }>;
    assert.equal(messages.length, 4);
    assert.equal(messages[0]?.role, "user");
    assert.equal(messages[0]?.content, "第一轮内容");
    assert.equal(messages[2]?.content, "第二轮内容");

    const deleted = await inject(
      "DELETE",
      `/api/chat/conversations/${conversationId}`,
    );
    assert.equal(deleted.statusCode, 200);
    assert.deepEqual(deleted.json().data, { deleted: true });

    const missing = await inject(
      "GET",
      `/api/chat/conversations/${conversationId}`,
    );
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.json().error.code, "CHAT_CONVERSATION_NOT_FOUND");
  });

  test("非法 body / 未知字段 400 VALIDATION_ERROR", async () => {
    const created = await inject("POST", "/api/chat/conversations", {});
    const conversationId = created.json().data.id as string;

    const unknownCreate = await inject("POST", "/api/chat/conversations", {
      title: "x",
    });
    assert.equal(unknownCreate.statusCode, 400);
    assert.equal(unknownCreate.json().error.code, "VALIDATION_ERROR");

    const badSend = await inject(
      "POST",
      `/api/chat/conversations/${conversationId}/messages`,
      { content: "ok", clientRequestId: "bad id", extra: 1 },
    );
    assert.equal(badSend.statusCode, 400);
    assert.equal(badSend.json().error.code, "VALIDATION_ERROR");

    const emptySend = await inject(
      "POST",
      `/api/chat/conversations/${conversationId}/messages`,
      { content: "   ", clientRequestId: "req_ok" },
    );
    assert.equal(emptySend.statusCode, 400);
    assert.equal(emptySend.json().error.code, "VALIDATION_ERROR");
  });

  test("stop 后原 POST messages 得 409 CHAT_GENERATION_STOPPED", async () => {
    const { promise, resolve } = Promise.withResolvers<string>();
    const { promise: started, resolve: markStarted } =
      Promise.withResolvers<void>();
    await rebuildWithAdapter(() => ({
      chat: async ({ signal }) => {
        markStarted();
        signal?.addEventListener("abort", () => undefined);
        return promise;
      },
      listModels: async () => [{ id: "mock" }],
    }));

    const created = await inject("POST", "/api/chat/conversations", {});
    const conversationId = created.json().data.id as string;
    const sendPromise = inject(
      "POST",
      `/api/chat/conversations/${conversationId}/messages`,
      { content: "请停止回复", clientRequestId: "req_stop_live" },
    );
    await started;

    const stopped = await inject(
      "POST",
      `/api/chat/conversations/${conversationId}/generations/req_stop_live/stop`,
    );
    assert.equal(stopped.statusCode, 200);
    assert.deepEqual(stopped.json().data, { stopped: true });

    resolve("迟到文本");
    const sendResult = await sendPromise;
    assert.equal(sendResult.statusCode, 409);
    assert.equal(sendResult.json().error.code, "CHAT_GENERATION_STOPPED");

    const row = getDb()
      .prepare(
        `SELECT status, content FROM chat_messages
         WHERE client_request_id = ?`,
      )
      .get("req_stop_live") as { status: string; content: string | null };
    assert.equal(row.status, "stopped");
    assert.equal(row.content, null);
  });

  test("stop 已 completed → 409 NOT_ACTIVE", async () => {
    const created = await inject("POST", "/api/chat/conversations", {});
    const conversationId = created.json().data.id as string;
    const sent = await inject(
      "POST",
      `/api/chat/conversations/${conversationId}/messages`,
      { content: "已完成", clientRequestId: "req_done" },
    );
    assert.equal(sent.statusCode, 201);

    const stopped = await inject(
      "POST",
      `/api/chat/conversations/${conversationId}/generations/req_done/stop`,
    );
    assert.equal(stopped.statusCode, 409);
    assert.equal(stopped.json().error.code, "CHAT_GENERATION_NOT_ACTIVE");
  });

  test("POST 无 body 与 body=null 均 400 VALIDATION_ERROR", async () => {
    const missingBody = await inject("POST", "/api/chat/conversations");
    assert.equal(missingBody.statusCode, 400);
    assert.equal(missingBody.json().error.code, "VALIDATION_ERROR");

    assert.ok(app);
    const nullBody = await app.inject({
      method: "POST",
      url: "/api/chat/conversations",
      headers: {
        cookie: cookieHeader,
        "content-type": "application/json",
      },
      payload: "null",
    });
    assert.equal(nullBody.statusCode, 400);
    assert.equal(nullBody.json().error.code, "VALIDATION_ERROR");
  });

  test("非法 conversationId 空路径与超长 id 返回 400 VALIDATION_ERROR", async () => {
    const emptyPath = await inject("GET", "/api/chat/conversations/");
    assert.equal(emptyPath.statusCode, 400);
    assert.equal(emptyPath.json().error.code, "VALIDATION_ERROR");

    const tooLongId = "c".repeat(129);
    const tooLong = await inject(
      "GET",
      `/api/chat/conversations/${tooLongId}`,
    );
    assert.equal(tooLong.statusCode, 400);
    assert.equal(tooLong.json().error.code, "VALIDATION_ERROR");
  });

  test("未登录 GET /api/chat/models → 401", async () => {
    const response = await inject("GET", "/api/chat/models", undefined, false);
    assert.equal(response.statusCode, 401);
    const payload = response.json();
    assert.equal(payload.ok, false);
    assert.equal(payload.error.code, "UNAUTHORIZED");
    assert.equal(payload.error.message, "未登录或登录已过期。");
  });

  test("登录后 GET /api/chat/models Mock → 200 含 mock", async () => {
    const response = await inject("GET", "/api/chat/models");
    assert.equal(response.statusCode, 200);
    const payload = response.json();
    assert.equal(payload.ok, true);
    assert.ok(Array.isArray(payload.data.models));
    assert.ok(
      payload.data.models.some((item: { id: string }) => item.id === "mock"),
    );
  });

  test("旧发送 body 无 model 仍 201", async () => {
    const created = await inject("POST", "/api/chat/conversations", {});
    const conversationId = created.json().data.id as string;
    const response = await inject(
      "POST",
      `/api/chat/conversations/${conversationId}/messages`,
      { content: "无模型字段", clientRequestId: "req_no_model" },
    );
    assert.equal(response.statusCode, 201);
    assert.equal(response.json().data.assistantMessage.status, "completed");
  });

  test("登录后 send 非法 model → 400 模型不可用", async () => {
    const created = await inject("POST", "/api/chat/conversations", {});
    const conversationId = created.json().data.id as string;
    const response = await inject(
      "POST",
      `/api/chat/conversations/${conversationId}/messages`,
      {
        content: "非法模型",
        clientRequestId: "req_bad_model",
        model: "unknown-model",
      },
    );
    assert.equal(response.statusCode, 400);
    const payload = response.json();
    assert.equal(payload.ok, false);
    assert.equal(payload.error.code, "VALIDATION_ERROR");
    assert.equal(payload.error.message, "模型不可用。");
  });

  test("注入 list gpt-test-a 后 send 带该 model → 201", async () => {
    let seenModel: string | undefined;
    await rebuildWithAdapter(() => ({
      chat: async ({ model }) => {
        seenModel = model;
        return "路由指定模型回复";
      },
      listModels: async () => [{ id: "gpt-test-a" }],
    }));

    const created = await inject("POST", "/api/chat/conversations", {});
    const conversationId = created.json().data.id as string;
    const response = await inject(
      "POST",
      `/api/chat/conversations/${conversationId}/messages`,
      {
        content: "指定模型",
        clientRequestId: "req_model_a",
        model: "gpt-test-a",
      },
    );
    assert.equal(response.statusCode, 201);
    assert.equal(response.json().data.assistantMessage.status, "completed");
    assert.equal(seenModel, "gpt-test-a");
  });

});
