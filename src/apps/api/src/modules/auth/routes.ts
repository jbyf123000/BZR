import type { FastifyInstance } from "fastify";
import { ok, fail } from "../../shared/api-result.js";
import {
  SESSION_COOKIE_NAME,
  SESSION_COOKIE_MAX_AGE,
  createSessionValue,
  verifyPassword,
} from "./service.js";
import { requireAuth } from "./middleware.js";

export async function authRoutes(app: FastifyInstance) {
  app.post("/api/auth/login", async (req, reply) => {
    const body = (req.body ?? {}) as { password?: string };

    if (!verifyPassword(body.password ?? "")) {
      return reply.status(401).send(fail("INVALID_PASSWORD", "密码不正确。"));
    }

    const sessionValue = createSessionValue({
      userId: "single_user",
      displayName: "班主任",
      createdAt: Date.now(),
    });

    reply.setCookie(SESSION_COOKIE_NAME, sessionValue, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.APP_ENV === "production",
      maxAge: SESSION_COOKIE_MAX_AGE,
    });

    return reply.send(
      ok({ user: { id: "single_user", displayName: "班主任" } }),
    );
  });

  app.post("/api/auth/logout", async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
    return reply.send(ok({ success: true }));
  });

  app.get(
    "/api/auth/me",
    { preHandler: requireAuth },
    async (_req, reply) => {
      return reply.send(
        ok({ user: { id: "single_user", displayName: "班主任" } }),
      );
    },
  );
}
