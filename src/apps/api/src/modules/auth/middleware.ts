import type { FastifyRequest, FastifyReply } from "fastify";
import { SESSION_COOKIE_NAME, isSessionValid } from "./service.js";

export async function requireAuth(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const cookieValue = req.cookies[SESSION_COOKIE_NAME];
  if (!cookieValue || !isSessionValid(cookieValue)) {
    reply.status(401).send({
      ok: false,
      error: { code: "UNAUTHORIZED", message: "未登录或登录已过期。" },
    });
    return;
  }
}
