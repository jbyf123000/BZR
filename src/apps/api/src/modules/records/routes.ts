import type { FastifyInstance } from "fastify";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import { isRecordType } from "@bzr/shared";
import {
  listRecords,
  getRecordById,
  createRecord,
  updateRecord,
  deleteRecord,
  RecordServiceError,
} from "./service.js";

export async function recordRoutes(app: FastifyInstance) {
  app.get("/api/records", { preHandler: requireAuth }, async (req, reply) => {
    const query = req.query as {
      studentId?: string;
      type?: string;
      from?: string;
      to?: string;
    };
    return reply.send(ok(listRecords(query)));
  });

  app.get(
    "/api/records/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const record = getRecordById(id);
      if (!record) {
        return reply
          .status(404)
          .send(fail("RECORD_NOT_FOUND", "未找到该记录。"));
      }
      return reply.send(ok(record));
    },
  );

  app.post("/api/records", { preHandler: requireAuth }, async (req, reply) => {
    const body = (req.body ?? {}) as {
      studentIds?: string[];
      type?: string;
      occurredAt?: string;
      title?: string;
      summary?: string;
      details?: string;
      involvedPeople?: string[];
      teacherAction?: string;
      followUp?: string;
      source?: string;
      rawTranscript?: string;
      normalizedText?: string;
      aiStructuredJson?: Record<string, unknown>;
      reminders?: Array<{
        studentId?: string;
        dueAt: string;
        content: string;
      }>;
      voiceSessionId?: string;
    };

    if (!body.studentIds || body.studentIds.length === 0) {
      return reply
        .status(400)
        .send(fail("VALIDATION_ERROR", "必须关联至少一名学生。"));
    }
    if (!body.type || !isRecordType(body.type)) {
      return reply
        .status(400)
        .send(fail("VALIDATION_ERROR", "无效的记录类型。"));
    }
    if (!body.title || !body.summary || !body.occurredAt) {
      return reply
        .status(400)
        .send(fail("VALIDATION_ERROR", "标题、摘要和发生时间不能为空。"));
    }

    try {
      const result = createRecord({
        studentIds: body.studentIds,
        type: body.type,
        occurredAt: body.occurredAt,
        title: body.title,
        summary: body.summary,
        details: body.details,
        involvedPeople: body.involvedPeople,
        teacherAction: body.teacherAction,
        followUp: body.followUp,
        source: body.source ?? "manual",
        rawTranscript: body.rawTranscript,
        normalizedText: body.normalizedText,
        aiStructuredJson: body.aiStructuredJson,
        reminders: body.reminders,
        voiceSessionId: body.voiceSessionId,
      });

      return reply
        .status(result.created ? 201 : 200)
        .send(ok(result));
    } catch (error) {
      if (error instanceof RecordServiceError) {
        const status =
          error.code === "VOICE_SESSION_NOT_FOUND" ? 404 : 400;
        return reply.status(status).send(fail(error.code, error.message));
      }
      throw error;
    }
  });

  app.patch(
    "/api/records/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = (req.body ?? {}) as Record<string, unknown>;

      const record = updateRecord(id, {
        title: body.title as string,
        summary: body.summary as string,
        details: body.details as string,
        involvedPeople: body.involvedPeople as string[],
        teacherAction: body.teacherAction as string,
        followUp: body.followUp as string,
      });

      if (!record) {
        return reply
          .status(404)
          .send(fail("RECORD_NOT_FOUND", "未找到该记录。"));
      }
      return reply.send(ok(record));
    },
  );

  app.delete(
    "/api/records/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const success = deleteRecord(id);
      if (!success) {
        return reply
          .status(404)
          .send(fail("RECORD_NOT_FOUND", "未找到该记录。"));
      }
      return reply.send(ok({ deleted: true }));
    },
  );
}
