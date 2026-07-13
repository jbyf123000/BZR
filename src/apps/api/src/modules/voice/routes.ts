import type { FastifyInstance } from "fastify";
import type { VoiceSessionStatus } from "@bzr/shared";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import {
  createVoiceSession,
  updateVoiceSession,
  getVoiceSession,
  saveUploadedAudio,
} from "./service.js";

const MAX_AUDIO_BYTES = 20 * 1024 * 1024; // 20MB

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

  // 音频上传：base64 JSON，幂等（clientSessionId），原子保存，返回模拟转写
  app.post(
    "/api/voice/upload",
    { preHandler: requireAuth },
    async (req, reply) => {
      const body = (req.body ?? {}) as {
        clientSessionId?: string;
        audioBase64?: string;
        mimeType?: string;
        durationMs?: number;
      };

      if (
        !body.clientSessionId ||
        !body.audioBase64 ||
        !body.mimeType ||
        typeof body.durationMs !== "number"
      ) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", "缺少 clientSessionId、audioBase64、mimeType 或 durationMs。"));
      }

      const buffer = Buffer.from(body.audioBase64, "base64");
      if (buffer.length === 0) {
        return reply
          .status(400)
          .send(fail("AUDIO_EMPTY", "音频为空，无法上传。"));
      }
      if (buffer.length > MAX_AUDIO_BYTES) {
        return reply
          .status(413)
          .send(fail("AUDIO_TOO_LARGE", "音频超过 20MB 限制。"));
      }

      const result = saveUploadedAudio({
        clientSessionId: body.clientSessionId,
        audioBuffer: buffer,
        mimeType: body.mimeType,
        durationMs: body.durationMs,
      });

      reply.status(201).send(ok(result));
    },
  );
}
