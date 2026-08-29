import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { resetDbForTesting, getDb } from "../src/db/index.js";
import {
  ChatServiceError,
  createChatService,
} from "../src/modules/chat/service.js";


process.env.npm_lifecycle_event = "test";
beforeEach(() => {
  resetDbForTesting(":memory:");
});

afterEach(() => {
  resetDbForTesting();
});

function requestId(suffix: string): string {
  return `req_${suffix}`;
}

function withMockListModels<T extends { chat: unknown }>(adapter: T) {
  return {
    ...adapter,
    listModels: async () => [{ id: "mock" }],
  };
}

describe("chat service", () => {
  test("创建-发送两轮-读回：第二轮含第一轮 user 原文", async () => {
    const captured: Array<
      Array<{ role: string; content: string }>
    > = [];
    const service = createChatService({
      createAdapter: () => withMockListModels({
        chat: async ({ messages }) => {
          captured.push(messages.map((item) => ({ ...item })));
          const lastUser = [...messages]
            .reverse()
            .find((item) => item.role === "user");
          return `回复：${lastUser?.content ?? ""}`;
        },
      }),
    });

    const conversation = service.createConversation();
    const first = await service.sendMessage(conversation.id, {
      content: "第一轮问题原文",
      clientRequestId: requestId("round1"),
    });
    assert.equal(first.userMessage.content, "第一轮问题原文");
    assert.equal(first.assistantMessage.status, "completed");
    assert.equal(first.assistantMessage.content, "回复：第一轮问题原文");

    const second = await service.sendMessage(conversation.id, {
      content: "第二轮追问",
      clientRequestId: requestId("round2"),
    });
    assert.equal(second.assistantMessage.status, "completed");

    assert.equal(captured.length, 2);
    const secondMessages = captured[1]!;
    assert.equal(secondMessages[0]?.role, "system");
    assert.ok(
      secondMessages.some(
        (item) =>
          item.role === "user" && item.content === "第一轮问题原文",
      ),
    );
    assert.equal(secondMessages.at(-1)?.content, "第二轮追问");

    const detail = service.getConversation(conversation.id);
    assert.equal(detail.messages.length, 4);
    assert.equal(detail.messages[0]?.content, "第一轮问题原文");
    assert.equal(detail.messages[2]?.content, "第二轮追问");
  });

  test("窗口截断：超 12000 旧历史仍保留当前 user", async () => {
    const conversation = createChatService({
      createAdapter: () => withMockListModels({ chat: async () => "seed" }),
    }).createConversation();
    const now = Date.parse("2026-01-01T00:00:00.000Z");
    const db = getDb();
    const oldUser = "u".repeat(7000);
    const oldAssistant = "a".repeat(7000);
    db.prepare(
      `INSERT INTO chat_messages
       (id, conversation_id, role, content, status, client_request_id, created_at)
       VALUES (?, ?, 'user', ?, 'completed', NULL, ?)`,
    ).run(
      "msg_old_user",
      conversation.id,
      oldUser,
      new Date(now).toISOString(),
    );
    db.prepare(
      `INSERT INTO chat_messages
       (id, conversation_id, role, content, status, client_request_id, created_at)
       VALUES (?, ?, 'assistant', ?, 'completed', NULL, ?)`,
    ).run(
      "msg_old_assistant",
      conversation.id,
      oldAssistant,
      new Date(now + 1).toISOString(),
    );

    let seen: Array<{ role: string; content: string }> = [];
    const service = createChatService({
      createAdapter: () => withMockListModels({
        chat: async ({ messages }) => {
          seen = messages.map((item) => ({ ...item }));
          return "截断后回复";
        },
      }),
    });

    const current = "当前用户问题必须保留";
    await service.sendMessage(conversation.id, {
      content: current,
      clientRequestId: requestId("window"),
    });

    const nonSystem = seen.filter((item) => item.role !== "system");
    const total = nonSystem.reduce((sum, item) => sum + item.content.length, 0);
    assert.ok(total <= 12000);
    assert.equal(nonSystem.at(-1)?.content, current);
    assert.equal(
      nonSystem.some((item) => item.content === oldUser),
      false,
    );
    assert.ok(nonSystem.some((item) => item.content === oldAssistant));
  });

  test("窗口截断 break：超大较新 assistant 卡住时不保留更旧短 user", async () => {
    const conversation = createChatService({
      createAdapter: () => withMockListModels({ chat: async () => "seed" }),
    }).createConversation();
    const now = Date.parse("2026-01-01T00:00:00.000Z");
    const db = getDb();
    const shortOldUser = "短".repeat(50);
    const hugeAssistant = "A".repeat(11991);
    db.prepare(
      `INSERT INTO chat_messages
       (id, conversation_id, role, content, status, client_request_id, created_at)
       VALUES (?, ?, 'user', ?, 'completed', NULL, ?)`,
    ).run(
      "msg_short_old_user",
      conversation.id,
      shortOldUser,
      new Date(now).toISOString(),
    );
    db.prepare(
      `INSERT INTO chat_messages
       (id, conversation_id, role, content, status, client_request_id, created_at)
       VALUES (?, ?, 'assistant', ?, 'completed', NULL, ?)`,
    ).run(
      "msg_huge_assistant",
      conversation.id,
      hugeAssistant,
      new Date(now + 1).toISOString(),
    );

    let seen: Array<{ role: string; content: string }> = [];
    const service = createChatService({
      createAdapter: () => withMockListModels({
        chat: async ({ messages }) => {
          seen = messages.map((item) => ({ ...item }));
          return "break 后回复";
        },
      }),
    });

    const current = "当前用户问题必须保留";
    await service.sendMessage(conversation.id, {
      content: current,
      clientRequestId: requestId("window-break"),
    });

    const nonSystem = seen.filter((item) => item.role !== "system");
    const total = nonSystem.reduce((sum, item) => sum + item.content.length, 0);
    assert.ok(total <= 12000);
    assert.equal(nonSystem.at(-1)?.content, current);
    assert.equal(
      nonSystem.some((item) => item.content === hugeAssistant),
      false,
    );
    assert.equal(
      nonSystem.some((item) => item.content === shortOldUser),
      false,
    );
  });

  test("spy messages：不包含学生档案字段与秘密摘要", async () => {
    const db = getDb();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO classes (id, name, grade, school_year, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, ?, ?)`,
    ).run("cls_spy", "测试一班", now, now);
    db.prepare(
      `INSERT INTO students
       (id, class_id, name, gender, student_no, aliases_json, notes, created_at, updated_at)
       VALUES (?, ?, ?, NULL, NULL, '[]', ?, ?, ?)`,
    ).run(
      "stu_spy",
      "cls_spy",
      "虚构学生甲",
      "秘密备注不可外泄",
      now,
      now,
    );
    db.prepare(
      `INSERT INTO records
       (id, type, occurred_at, title, summary, details, involved_people_json, teacher_action, follow_up, source, raw_transcript, normalized_text, ai_structured_json, confirmed_by_teacher, voice_session_id, created_at, updated_at)
       VALUES (?, '学习情况', ?, '课堂表现', '秘密摘要不可外泄', NULL, '[]', NULL, NULL, 'manual', NULL, NULL, NULL, 1, NULL, ?, ?)`,
    ).run("rec_spy", now, now, now);

    let payload = "";
    const service = createChatService({
      createAdapter: () => withMockListModels({
        chat: async ({ messages }) => {
          payload = JSON.stringify(messages);
          return "通用回复";
        },
      }),
    });
    const conversation = service.createConversation();
    await service.sendMessage(conversation.id, {
      content: "请给一个课堂组织建议",
      clientRequestId: requestId("spy"),
    });

    assert.equal(payload.includes("虚构学生甲"), false);
    assert.equal(payload.includes("秘密摘要不可外泄"), false);
    assert.equal(payload.includes("秘密备注不可外泄"), false);
    assert.equal(payload.includes("student_id"), false);
    assert.equal(payload.includes("class_id"), false);
    assert.equal(payload.includes("stu_spy"), false);
    assert.equal(payload.includes("rec_spy"), false);
  });

  test("Mock 默认 adapter 不读 DB 可完成一轮", async () => {
    const service = createChatService();
    const conversation = service.createConversation();
    const result = await service.sendMessage(conversation.id, {
      content: "通用课堂建议",
      clientRequestId: requestId("mock"),
    });
    assert.equal(result.assistantMessage.status, "completed");
    assert.ok((result.assistantMessage.content ?? "").includes("模拟回复"));
  });

  test("失败：user 保留，assistant failed content null", async () => {
    const service = createChatService({
      createAdapter: () => withMockListModels({
        chat: async () => {
          throw new Error("upstream failed");
        },
      }),
    });
    const conversation = service.createConversation();
    await assert.rejects(
      () =>
        service.sendMessage(conversation.id, {
          content: "这次会失败",
          clientRequestId: requestId("fail"),
        }),
      (error: unknown) =>
        error instanceof ChatServiceError &&
        error.code === "CHAT_GENERATION_FAILED",
    );

    const detail = service.getConversation(conversation.id);
    assert.equal(detail.messages.length, 2);
    assert.equal(detail.messages[0]?.role, "user");
    assert.equal(detail.messages[0]?.content, "这次会失败");
    assert.equal(detail.messages[1]?.role, "assistant");
    assert.equal(detail.messages[1]?.status, "failed");
    assert.equal(detail.messages[1]?.content, null);
  });

  test("timeoutMs=30 注入超时", async () => {
    const service = createChatService({
      timeoutMs: 30,
      createAdapter: () => withMockListModels({
        chat: async ({ signal }) => {
          const { promise, reject } = Promise.withResolvers<string>();
          signal?.addEventListener("abort", () => {
            reject(
              signal.reason ??
                new DOMException("The operation was aborted.", "AbortError"),
            );
          });
          return promise;
        },
      }),
    });
    const conversation = service.createConversation();
    await assert.rejects(
      () =>
        service.sendMessage(conversation.id, {
          content: "超时请求",
          clientRequestId: requestId("timeout"),
        }),
      (error: unknown) =>
        error instanceof ChatServiceError &&
        error.code === "CHAT_GENERATION_TIMEOUT",
    );
    const detail = service.getConversation(conversation.id);
    assert.equal(detail.messages[1]?.status, "failed");
    assert.equal(detail.messages[1]?.content, null);
  });

  test("同会话第二 send 在 generating 时 IN_PROGRESS", async () => {
    const { promise: firstPromise, resolve: resolveFirst } =
      Promise.withResolvers<string>();
    const { promise: started, resolve: markStarted } =
      Promise.withResolvers<void>();
    const service = createChatService({
      createAdapter: () => withMockListModels({
        chat: async () => {
          markStarted();
          return firstPromise;
        },
      }),
    });
    const conversation = service.createConversation();
    const pending = service.sendMessage(conversation.id, {
      content: "进行中",
      clientRequestId: requestId("progress1"),
    });
    await started;

    await assert.rejects(
      () =>
        service.sendMessage(conversation.id, {
          content: "并发第二发",
          clientRequestId: requestId("progress2"),
        }),
      (error: unknown) =>
        error instanceof ChatServiceError &&
        error.code === "CHAT_GENERATION_IN_PROGRESS",
    );

    resolveFirst("完成");
    const result = await pending;
    assert.equal(result.assistantMessage.status, "completed");
  });

  test("retry 非 failed → MESSAGE_NOT_FOUND", async () => {
    const service = createChatService({
      createAdapter: () => withMockListModels({
        chat: async () => "正常回复",
      }),
    });
    const conversation = service.createConversation();
    const sent = await service.sendMessage(conversation.id, {
      content: "可完成消息",
      clientRequestId: requestId("retry-base"),
    });

    await assert.rejects(
      () =>
        service.retryMessage(conversation.id, sent.assistantMessage.id, {
          clientRequestId: requestId("retry-bad"),
        }),
      (error: unknown) =>
        error instanceof ChatServiceError &&
        error.code === "CHAT_MESSAGE_NOT_FOUND",
    );
  });

  test("真实 deferred adapter：stop 后迟到 resolve 仍 stopped/null", async () => {
    const { promise: deferred, resolve: resolveChat } =
      Promise.withResolvers<string>();
    const { promise: started, resolve: markStarted } =
      Promise.withResolvers<void>();
    let sawAbort = false;
    const service = createChatService({
      createAdapter: () => withMockListModels({
        chat: async ({ signal }) => {
          markStarted();
          signal?.addEventListener("abort", () => {
            sawAbort = true;
          });
          return deferred;
        },
      }),
    });
    const conversation = service.createConversation();
    const clientRequestId = requestId("stop-late");
    const pending = service.sendMessage(conversation.id, {
      content: "请停止",
      clientRequestId,
    });
    await started;

    const stopResult = service.stopGeneration(conversation.id, clientRequestId);
    assert.deepEqual(stopResult, { stopped: true });
    assert.equal(sawAbort, true);

    resolveChat("迟到文本");
    await assert.rejects(
      () => pending,
      (error: unknown) =>
        error instanceof ChatServiceError &&
        error.code === "CHAT_GENERATION_STOPPED",
    );

    const detail = service.getConversation(conversation.id);
    assert.equal(detail.messages.length, 2);
    assert.equal(detail.messages[1]?.status, "stopped");
    assert.equal(detail.messages[1]?.content, null);
    assert.equal(
      detail.messages.some((item) => item.content === "迟到文本"),
      false,
    );
  });

  test("delete 生成中：迟到 resolve 不得重建会话/消息", async () => {
    const { promise: deferred, resolve: resolveChat } =
      Promise.withResolvers<string>();
    const { promise: started, resolve: markStarted } =
      Promise.withResolvers<void>();
    const service = createChatService({
      createAdapter: () => withMockListModels({
        chat: async () => {
          markStarted();
          return deferred;
        },
      }),
    });
    const conversation = service.createConversation();
    const pending = service.sendMessage(conversation.id, {
      content: "删除中生成",
      clientRequestId: requestId("delete-late"),
    });
    await started;

    assert.deepEqual(service.deleteConversation(conversation.id), {
      deleted: true,
    });

    resolveChat("删除后迟到文本");
    await assert.rejects(() => pending, ChatServiceError);

    assert.throws(
      () => service.getConversation(conversation.id),
      (error: unknown) =>
        error instanceof ChatServiceError &&
        error.code === "CHAT_CONVERSATION_NOT_FOUND",
    );

    const rows = getDb()
      .prepare("SELECT COUNT(*) AS count FROM chat_messages")
      .get() as { count: number };
    assert.equal(rows.count, 0);
    const conversations = getDb()
      .prepare("SELECT COUNT(*) AS count FROM chat_conversations")
      .get() as { count: number };
    assert.equal(conversations.count, 0);
  });

  test("同毫秒连发两轮：messages 严格按 user1/assistant1/user2/assistant2", async () => {
    const fixed = Date.parse("2026-08-01T12:00:00.000Z");
    const originalNow = Date.now;
    Date.now = () => fixed;
    try {
      const service = createChatService({
        createAdapter: () => withMockListModels({
          chat: async ({ messages }) => {
            const lastUser = [...messages]
              .reverse()
              .find((item) => item.role === "user");
            return `回复：${lastUser?.content ?? ""}`;
          },
        }),
      });
      const conversation = service.createConversation();
      await service.sendMessage(conversation.id, {
        content: "第一轮",
        clientRequestId: requestId("mono1"),
      });
      await service.sendMessage(conversation.id, {
        content: "第二轮",
        clientRequestId: requestId("mono2"),
      });

      const detail = service.getConversation(conversation.id);
      assert.equal(detail.messages.length, 4);
      assert.deepEqual(
        detail.messages.map((item) => item.role),
        ["user", "assistant", "user", "assistant"],
      );
      assert.equal(detail.messages[0]?.content, "第一轮");
      assert.equal(detail.messages[2]?.content, "第二轮");

      const createdAts = detail.messages.map((item) =>
        Date.parse(item.createdAt),
      );
      for (let i = 1; i < createdAts.length; i += 1) {
        assert.ok(
          createdAts[i]! > createdAts[i - 1]!,
          `createdAt must increase at index ${i}`,
        );
      }
    } finally {
      Date.now = originalNow;
    }
  });

  test("空模型回复：CHAT_GENERATION_FAILED，user 保留 assistant failed", async () => {
    const service = createChatService({
      createAdapter: () => withMockListModels({
        chat: async () => "",
      }),
    });
    const conversation = service.createConversation();
    await assert.rejects(
      () =>
        service.sendMessage(conversation.id, {
          content: "空回复请求",
          clientRequestId: requestId("empty"),
        }),
      (error: unknown) =>
        error instanceof ChatServiceError &&
        error.code === "CHAT_GENERATION_FAILED",
    );

    const detail = service.getConversation(conversation.id);
    assert.equal(detail.messages.length, 2);
    assert.equal(detail.messages[0]?.role, "user");
    assert.equal(detail.messages[0]?.content, "空回复请求");
    assert.equal(detail.messages[1]?.role, "assistant");
    assert.equal(detail.messages[1]?.status, "failed");
    assert.equal(detail.messages[1]?.content, null);
  });

  test("send 指定 model：chat 收到该 id", async () => {
    let seenModel: string | undefined;
    const service = createChatService({
      createAdapter: () => ({
        chat: async ({ model }) => {
          seenModel = model;
          return "指定模型回复";
        },
        listModels: async () => [{ id: "gpt-test-a" }],
      }),
    });
    const conversation = service.createConversation();
    const result = await service.sendMessage(conversation.id, {
      content: "指定模型问题",
      clientRequestId: requestId("model-a"),
      model: "gpt-test-a",
    });
    assert.equal(result.assistantMessage.status, "completed");
    assert.equal(seenModel, "gpt-test-a");
  });

  test("省略 model：chat 收到默认 mock", async () => {
    let seenModel: string | undefined;
    const service = createChatService({
      createAdapter: () =>
        withMockListModels({
          chat: async ({ model }) => {
            seenModel = model;
            return "默认模型回复";
          },
        }),
    });
    const conversation = service.createConversation();
    await service.sendMessage(conversation.id, {
      content: "默认模型问题",
      clientRequestId: requestId("model-default"),
    });
    assert.equal(seenModel, "mock");
  });

  test("未知 model：VALIDATION_ERROR 400 模型不可用", async () => {
    const service = createChatService({
      createAdapter: () =>
        withMockListModels({
          chat: async () => "不应调用",
        }),
    });
    const conversation = service.createConversation();
    await assert.rejects(
      () =>
        service.sendMessage(conversation.id, {
          content: "非法模型",
          clientRequestId: requestId("model-bad"),
          model: "unknown-model",
        }),
      (error: unknown) =>
        error instanceof ChatServiceError &&
        error.code === "VALIDATION_ERROR" &&
        error.statusCode === 400 &&
        error.message === "模型不可用。",
    );
  });

  test("listModels 抛错时仍返回默认 mock", async () => {
    const service = createChatService({
      createAdapter: () => ({
        chat: async () => "unused",
        listModels: async () => {
          throw new Error("upstream models failed");
        },
      }),
    });
    assert.deepEqual(await service.listModels(), [{ id: "mock" }]);
  });

});
