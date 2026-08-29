import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  DoubaoTextModelAdapter,
  MockTextModelAdapter,
  createTextModelAdapter,
  resolveChatCompletionsUrl,
  resolveModelsUrl,
  stripModelFence,
  DEFAULT_DOUBAO_CHAT_URL,
  DEFAULT_DOUBAO_MODELS_URL,
} from "../src/adapters/text-model/index.js";

describe("Doubao text model adapter", () => {
  test("测试进程工厂保持 Mock，不打真实网络", () => {
    assert.equal(createTextModelAdapter() instanceof MockTextModelAdapter, true);
  });

  test("补全 chat completions URL 并去掉 json 围栏", () => {
    assert.equal(resolveChatCompletionsUrl("https://ark.cn-beijing.volces.com/api/v3"), `${DEFAULT_DOUBAO_CHAT_URL}`);
    assert.equal(resolveChatCompletionsUrl(DEFAULT_DOUBAO_CHAT_URL), DEFAULT_DOUBAO_CHAT_URL);
    assert.equal(stripModelFence("```json\n{\"a\":1}\n```"), "{\"a\":1}");
    assert.equal(
      stripModelFence("整理如下：\n```json\n{\"ok\":true}\n```"),
      "{\"ok\":true}",
    );
  });

  test("Doubao adapter 用 Bearer 调用且错误信息不含密钥", async () => {
    const secret = "sk-test-should-not-leak";
    let seenAuth = "";
    let seenUrl = "";
    const adapter = new DoubaoTextModelAdapter({
      apiKey: secret,
      endpoint: "https://ark.cn-beijing.volces.com/api/v3",
      model: "ep_test",
      fetchImpl: async (url, init) => {
        seenUrl = String(url);
        const headers = init?.headers as Record<string, string>;
        seenAuth = headers.Authorization;
        return new Response(JSON.stringify({ choices: [{ message: { content: "```json\n{\"ok\":true}\n```" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    const text = await adapter.complete({ systemPrompt: "sys", userMessage: "转写文本：测试学生甲今天课堂上主动完成了任务" });
    assert.equal(seenUrl, DEFAULT_DOUBAO_CHAT_URL);
    assert.equal(seenAuth, `Bearer ${secret}`);
    assert.equal(text, "{\"ok\":true}");
  });

  test("HTTP 失败不把密钥写进错误消息", async () => {
    const secret = "sk-test-should-not-leak";
    const adapter = new DoubaoTextModelAdapter({
      apiKey: secret,
      endpoint: DEFAULT_DOUBAO_CHAT_URL,
      model: "ep_test",
      fetchImpl: async () => new Response("nope", { status: 401 }),
    });
    await assert.rejects(
      () => adapter.complete({ systemPrompt: "s", userMessage: "u" }),
      (error: unknown) => error instanceof Error && error.message === "文本模型请求失败。" && !error.message.includes(secret),
    );
  });

  test("Mock 在调用前 abort 时失败", async () => {
    const adapter = new MockTextModelAdapter();
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () => adapter.complete({ systemPrompt: "s", userMessage: "u", signal: controller.signal }),
      (error: unknown) => error instanceof Error && error.name === "AbortError",
    );
  });

  test("Doubao 把同一 signal 传给 fetch", async () => {
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    const adapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: DEFAULT_DOUBAO_CHAT_URL,
      model: "ep_test",
      fetchImpl: async (_url, init) => {
        seen = init?.signal as AbortSignal;
        return new Response(JSON.stringify({ choices: [{ message: { content: "{\"ok\":true}" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    await adapter.complete({ systemPrompt: "s", userMessage: "u", signal: controller.signal });
    assert.equal(seen, controller.signal);
  });

  test("complete 请求 body 仍带 json_object response_format", async () => {
    let body: Record<string, unknown> | undefined;
    const adapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: "https://ark.cn-beijing.volces.com/api/v3",
      model: "ep_test",
      fetchImpl: async (_url, init) => {
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ choices: [{ message: { content: "{\"ok\":true}" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    await adapter.complete({ systemPrompt: "s", userMessage: "u" });
    assert.deepEqual(body?.response_format, { type: "json_object" });
    const messages = body?.messages as Array<{ role: string; content: unknown }>;
    assert.equal(typeof messages[1]?.content, "string");
  });

  test("complete 有图时 user content 为 image_url 且仍 json_object", async () => {
    let body: Record<string, unknown> | undefined;
    const adapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: "https://ark.cn-beijing.volces.com/api/v3",
      model: "ep_test",
      fetchImpl: async (_url, init) => {
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ choices: [{ message: { content: "{\"students\":[]}" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    await adapter.complete({
      systemPrompt: "s",
      userMessage: "从图里抽名单",
      images: [{ contentType: "image/png", dataBase64: "AAAA" }],
    });
    assert.deepEqual(body?.response_format, { type: "json_object" });
    const messages = body?.messages as Array<{ content: unknown }>;
    assert.equal(Array.isArray(messages[1]?.content), true);
  });

  test("chat 请求 body 不含 response_format 且 messages 原样发送", async () => {
    const messages = [
      { role: "system" as const, content: "你是助手" },
      { role: "user" as const, content: "你好\n第二行" },
      { role: "assistant" as const, content: "收到" },
      { role: "user" as const, content: "继续" },
    ];
    let seenUrl = "";
    let body: Record<string, unknown> | undefined;
    const adapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: "https://ark.cn-beijing.volces.com/api/v3",
      model: "ep_test",
      fetchImpl: async (url, init) => {
        seenUrl = String(url);
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ choices: [{ message: { content: "  纯文本回复  " } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    const text = await adapter.chat({ messages, temperature: 0.5, maxTokens: 128 });
    assert.equal(seenUrl, DEFAULT_DOUBAO_CHAT_URL);
    assert.equal(text, "纯文本回复");
    assert.equal("response_format" in (body ?? {}), false);
    assert.equal(JSON.stringify(body).includes("json_object"), false);
    assert.deepEqual(body?.messages, messages);
    assert.equal(body?.temperature, 0.5);
    assert.equal(body?.max_tokens, 128);
    assert.equal(body?.model, "ep_test");
  });

  test("chat 未传 maxTokens 时 body 不含 max_tokens", async () => {
    let body: Record<string, unknown> | undefined;
    const adapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: DEFAULT_DOUBAO_CHAT_URL,
      model: "ep_test",
      fetchImpl: async (_url, init) => {
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    await adapter.chat({ messages: [{ role: "user", content: "hi" }] });
    assert.equal("max_tokens" in (body ?? {}), false);
    assert.equal(body?.temperature, 0.4);
  });

  test("chat 把同一 signal 传给 fetch", async () => {
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    const adapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: DEFAULT_DOUBAO_CHAT_URL,
      model: "ep_test",
      fetchImpl: async (_url, init) => {
        seen = init?.signal as AbortSignal;
        return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    await adapter.chat({ messages: [{ role: "user", content: "hi" }], signal: controller.signal });
    assert.equal(seen, controller.signal);
  });

  test("Mock chat 在调用前 abort 时失败", async () => {
    const adapter = new MockTextModelAdapter();
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () => adapter.chat({ messages: [{ role: "user", content: "hi" }], signal: controller.signal }),
      (error: unknown) => error instanceof Error && error.name === "AbortError",
    );
  });

  test("Doubao chat 预 abort 失败", async () => {
    const controller = new AbortController();
    controller.abort();
    const adapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: DEFAULT_DOUBAO_CHAT_URL,
      model: "ep_test",
      fetchImpl: async (_url, init) => {
        if (init?.signal?.aborted) {
          throw init.signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
        }
        return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    await assert.rejects(
      () => adapter.chat({ messages: [{ role: "user", content: "hi" }], signal: controller.signal }),
      (error: unknown) => error instanceof Error && error.name === "AbortError",
    );
  });

  test("chat HTTP 401 错误消息不含密钥", async () => {
    const secret = "sk-test-should-not-leak";
    const adapter = new DoubaoTextModelAdapter({
      apiKey: secret,
      endpoint: DEFAULT_DOUBAO_CHAT_URL,
      model: "ep_test",
      fetchImpl: async () => new Response("nope", { status: 401 }),
    });
    await assert.rejects(
      () => adapter.chat({ messages: [{ role: "user", content: "hi" }] }),
      (error: unknown) => error instanceof Error && error.message === "文本模型请求失败。" && !error.message.includes(secret),
    );
  });

  test("chat 空 content 与无效 payload 失败", async () => {
    const emptyAdapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: DEFAULT_DOUBAO_CHAT_URL,
      model: "ep_test",
      fetchImpl: async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: "   " } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    });
    await assert.rejects(
      () => emptyAdapter.chat({ messages: [{ role: "user", content: "hi" }] }),
      (error: unknown) => error instanceof Error && error.message === "文本模型返回为空。",
    );

    const invalidAdapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: DEFAULT_DOUBAO_CHAT_URL,
      model: "ep_test",
      fetchImpl: async () =>
        new Response(JSON.stringify({ not: "choices" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    });
    await assert.rejects(
      () => invalidAdapter.chat({ messages: [{ role: "user", content: "hi" }] }),
      (error: unknown) => error instanceof Error && error.message === "文本模型返回格式无效。",
    );

    const nonStringAdapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: DEFAULT_DOUBAO_CHAT_URL,
      model: "ep_test",
      fetchImpl: async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: 123 } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    });
    await assert.rejects(
      () => nonStringAdapter.chat({ messages: [{ role: "user", content: "hi" }] }),
      (error: unknown) => error instanceof Error && error.message === "文本模型返回为空。",
    );
  });

  test("Mock chat 按最后一条 user 返回稳定短句并截断 40 字", async () => {
    const adapter = new MockTextModelAdapter();
    assert.equal(await adapter.chat({ messages: [{ role: "system", content: "sys" }] }), "模拟回复：已收到。");
    assert.equal(
      await adapter.chat({
        messages: [
          { role: "user", content: "旧消息" },
          { role: "assistant", content: "旧回复" },
          { role: "user", content: "你好\n第二行" },
        ],
      }),
      "模拟回复：已收到“你好\n第二行”。",
    );
    const long = "一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十";
    assert.equal(long.length, 40);
    const longer = `${long}超出`;
    assert.equal(
      await adapter.chat({ messages: [{ role: "user", content: longer }] }),
      `模拟回复：已收到“${long}”。`,
    );
  });

  test("chat 不调用 stripModelFence", async () => {
    const adapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: DEFAULT_DOUBAO_CHAT_URL,
      model: "ep_test",
      fetchImpl: async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: "```json\n{\"a\":1}\n```" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    });
    const text = await adapter.chat({ messages: [{ role: "user", content: "hi" }] });
    assert.equal(text, "```json\n{\"a\":1}\n```");
  });

  test("resolveModelsUrl 替换 chat/completions 并保留 models", () => {
    assert.equal(
      resolveModelsUrl("https://example.com/v1/chat/completions"),
      "https://example.com/v1/models",
    );
    assert.equal(
      resolveModelsUrl("https://example.com/v1/models"),
      "https://example.com/v1/models",
    );
    assert.equal(resolveModelsUrl(""), DEFAULT_DOUBAO_MODELS_URL);
    assert.equal(resolveModelsUrl("   "), DEFAULT_DOUBAO_MODELS_URL);
    assert.equal(
      resolveModelsUrl("https://ark.cn-beijing.volces.com/api/v3"),
      DEFAULT_DOUBAO_MODELS_URL,
    );
    assert.equal(
      resolveModelsUrl("https://example.com/v1/chat/completions/"),
      "https://example.com/v1/models",
    );
    assert.equal(resolveModelsUrl("https://example.com/v1/chat/completions").includes("/chat/completions/models"), false);
  });

  test("listModels 解析 data id、去重并前置默认模型", async () => {
    let seenUrl = "";
    let seenAuth = "";
    let seenAccept = "";
    const adapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: "https://example.com/v1/chat/completions",
      model: "gpt-default",
      fetchImpl: async (url, init) => {
        seenUrl = String(url);
        const headers = init?.headers as Record<string, string>;
        seenAuth = headers.Authorization;
        seenAccept = headers.Accept;
        assert.equal(init?.method, "GET");
        return new Response(
          JSON.stringify({
            data: [
              { id: "gpt-test-a" },
              { id: "gpt-test-b" },
              { id: "gpt-test-a" },
              { id: 123 },
              { name: "no-id" },
            ],
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        );
      },
    });
    const models = await adapter.listModels();
    assert.equal(seenUrl, "https://example.com/v1/models");
    assert.equal(seenAuth, "Bearer sk-test-should-not-leak");
    assert.equal(seenAccept, "application/json");
    assert.deepEqual(models, [
      { id: "gpt-default" },
      { id: "gpt-test-a" },
      { id: "gpt-test-b" },
    ]);
  });

  test("listModels HTTP 失败错误信息不含密钥", async () => {
    const secret = "sk-test-should-not-leak";
    const adapter = new DoubaoTextModelAdapter({
      apiKey: secret,
      endpoint: DEFAULT_DOUBAO_CHAT_URL,
      model: "ep_test",
      fetchImpl: async () => new Response("secret-in-body", { status: 401 }),
    });
    await assert.rejects(
      () => adapter.listModels(),
      (error: unknown) =>
        error instanceof Error &&
        error.message === "文本模型请求失败。" &&
        !error.message.includes(secret) &&
        !error.message.includes("secret-in-body"),
    );
  });

  test("Mock listModels 不 fetch 并返回 mock", async () => {
    let fetched = false;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      fetched = true;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    try {
      const adapter = new MockTextModelAdapter();
      assert.deepEqual(await adapter.listModels(), [{ id: "mock" }]);
      assert.equal(fetched, false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("chat 可选 model 覆盖请求 body.model", async () => {
    let body: Record<string, unknown> | undefined;
    const adapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: DEFAULT_DOUBAO_CHAT_URL,
      model: "ep_test",
      fetchImpl: async (_url, init) => {
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    await adapter.chat({
      messages: [{ role: "user", content: "hi" }],
      model: "gpt-test-a",
    });
    assert.equal(body?.model, "gpt-test-a");
  });

  test("chat 无 model 时 body.model 为构造器值", async () => {
    let body: Record<string, unknown> | undefined;
    const adapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: DEFAULT_DOUBAO_CHAT_URL,
      model: "ep_constructor",
      fetchImpl: async (_url, init) => {
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    await adapter.chat({ messages: [{ role: "user", content: "hi" }] });
    assert.equal(body?.model, "ep_constructor");
  });

  test("complete 仍带 json_object 且 model 为构造器值", async () => {
    let body: Record<string, unknown> | undefined;
    const adapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: DEFAULT_DOUBAO_CHAT_URL,
      model: "ep_constructor",
      fetchImpl: async (_url, init) => {
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ choices: [{ message: { content: "{\"ok\":true}" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    await adapter.complete({ systemPrompt: "s", userMessage: "u" });
    assert.deepEqual(body?.response_format, { type: "json_object" });
    assert.equal(body?.model, "ep_constructor");
  });

  test("chat 有图时 content 为 image_url 数组，无图仍为 string", async () => {
    let withImage: Record<string, unknown> | undefined;
    let withoutImage: Record<string, unknown> | undefined;
    const adapter = new DoubaoTextModelAdapter({
      apiKey: "sk-test-should-not-leak",
      endpoint: DEFAULT_DOUBAO_CHAT_URL,
      model: "ep_constructor",
      fetchImpl: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (withImage === undefined) withImage = parsed;
        else withoutImage = parsed;
        return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    await adapter.chat({
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "看图" },
            { type: "image_url", image_url: { url: "https://cdn.test.example/x.png" } },
          ],
        },
      ],
    });
    await adapter.chat({
      messages: [{ role: "user", content: "纯文字" }],
    });
    const imageMessages = withImage?.messages as Array<{ content: unknown }>;
    assert.equal(Array.isArray(imageMessages[0]?.content), true);
    assert.equal("response_format" in (withImage ?? {}), false);
    const textMessages = withoutImage?.messages as Array<{ content: unknown }>;
    assert.equal(textMessages[0]?.content, "纯文字");
  });
});
