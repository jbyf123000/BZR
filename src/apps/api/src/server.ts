import Fastify from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import config from "./config/index.js";
import { initDb } from "./db/index.js";
import { isAllowedWebOrigin } from "./shared/cors-origin.js";
import { authRoutes } from "./modules/auth/routes.js";
import { classRoutes } from "./modules/classes/routes.js";
import { studentRoutes } from "./modules/students/routes.js";
import { recordRoutes } from "./modules/records/routes.js";
import { reminderRoutes } from "./modules/reminders/routes.js";
import { aiRoutes } from "./modules/ai/routes.js";
import { voiceRoutes } from "./modules/voice/routes.js";
import { registerVoiceWebSocket } from "./modules/voice/ws-gateway.js";
import { chatRoutes } from "./modules/chat/routes.js";
import { asrMode } from "./adapters/volcano-asr/index.js";
import { textModelMode } from "./adapters/text-model/index.js";
import { exportRoutes } from "./modules/export/routes.js";
import { backupRoutes } from "./modules/backup/routes.js";
import { diagnosticRoutes } from "./modules/diagnostics/routes.js";
import { createAppLoggerOptions } from "./shared/log.js";
import { registerSecurityHeaders } from "./shared/security-headers.js";
import { registerErrorHandler, registerRequestDiagnostics } from "./shared/errors.js";
import { getBackupStatus } from "./modules/backup/service.js";

async function buildServer() {
  const app = Fastify({
    logger: createAppLoggerOptions(),
    requestIdHeader: "x-request-id",
    genReqId: () => `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    bodyLimit: 25 * 1024 * 1024,
    trustProxy: true,
  });
  registerSecurityHeaders(app);
  registerRequestDiagnostics(app);
  registerErrorHandler(app);

  await app.register(cors, {
    origin: (origin, cb) => {
      cb(null, isAllowedWebOrigin(origin, config.WEB_ORIGIN));
    },
    credentials: true,
  });

  await app.register(cookie);
  await app.register(websocket);

  app.get("/api/health", async () => {
    return {
      ok: true,
      timestamp: new Date().toISOString(),
      asr: asrMode(),
      textModel: textModelMode(),
    };
  });

  await app.register(authRoutes);
  await app.register(classRoutes);
  await app.register(studentRoutes);
  await app.register(recordRoutes);
  await app.register(reminderRoutes);
  await app.register(aiRoutes);
  await app.register(voiceRoutes);
  await app.register(chatRoutes);
  await app.register(exportRoutes);
  await app.register(backupRoutes);
  await app.register(diagnosticRoutes);
  registerVoiceWebSocket(app);

  return app;
}

async function main() {
  initDb();
  const app = await buildServer();
  const backup = getBackupStatus();
  if (backup.stale) {
    app.log.warn({ code: "BACKUP_STALE", lastBackupAt: backup.lastBackupAt }, "最近备份缺失或过期。");
  }

  try {
    await app.listen({ port: config.APP_PORT, host: "0.0.0.0" });
    app.log.info(`Server running at ${config.APP_BASE_URL}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

main();
