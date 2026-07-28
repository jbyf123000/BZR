import type { FastifyInstance } from "fastify";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import {
  prepareConfirmation,
  queryStudent,
  generateParentMessage,
  generateTalkCard,
  AiServiceError,
} from "./service.js";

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
      const body = (req.body ?? {}) as {
        studentId?: string;
        query?: string;
        days?: number;
      };

      if (!body.studentId) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", "studentId 不能为空。"));
      }

      const result = queryStudent(
        body.studentId,
        body.query ?? "",
        body.days ?? 30,
      );
      return reply.send(ok(result));
    },
  );

  app.post(
    "/api/ai/generate-parent-message",
    { preHandler: requireAuth },
    async (req, reply) => {
      const body = (req.body ?? {}) as {
        studentId?: string;
        recordId?: string;
      };

      if (!body.studentId) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", "studentId 不能为空。"));
      }

      const result = generateParentMessage(body.studentId, body.recordId);
      reply.send(ok(result));
    },
  );

  app.post(
    "/api/ai/generate-talk-card",
    { preHandler: requireAuth },
    async (req, reply) => {
      const body = (req.body ?? {}) as { studentId?: string };

      if (!body.studentId) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", "studentId 不能为空。"));
      }

      const result = generateTalkCard(body.studentId);
      reply.send(ok(result));
    },
  );
}
