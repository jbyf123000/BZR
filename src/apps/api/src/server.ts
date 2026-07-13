import Fastify from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import config from "./config/index.js";
import { initDb } from "./db/index.js";
import { authRoutes } from "./modules/auth/routes.js";
import { classRoutes } from "./modules/classes/routes.js";
import { studentRoutes } from "./modules/students/routes.js";
import { recordRoutes } from "./modules/records/routes.js";
import { reminderRoutes } from "./modules/reminders/routes.js";
import { aiRoutes } from "./modules/ai/routes.js";
import { voiceRoutes } from "./modules/voice/routes.js";
import { registerVoiceWebSocket } from "./modules/voice/ws-gateway.js";
import { exportRoutes } from "./modules/export/routes.js";

async function buildServer() {
  const app = Fastify({
    logger: {
      level: "info",
    },
    // 音频 base64 上传可能较大，放宽到 25MB
    bodyLimit: 25 * 1024 * 1024,
  });

  await app.register(cors, {
    origin: config.WEB_ORIGIN,
    credentials: true,
  });

  await app.register(cookie);
  await app.register(websocket);

  app.get("/api/health", async () => {
    return { ok: true, timestamp: new Date().toISOString() };
  });

  await app.register(authRoutes);
  await app.register(classRoutes);
  await app.register(studentRoutes);
  await app.register(recordRoutes);
  await app.register(reminderRoutes);
  await app.register(aiRoutes);
  await app.register(voiceRoutes);
  await app.register(exportRoutes);

  registerVoiceWebSocket(app);

  return app;
}

async function main() {
  initDb();

  const app = await buildServer();

  try {
    await app.listen({ port: config.APP_PORT, host: "0.0.0.0" });
    app.log.info(`Server running at ${config.APP_BASE_URL}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

main();
