import type { FastifyInstance } from "fastify";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import {
  listReminders,
  createReminder,
  updateReminder,
} from "./service.js";

export async function reminderRoutes(app: FastifyInstance) {
  app.get("/api/reminders", { preHandler: requireAuth }, async (req, reply) => {
    const query = req.query as { status?: string };
    return reply.send(ok(listReminders(query.status)));
  });

  app.post(
    "/api/reminders",
    { preHandler: requireAuth },
    async (req, reply) => {
      const body = (req.body ?? {}) as {
        studentId?: string;
        recordId?: string;
        dueAt?: string;
        content?: string;
      };

      if (!body.dueAt || !body.content) {
        return reply
          .status(400)
          .send(fail("VALIDATION_ERROR", "到期时间和内容不能为空。"));
      }

      const reminder = createReminder({
        studentId: body.studentId,
        recordId: body.recordId,
        dueAt: body.dueAt,
        content: body.content,
      });

      return reply.status(201).send(ok(reminder));
    },
  );

  app.patch(
    "/api/reminders/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const body = (req.body ?? {}) as {
        status?: string;
        dueAt?: string;
        content?: string;
      };

      const reminder = updateReminder(id, body);
      if (!reminder) {
        return reply
          .status(404)
          .send(fail("NOT_FOUND", "未找到该提醒。"));
      }
      return reply.send(ok(reminder));
    },
  );
}
