import type { FastifyInstance } from "fastify";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import {
  parseParentMessageRequest,
  parseStudentSituationRequest,
  parseTalkCardRequest,
  SchemaValidationError,
} from "@bzr/shared";
import {
  prepareConfirmation,
  queryStudent,
  generateParentMessage,
  generateTalkCard,
  AiServiceError,
} from "./service.js";

function phase5Error(error: unknown) {
  if (!(error instanceof AiServiceError)) return fail("AI_GENERATION_FAILED", "生成服务暂时不可用。");
  const details = error.diagnosticCategory ? { category: error.diagnosticCategory } : undefined;
  return fail(error.code, error.message, details);
}

export async function aiRoutes(app: FastifyInstance) {
  app.post(
    "/api/ai/prepare-confirmation",
    { preHandler: requireAuth },
    async (req, reply) => {
      const body = (req.body ?? {}) as {
        finalTranscript?: string;
        classId?: string;
        voiceSessionId?: string;
      };

      if (!body.classId) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", "classId 不能为空。"));
      }
      if (!body.voiceSessionId && !body.finalTranscript) {
        return reply
          .status(400)
          .send(
            fail(
              "VALIDATION_ERROR",
              "voiceSessionId 或 finalTranscript 不能为空。",
            ),
          );
      }

      try {
        const draft = await prepareConfirmation({
          classId: body.classId,
          finalTranscript: body.finalTranscript,
          voiceSessionId: body.voiceSessionId,
        });
        return reply.send(ok(draft));
      } catch (error) {
        if (error instanceof AiServiceError) {
          const status =
            error.code === "CLASS_NOT_FOUND" ||
            error.code === "VOICE_SESSION_NOT_FOUND"
              ? 404
              : 400;
          return reply.status(status).send(fail(error.code, error.message));
        }
        return reply
          .status(400)
          .send(fail("AI_PREPARE_FAILED", "整理服务暂时不可用。"));
      }
    },
  );
  app.post(
    "/api/ai/query-student",
    { preHandler: requireAuth },
    async (req, reply) => {
      try {
        const body = parseStudentSituationRequest(req.body);
        return reply.send(ok(await queryStudent(body)));
      } catch (error) {
        const status = error instanceof AiServiceError && error.code === "STUDENT_NOT_FOUND" ? 404 : 400;
        if (error instanceof SchemaValidationError) return reply.status(400).send(fail(error.code, error.message));
        return reply.status(status).send(phase5Error(error));
      }
    },
  );

  app.post(
    "/api/ai/generate-parent-message",
    { preHandler: requireAuth },
    async (req, reply) => {
      try {
        const body = parseParentMessageRequest(req.body);
        return reply.send(ok(await generateParentMessage(body)));
      } catch (error) {
        const status = error instanceof AiServiceError && error.code === "STUDENT_NOT_FOUND" ? 404 : 400;
        if (error instanceof SchemaValidationError) return reply.status(400).send(fail(error.code, error.message));
        return reply.status(status).send(phase5Error(error));
      }
    },
  );

  app.post(
    "/api/ai/generate-talk-card",
    { preHandler: requireAuth },
    async (req, reply) => {
      try {
        const body = parseTalkCardRequest(req.body);
        return reply.send(ok(await generateTalkCard(body)));
      } catch (error) {
        const status = error instanceof AiServiceError && error.code === "STUDENT_NOT_FOUND" ? 404 : 400;
        if (error instanceof SchemaValidationError) return reply.status(400).send(fail(error.code, error.message));
        return reply.status(status).send(phase5Error(error));
      }
    },
  );
}
