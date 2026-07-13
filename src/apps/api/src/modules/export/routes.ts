import type { FastifyInstance } from "fastify";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import { exportAll, exportByStudent } from "./service.js";

export async function exportRoutes(app: FastifyInstance) {
  app.get("/api/export/all", { preHandler: requireAuth }, async (_req, reply) => {
    const data = exportAll();
    return reply.send(ok(data));
  });

  app.get(
    "/api/export/student/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const data = exportByStudent(id);
      if (!data.student) {
        return reply
          .status(404)
          .send(fail("STUDENT_NOT_FOUND", "未找到该学生。"));
      }
      return reply.send(ok(data));
    },
  );
}
