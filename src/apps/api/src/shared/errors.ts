import type { FastifyInstance, FastifyRequest } from "fastify";
import { fail } from "./api-result.js";
import { logDiagnostic } from "./diagnostics.js";

export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
    this.name = "AppError";
  }
}

const starts = new WeakMap<FastifyRequest, number>();

export function statusForError(error: unknown): { code: string; statusCode: number; message: string } {
  if (error instanceof AppError) {
    return { code: error.code, statusCode: error.statusCode, message: error.message };
  }
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string" && "message" in error && typeof error.message === "string") {
    const code = error.code;
    const statusCode = code === "BACKUP_FAILED" || code === "RESTORE_FAILED" || code === "INTERNAL_ERROR" ? 500 : code === "UNAUTHORIZED" ? 401 : 400;
    return { code, statusCode, message: error.message };
  }
  return { code: "INTERNAL_ERROR", statusCode: 500, message: "服务暂时不可用。" };
}

export function registerRequestDiagnostics(app: FastifyInstance): void {
  app.addHook("onRequest", async (req) => {
    starts.set(req, Date.now());
  });
  app.addHook("onResponse", async (req, reply) => {
    const started = starts.get(req);
    const durationMs = started === undefined ? undefined : Date.now() - started;
    const failed = reply.statusCode >= 400;
    logDiagnostic(req.log, {
      code: failed ? "HTTP_ERROR" : "HTTP_OK",
      level: reply.statusCode >= 500 ? "error" : failed ? "warn" : "info",
      stage: `${req.method} ${req.routeOptions?.url ?? req.url}`,
      outcome: failed ? "fail" : "ok",
      durationMs,
      requestId: req.id,
      statusCode: reply.statusCode,
      message: failed ? "request failed" : "request completed",
    });
  });
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, req, reply) => {
    const mapped = statusForError(error);
    const started = starts.get(req);
    logDiagnostic(req.log, {
      code: mapped.code,
      level: mapped.statusCode >= 500 ? "error" : "warn",
      stage: "http.error",
      outcome: "fail",
      durationMs: started === undefined ? undefined : Date.now() - started,
      requestId: req.id,
      statusCode: mapped.statusCode,
      message: mapped.statusCode >= 500 ? "unhandled request error" : mapped.message,
    });
    return reply.status(mapped.statusCode).send(fail(mapped.code, mapped.message));
  });
}
