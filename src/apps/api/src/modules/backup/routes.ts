import type { FastifyInstance } from "fastify";
import { ok, fail } from "../../shared/api-result.js";
import { requireAuth } from "../auth/middleware.js";
import { BackupError, createBackup, getBackupStatus } from "./service.js";

export async function backupRoutes(app: FastifyInstance) {
  app.get("/api/backup/status", { preHandler: requireAuth }, async (_req, reply) => {
    return reply.send(ok(getBackupStatus()));
  });

  app.post("/api/backup", { preHandler: requireAuth }, async (req, reply) => {
    const body = req.body;
    if (body !== undefined && body !== null && (typeof body !== "object" || Array.isArray(body) || Object.keys(body).length > 0)) {
      return reply.status(400).send(fail("VALIDATION_ERROR", "备份请求不能包含字段。"));
    }
    try {
      const result = createBackup();
      return reply.status(201).send(
        ok({
          backupId: result.backupId,
          generatedAt: result.generatedAt,
          schemaVersion: result.schemaVersion,
          appVersion: result.appVersion,
          sqliteBytes: result.sqliteBytes,
          audioFiles: result.audioFiles,
          dryRun: result.dryRun,
        }),
      );
    } catch (error) {
      if (error instanceof BackupError) {
        return reply.status(400).send(fail(error.code, error.message));
      }
      throw error;
    }
  });
}
