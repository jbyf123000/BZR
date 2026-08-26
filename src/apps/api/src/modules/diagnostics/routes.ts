import type { FastifyInstance } from "fastify";
import { ok } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import { getDiagnosticSummary } from "../../shared/diagnostics.js";

export async function diagnosticRoutes(app: FastifyInstance) {
  app.get("/api/diagnostics/summary", { preHandler: requireAuth }, async (_req, reply) => {
    return reply.send(ok(getDiagnosticSummary()));
  });
}
