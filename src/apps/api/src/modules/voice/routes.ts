import type { FastifyInstance } from "fastify";
import type { VoiceSessionStatus } from "@bzr/shared";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import {
  createVoiceSession,
  updateVoiceSession,
  getVoiceSession,
} from "./service.js";

export async function voiceRoutes(app: FastifyInstance) {
  app.post(
    "/api/voice/sessions",
    { preHandler: requireAuth },
    async (_req, reply) => {
      const session = createVoiceSession();
      reply.status(201).send(ok(session));
    },
  );

  app.patch(
    "/api/voice/sessions/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = (req.body ?? {}) as Record<string, unknown>;

      const session = updateVoiceSession(id, {
        status: body.status as VoiceSessionStatus,
        finalTranscript: body.finalTranscript as string,
        partialTranscript: body.partialTranscript as string,
        errorCode: body.errorCode as string,
        errorMessage: body.errorMessage as string,
        durationMs: body.durationMs as number,
        audioPath: body.audioPath as string,
      });

      if (!session) {
        return reply
          .status(404)
          .send(fail("VOICE_SESSION_NOT_FOUND", "未找到该会话。"));
      }
      reply.send(ok(session));
    },
  );

  app.get(
    "/api/voice/sessions/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const session = getVoiceSession(id);
      if (!session) {
        return reply
          .status(404)
          .send(fail("VOICE_SESSION_NOT_FOUND", "未找到该会话。"));
      }
      reply.send(ok(session));
    },
  );
}
