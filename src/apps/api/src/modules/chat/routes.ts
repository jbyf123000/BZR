import type { FastifyInstance } from "fastify";
import {
  parseChatCreateConversationRequest,
  parseChatRetryMessageRequest,
  parseChatSendMessageRequest,
  SchemaValidationError,
} from "@bzr/shared";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import type { ChatModelContent } from "../../adapters/text-model/index.js";
import type { ChatObjectStore } from "../../adapters/s3/index.js";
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
        content: ChatModelContent;
      }>;
      temperature?: number;
      maxTokens?: number;
      model?: string;
      signal?: AbortSignal;
    }) => Promise<string>;
    listModels(): Promise<Array<{ id: string }>>;
  };
  timeoutMs?: number;
  objectStore?: ChatObjectStore;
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

function parseMultipartFile(
  buffer: Buffer,
  contentTypeHeader: string,
): { body: Buffer; contentType: string } {
  const boundaryMatch = /boundary\s*=\s*("?)([^";]+)\1/i.exec(contentTypeHeader);
  if (!boundaryMatch) {
    throw new ChatServiceError("VALIDATION_ERROR", "仅支持 JPEG、PNG 或 WebP 图片。", 400);
  }
  const boundary = boundaryMatch[2]!;
  const delim = Buffer.from(`--${boundary}`);
  const parts: Buffer[] = [];
  let start = buffer.indexOf(delim);
  if (start < 0) {
    throw new ChatServiceError("VALIDATION_ERROR", "仅支持 JPEG、PNG 或 WebP 图片。", 400);
  }
  start += delim.length;
  while (start < buffer.length) {
    if (buffer.subarray(start, start + 2).toString() === "--") break;
    if (buffer.subarray(start, start + 2).toString() === "\r\n") start += 2;
    const next = buffer.indexOf(delim, start);
    if (next < 0) break;
    let part = buffer.subarray(start, next);
    if (part.length >= 2 && part.subarray(part.length - 2).toString() === "\r\n") {
      part = part.subarray(0, part.length - 2);
    }
    parts.push(part);
    start = next + delim.length;
  }

  for (const part of parts) {
    const headerEnd = part.indexOf(Buffer.from("\r\n\r\n"));
    if (headerEnd < 0) continue;
    const header = part.subarray(0, headerEnd).toString("utf8");
    if (!/name="file"/i.test(header)) continue;
    const typeMatch = /Content-Type:\s*([^\r\n]+)/i.exec(header);
    const contentType = typeMatch?.[1]?.trim() ?? "";
    return { body: part.subarray(headerEnd + 4), contentType };
  }

  throw new ChatServiceError("VALIDATION_ERROR", "仅支持 JPEG、PNG 或 WebP 图片。", 400);
}

export async function chatRoutes(
  app: FastifyInstance,
  options?: ChatRouteOptions,
) {
  const service: ChatService = createChatService({
    createAdapter: options?.createAdapter,
    timeoutMs: options?.timeoutMs,
    objectStore: options?.objectStore,
  });

  app.addContentTypeParser(
    "multipart/form-data",
    { parseAs: "buffer" },
    (_req, body, done) => {
      done(null, body);
    },
  );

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
    "/api/chat/attachments",
    { preHandler: requireAuth },
    async (req, reply) => {
      try {
        const header = String(req.headers["content-type"] ?? "");
        if (!header.toLowerCase().includes("multipart/form-data")) {
          return reply
            .status(400)
            .send(fail("VALIDATION_ERROR", "仅支持 JPEG、PNG 或 WebP 图片。"));
        }
        const parsed = parseMultipartFile(
          Buffer.isBuffer(req.body) ? req.body : Buffer.from([]),
          header,
        );
        const result = await service.uploadAttachment(parsed);
        return reply.status(201).send(ok(result));
      } catch (error) {
        const mapped = mapChatError(error);
        if (mapped) return reply.status(mapped.status).send(mapped.body);
        throw error;
      }
    },
  );

  app.get(
    "/api/chat/attachments/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { id } = req.params as { id?: string };
      if (!isPathId(id)) {
        return reply.status(400).send(fail("VALIDATION_ERROR", "附件无效。"));
      }
      try {
        const file = await service.getAttachment(id);
        return reply
          .header("Content-Type", file.contentType)
          .header("Cache-Control", "private, max-age=300")
          .send(file.body);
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
