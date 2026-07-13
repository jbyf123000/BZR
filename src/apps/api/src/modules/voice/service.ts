import { getDb } from "../../db/index.js";
import type { VoiceSession, VoiceSessionStatus } from "@bzr/shared";

interface VoiceSessionRow {
  id: string;
  status: string;
  started_at: string;
  ended_at: string | null;
  duration_ms: number | null;
  audio_path: string | null;
  partial_transcript: string | null;
  final_transcript: string | null;
  error_code: string | null;
  error_message: string | null;
}

function rowToVoiceSession(row: VoiceSessionRow): VoiceSession {
  return {
    id: row.id,
    status: row.status as VoiceSessionStatus,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationMs: row.duration_ms,
    audioPath: row.audio_path,
    partialTranscript: row.partial_transcript,
    finalTranscript: row.final_transcript,
    errorCode: row.error_code,
    errorMessage: row.error_message,
  };
}

export function createVoiceSession(): VoiceSession {
  const db = getDb();
  const now = new Date().toISOString();
  const id = `voice_${crypto.randomUUID().slice(0, 8)}`;

  db.prepare(
    `INSERT INTO voice_sessions (id, status, started_at) VALUES (?, 'started', ?)`,
  ).run(id, now);

  return rowToVoiceSession(
    db.prepare("SELECT * FROM voice_sessions WHERE id = ?").get(id) as VoiceSessionRow,
  );
}

export function updateVoiceSession(
  id: string,
  updates: Partial<{
    status: VoiceSessionStatus;
    partialTranscript: string | null;
    finalTranscript: string;
    errorCode: string;
    errorMessage: string;
    durationMs: number;
    audioPath: string;
  }>,
): VoiceSession | null {
  const db = getDb();
  const existing = db
    .prepare("SELECT * FROM voice_sessions WHERE id = ?")
    .get(id) as VoiceSessionRow | undefined;
  if (!existing) return null;

  const now = new Date().toISOString();
  const endedAt =
    updates.status === "completed" ||
    updates.status === "failed" ||
    updates.status === "cancelled"
      ? now
      : existing.ended_at;

  db.prepare(
    `UPDATE voice_sessions
     SET status = ?, partial_transcript = ?, final_transcript = ?, error_code = ?, error_message = ?, duration_ms = ?, audio_path = ?, ended_at = ?
     WHERE id = ?`,
  ).run(
    updates.status ?? existing.status,
    updates.partialTranscript ?? existing.partial_transcript,
    updates.finalTranscript ?? existing.final_transcript,
    updates.errorCode ?? existing.error_code,
    updates.errorMessage ?? existing.error_message,
    updates.durationMs ?? existing.duration_ms,
    updates.audioPath ?? existing.audio_path,
    endedAt,
    id,
  );

  return rowToVoiceSession(
    db.prepare("SELECT * FROM voice_sessions WHERE id = ?").get(id) as VoiceSessionRow,
  );
}

export function getVoiceSession(id: string): VoiceSession | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM voice_sessions WHERE id = ?")
    .get(id) as VoiceSessionRow | undefined;
  if (!row) return null;
  return rowToVoiceSession(row);
}
