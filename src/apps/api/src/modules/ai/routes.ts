import type { FastifyInstance } from "fastify";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import {
  normalizeTranscript,
  queryStudent,
  generateParentMessage,
  generateTalkCard,
} from "./service.js";

export async function aiRoutes(app: FastifyInstance) {
  app.post(
    "/api/ai/prepare-confirmation",
    { preHandler: requireAuth },
    async (req, reply) => {
      const body = (req.body ?? {}) as {
        finalTranscript?: string;
        classId?: string;
      };

      if (!body.finalTranscript || !body.classId) {
        return reply
          .status(400)
          .send(
            fail("VALIDATION_ERROR", "finalTranscript 和 classId 不能为空。"),
          );
      }

      const draft = normalizeTranscript(body.finalTranscript, body.classId);
      return reply.send(ok(draft));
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
