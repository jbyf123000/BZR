import type { FastifyInstance } from "fastify";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import { isRecordType, parseRecordTimelineQuery, SchemaValidationError } from "@bzr/shared";
import {
  listRecords,
  listRecordTimeline,
  getRecordForStudent,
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
    "/api/records/timeline",
    { preHandler: requireAuth },
    async (req, reply) => {
      const query = req.query as {
        studentId?: string;
        preset?: string;
        from?: string;
        to?: string;
        type?: string;
        limit?: string;
        cursor?: string;
      };
      try {
        const allowedKeys = new Set(["studentId", "preset", "from", "to", "type", "limit", "cursor"]);
        if (Object.keys(query).some((key) => !allowedKeys.has(key))) throw new SchemaValidationError("时间线查询包含未知字段。");
        const hasRange = query.preset !== undefined || query.from !== undefined || query.to !== undefined;
        const parsed = parseRecordTimelineQuery({
          studentId: query.studentId,
          timeRange: hasRange ? { preset: query.preset === undefined ? undefined : Number(query.preset), from: query.from, to: query.to } : undefined,
          type: query.type,
          limit: query.limit === undefined ? undefined : Number(query.limit),
          cursor: query.cursor,
        });
        return reply.send(ok(listRecordTimeline(parsed)));
      } catch (error) {
        if (error instanceof SchemaValidationError || error instanceof RecordServiceError) {
          const status = error instanceof RecordServiceError && error.code === "STUDENT_NOT_FOUND" ? 404 : 400;
          return reply.status(status).send(fail(error.code, error.message));
        }
        throw error;
      }
    },
  );

  app.get(
    "/api/records/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const query = req.query as Record<string, unknown>;
      const queryKeys = Object.keys(query);
      const studentId = query.studentId;
      if (
        queryKeys.length !== 1 ||
        queryKeys[0] !== "studentId" ||
        typeof studentId !== "string" ||
        studentId.trim() === ""
      ) {
        return reply.status(404).send(fail("RECORD_UNAVAILABLE", "引用记录已删除或不可用。"));
      }
      const record = getRecordForStudent(id, studentId.trim());
      if (!record) {
        return reply.status(404).send(fail("RECORD_UNAVAILABLE", "引用记录已删除或不可用。"));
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

      const ALLOWED_EDIT_KEYS = new Set([
        "title",
        "summary",
        "details",
        "involvedPeople",
        "teacherAction",
        "followUp",
      ]);
      const editKeys = Object.keys(body);
      if (editKeys.some((key) => !ALLOWED_EDIT_KEYS.has(key))) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", "编辑请求包含未知字段。"));
      }
      if (editKeys.length === 0) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", "编辑请求不能为空。"));
      }
      const parseOptionalEditString = (value: unknown, label: string): string | undefined => {
        if (typeof value !== "string") {
          throw new Error(`${label} 必须是字符串。`);
        }
        return value;
      };
      const parseOptionalEditArray = (value: unknown, label: string): string[] | undefined => {
        if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
          throw new Error(`${label} 必须是字符串数组。`);
        }
        return value;
      };
      let title: string | undefined;
      let summary: string | undefined;
      let details: string | undefined;
      let involvedPeople: string[] | undefined;
      let teacherAction: string | undefined;
      let followUp: string | undefined;
      try {
        title = body.title === undefined ? undefined : parseOptionalEditString(body.title, "title");
        summary = body.summary === undefined ? undefined : parseOptionalEditString(body.summary, "summary");
        details = body.details === undefined ? undefined : parseOptionalEditString(body.details, "details");
        involvedPeople = body.involvedPeople === undefined ? undefined : parseOptionalEditArray(body.involvedPeople, "involvedPeople");
        teacherAction = body.teacherAction === undefined ? undefined : parseOptionalEditString(body.teacherAction, "teacherAction");
        followUp = body.followUp === undefined ? undefined : parseOptionalEditString(body.followUp, "followUp");
      } catch (error) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", error instanceof Error ? error.message : "编辑请求格式无效。"));
      }

      const record = updateRecord(id, {
        title,
        summary,
        details,
        involvedPeople,
        teacherAction,
        followUp,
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
