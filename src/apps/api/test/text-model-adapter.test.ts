import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  DoubaoTextModelAdapter,
  MockTextModelAdapter,
  createTextModelAdapter,
  resolveChatCompletionsUrl,
  stripModelFence,
  DEFAULT_DOUBAO_CHAT_URL,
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
});
