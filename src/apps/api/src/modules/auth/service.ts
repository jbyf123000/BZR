import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import config from "../../config/index.js";
import { isTailscaleHost } from "../../shared/cors-origin.js";

const SESSION_COOKIE = "bzr_session";
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const SESSION_VERSION = "v1";

interface SessionPayload {
  userId: string;
  displayName: string;
  createdAt: number;
}

function getSecretKey(): string {
  return config.SESSION_SECRET;
}

function sign(data: string): string {
  return crypto
    .createHmac("sha256", getSecretKey())
    .update(data)
    .digest("base64url");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

export function createSessionValue(payload: SessionPayload): string {
  const data = `${SESSION_VERSION}.${Buffer.from(
    JSON.stringify(payload),
  ).toString("base64url")}`;
  const sig = sign(data);
  return `${data}.${sig}`;
}

export function parseSessionValue(value: string): SessionPayload | null {
  const parts = value.split(".");
  if (parts.length !== 3) return null;

  const [version, payloadB64, sig] = parts;

  if (version !== SESSION_VERSION) return null;

  const data = `${version}.${payloadB64}`;
  const expectedSig = sign(data);
  if (!constantTimeEqual(sig, expectedSig)) return null;

  try {
    const decoded = Buffer.from(payloadB64, "base64url").toString("utf8");
    const parsed = JSON.parse(decoded) as SessionPayload;
    if (
      typeof parsed.userId === "string" &&
      typeof parsed.displayName === "string" &&
      typeof parsed.createdAt === "number"
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function isSessionValid(value: string | undefined): boolean {
  if (!value) return false;
  const payload = parseSessionValue(value);
  if (!payload) return false;

  const ageSeconds = Math.floor((Date.now() - payload.createdAt) / 1000);
  if (ageSeconds < 0 || ageSeconds > SESSION_TTL_SECONDS) return false;

  return true;
}

export function verifyPassword(password: string): boolean {
  return password === config.AUTH_SINGLE_USER_PASSWORD && password.length > 0;
}

export function getSessionUser(
  req: FastifyRequest,
): SessionPayload | null {
  const cookieValue = req.cookies[SESSION_COOKIE];
  if (!cookieValue) return null;
  if (!isSessionValid(cookieValue)) return null;
  return parseSessionValue(cookieValue);
}

export const SESSION_COOKIE_NAME = SESSION_COOKIE;
export const SESSION_COOKIE_MAX_AGE = SESSION_TTL_SECONDS;

export function sessionCookieOptions(req: FastifyRequest): {
  path: string;
  httpOnly: true;
  sameSite: "lax" | "none";
  secure: boolean;
  maxAge: number;
} {
  const forwarded = req.headers["x-forwarded-proto"];
  const forwardedProto = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  let https = req.protocol === "https" || forwardedProto === "https";
  let tailscale = false;
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.length > 0) {
    try {
      const parsed = new URL(origin);
      if (parsed.protocol === "https:") https = true;
      tailscale = isTailscaleHost(parsed.hostname);
    } catch {
      /* ignore invalid origin */
    }
  }
  if (!tailscale) {
    const hostHeader = req.headers.host;
    const host = typeof hostHeader === "string" ? hostHeader.split(":")[0] : "";
    if (host) tailscale = isTailscaleHost(host);
  }
  if (tailscale && https) {
    return {
      path: "/",
      httpOnly: true,
      sameSite: "none",
      secure: true,
      maxAge: SESSION_COOKIE_MAX_AGE,
    };
  }
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.APP_ENV === "production" || https,
    maxAge: SESSION_COOKIE_MAX_AGE,
  };
}
