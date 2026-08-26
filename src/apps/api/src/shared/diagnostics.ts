export type DiagnosticLevel = "info" | "warn" | "error";

export interface DiagnosticEvent {
  at: string;
  code: string;
  level: DiagnosticLevel;
  stage: string;
  outcome: "ok" | "fail";
  durationMs?: number;
  requestId?: string;
  voiceSessionId?: string;
  statusCode?: number;
  message: string;
}

export interface DiagnosticSummary {
  errorCount: number;
  recent: DiagnosticEvent[];
  byCode: Array<{ code: string; count: number }>;
}

const RING_LIMIT = 200;
const ring: DiagnosticEvent[] = [];

export function resetDiagnosticsForTesting(): void {
  ring.length = 0;
}

export function recordDiagnostic(event: DiagnosticEvent): void {
  ring.push(event);
  if (ring.length > RING_LIMIT) ring.splice(0, ring.length - RING_LIMIT);
}

export function listDiagnostics(filter: { code?: string; requestId?: string; level?: DiagnosticLevel } = {}): DiagnosticEvent[] {
  return ring.filter((event) => {
    if (filter.code && event.code !== filter.code) return false;
    if (filter.requestId && event.requestId !== filter.requestId) return false;
    if (filter.level && event.level !== filter.level) return false;
    return true;
  });
}

export function getDiagnosticSummary(): DiagnosticSummary {
  const counts = new Map<string, number>();
  let errorCount = 0;
  for (const event of ring) {
    counts.set(event.code, (counts.get(event.code) ?? 0) + 1);
    if (event.level === "error" || event.outcome === "fail") errorCount += 1;
  }
  const byCode = [...counts.entries()]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
  return {
    errorCount,
    recent: ring.slice(-20).reverse(),
    byCode,
  };
}

export function logDiagnostic(
  logger: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void; error: (obj: object, msg: string) => void },
  event: Omit<DiagnosticEvent, "at">,
): DiagnosticEvent {
  const full: DiagnosticEvent = { ...event, at: new Date().toISOString() };
  recordDiagnostic(full);
  const payload = {
    code: full.code,
    stage: full.stage,
    outcome: full.outcome,
    durationMs: full.durationMs,
    requestId: full.requestId,
    voiceSessionId: full.voiceSessionId,
    statusCode: full.statusCode,
  };
  if (full.level === "error") logger.error(payload, full.message);
  else if (full.level === "warn") logger.warn(payload, full.message);
  else logger.info(payload, full.message);
  return full;
}
