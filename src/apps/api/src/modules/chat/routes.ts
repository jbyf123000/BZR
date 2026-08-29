import type { FastifyInstance } from "fastify";
import {
  parseChatCreateConversationRequest,
  parseChatRetryMessageRequest,
  parseChatSendMessageRequest,
  SchemaValidationError,
} from "@bzr/shared";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import {
  ChatServiceError,
  createChatService,
  type ChatService,
} from "./service.js";

interface ChatRouteOptions {
  createAdapter?: () => {
    chat: (input: {
      messages: Array<{
        role: "system" | "user" | "assistant";
        content: string;
      }>;
      temperature?: number;
      maxTokens?: number;
      model?: string;
      signal?: AbortSignal;
    }) => Promise<string>;
    listModels(): Promise<Array<{ id: string }>>;
  };
  timeoutMs?: number;
}

function isPathId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128;
}

function mapChatError(error: unknown) {
  if (error instanceof SchemaValidationError) {
    return {
      status: 400,
      body: fail("VALIDATION_ERROR", error.message),
    };
  }
  if (error instanceof ChatServiceError) {
    return {
      status: error.statusCode,
      body: fail(error.code, error.message),
    };
  }
  return null;
}

export async function chatRoutes(
  app: FastifyInstance,
  options?: ChatRouteOptions,
) {
  const service: ChatService = createChatService({
    createAdapter: options?.createAdapter,
    timeoutMs: options?.timeoutMs,
  });

  app.get(
    "/api/chat/conversations",
    { preHandler: requireAuth },
    async (_req, reply) => {
      return reply.send(ok(service.listConversations()));
    },
  );

  app.get(
    "/api/chat/models",
    { preHandler: requireAuth },
    async (_req, reply) => {
      return reply.send(ok({ models: await service.listModels() }));
    },
  );

  app.post(
    "/api/chat/conversations",
    { preHandler: requireAuth },
    async (req, reply) => {
      try {
        parseChatCreateConversationRequest(req.body);
        return reply.status(201).send(ok(service.createConversation()));
      } catch (error) {
        const mapped = mapChatError(error);
        if (mapped) return reply.status(mapped.status).send(mapped.body);
        throw error;
      }
    },
  );

  app.get(
    "/api/chat/conversations/:conversationId",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { conversationId } = req.params as { conversationId?: string };
      if (!isPathId(conversationId)) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", "conversationId 无效。"));
      }
      try {
        return reply.send(ok(service.getConversation(conversationId)));
      } catch (error) {
        const mapped = mapChatError(error);
        if (mapped) return reply.status(mapped.status).send(mapped.body);
        throw error;
      }
    },
  );

  app.delete(
    "/api/chat/conversations/:conversationId",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { conversationId } = req.params as { conversationId?: string };
      if (!isPathId(conversationId)) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", "conversationId 无效。"));
      }
      try {
        return reply.send(ok(service.deleteConversation(conversationId)));
      } catch (error) {
        const mapped = mapChatError(error);
        if (mapped) return reply.status(mapped.status).send(mapped.body);
        throw error;
      }
    },
  );

  app.post(
    "/api/chat/conversations/:conversationId/messages",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { conversationId } = req.params as { conversationId?: string };
      if (!isPathId(conversationId)) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", "conversationId 无效。"));
      }
      try {
        const body = parseChatSendMessageRequest(req.body);
        const result = await service.sendMessage(conversationId, body);
        return reply.status(201).send(ok(result));
      } catch (error) {
        const mapped = mapChatError(error);
        if (mapped) return reply.status(mapped.status).send(mapped.body);
        throw error;
      }
    },
  );

  app.post(
    "/api/chat/conversations/:conversationId/messages/:messageId/retry",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { conversationId, messageId } = req.params as {
        conversationId?: string;
        messageId?: string;
      };
      if (!isPathId(conversationId)) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", "conversationId 无效。"));
      }
      if (!isPathId(messageId)) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", "messageId 无效。"));
      }
      try {
        const body = parseChatRetryMessageRequest(req.body);
        const result = await service.retryMessage(
          conversationId,
          messageId,
          body,
        );
        return reply.send(ok(result));
      } catch (error) {
        const mapped = mapChatError(error);
        if (mapped) return reply.status(mapped.status).send(mapped.body);
        throw error;
      }
    },
  );

  app.post(
    "/api/chat/conversations/:conversationId/generations/:clientRequestId/stop",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { conversationId, clientRequestId } = req.params as {
        conversationId?: string;
        clientRequestId?: string;
      };
      if (!isPathId(conversationId)) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", "conversationId 无效。"));
      }
      if (!isPathId(clientRequestId)) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", "clientRequestId 无效。"));
      }
      try {
        return reply.send(
          ok(service.stopGeneration(conversationId, clientRequestId)),
        );
      } catch (error) {
        const mapped = mapChatError(error);
        if (mapped) return reply.status(mapped.status).send(mapped.body);
        throw error;
      }
    },
  );
}
