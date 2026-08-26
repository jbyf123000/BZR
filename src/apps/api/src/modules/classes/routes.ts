import type { FastifyInstance } from "fastify";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import { listClasses, createClass, deleteClass } from "./service.js";

export async function classRoutes(app: FastifyInstance) {
  app.get("/api/classes", { preHandler: requireAuth }, async (_req, reply) => {
    return reply.send(ok(listClasses()));
  });

  app.post("/api/classes", { preHandler: requireAuth }, async (req, reply) => {
    const body = (req.body ?? {}) as {
      name?: string;
      grade?: string;
      schoolYear?: string;
    };

    if (!body.name) {
      return reply
        .status(400)
        .send(fail("VALIDATION_ERROR", "班级名称不能为空。"));
    }

    const cls = createClass(body.name, body.grade, body.schoolYear);
    return reply.status(201).send(ok(cls));
  });

  app.delete(
    "/api/classes/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const result = deleteClass(id);
      if (!result.success) {
        if (result.reason) {
          return reply
            .status(409)
            .send(fail("CLASS_HAS_STUDENTS", result.reason));
        }
        return reply
          .status(404)
          .send(fail("CLASS_NOT_FOUND", "未找到该班级。"));
      }
      return reply.send(ok({ deleted: true }));
    },
  );
}
