import type { FastifyInstance } from "fastify";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import {
  parseReminderCreateRequest,
  parseReminderListQuery,
  parseReminderUpdateRequest,
  SchemaValidationError,
} from "@bzr/shared";
import {
  listReminders,
  createReminder,
  updateReminder,
  ReminderServiceError,
} from "./service.js";
export async function reminderRoutes(app: FastifyInstance) {
  app.get("/api/reminders", { preHandler: requireAuth }, async (req, reply) => {
    try {
      const query = parseReminderListQuery(req.query);
      return reply.send(ok(listReminders(query.status, query.studentId)));
    } catch (error) {
      if (error instanceof SchemaValidationError || error instanceof ReminderServiceError) return reply.status(400).send(fail(error.code, error.message));
      throw error;
    }
  });

  app.post("/api/reminders", { preHandler: requireAuth }, async (req, reply) => {
    try {
      return reply.status(201).send(ok(createReminder(parseReminderCreateRequest(req.body))));
    } catch (error) {
      if (error instanceof SchemaValidationError || error instanceof ReminderServiceError) return reply.status(400).send(fail(error.code, error.message));
      throw error;
    }
  });

  app.patch("/api/reminders/:id", { preHandler: requireAuth }, async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const reminder = updateReminder(id, parseReminderUpdateRequest(req.body));
      if (!reminder) return reply.status(404).send(fail("NOT_FOUND", "未找到该提醒。"));
      return reply.send(ok(reminder));
    } catch (error) {
      if (error instanceof SchemaValidationError || error instanceof ReminderServiceError) return reply.status(400).send(fail(error.code, error.message));
      throw error;
    }
  });
}
