import fs from "node:fs";
import path from "node:path";
import { getDb } from "../../db/index.js";
import config from "../../config/index.js";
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

// 确保指定 id 的 voice_session 行存在（用于 WS start 时创建，方便后续 cancel/stop 更新）
export function ensureVoiceSession(id: string): void {
  const db = getDb();
  const existing = db
    .prepare("SELECT id FROM voice_sessions WHERE id = ?")
    .get(id) as VoiceSessionRow | undefined;
  if (existing) return;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO voice_sessions (id, status, started_at) VALUES (?, 'started', ?)`,
  ).run(id, now);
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

  // 防止 completed/cancelled 被回退到 failed
  if (
    (existing.status === "completed" || existing.status === "cancelled") &&
    updates.status === "failed"
  ) {
    return rowToVoiceSession(existing);
  }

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

// 上传音频：幂等（按 clientSessionId 查重）+ 原子保存 + 模拟转写
export function saveUploadedAudio(input: {
  clientSessionId: string;
  audioBuffer: Buffer;
  mimeType: string;
  durationMs: number;
}): { session: VoiceSession; transcript: string; simulated: boolean } {
  // 幂等：已存在且 completed 直接返回，不重复落盘
  const existing = getVoiceSession(input.clientSessionId);
  if (existing && existing.status === "completed") {
    return {
      session: existing,
      transcript: existing.finalTranscript ?? "",
      simulated: true,
    };
  }

  // 原子保存音频文件（先写 .tmp 再 rename）
  const audioPath = saveAudioFile(
    input.audioBuffer,
    input.mimeType,
    input.clientSessionId,
  );

  // 模拟转写（明确标注，Phase 3 接入真实 ASR）
  const seconds = Math.max(1, Math.round(input.durationMs / 1000));
  const transcript = `[模拟转写] 录音时长约 ${seconds} 秒。这是一条模拟识别结果，真实语音转写将在 Phase 3 接入。`;
  const now = new Date().toISOString();
  const db = getDb();

  if (existing) {
    db.prepare(
      `UPDATE voice_sessions
       SET status = 'completed', ended_at = ?, duration_ms = ?, audio_path = ?, final_transcript = ?, error_code = NULL, error_message = NULL
       WHERE id = ?`,
    ).run(now, input.durationMs, audioPath, transcript, input.clientSessionId);
  } else {
    db.prepare(
      `INSERT INTO voice_sessions (id, status, started_at, ended_at, duration_ms, audio_path, final_transcript)
       VALUES (?, 'completed', ?, ?, ?, ?, ?)`,
    ).run(input.clientSessionId, now, now, input.durationMs, audioPath, transcript);
  }

  return {
    session: getVoiceSession(input.clientSessionId)!,
    transcript,
    simulated: true,
  };
}

// 原子保存：写临时文件后 rename 到正式路径
function saveAudioFile(
  buffer: Buffer,
  mimeType: string,
  id: string,
): string {
  const ext = mimeType.includes("webm")
    ? "webm"
    : mimeType.includes("mp4")
      ? "m4a"
      : mimeType.includes("pcm")
        ? "pcm"
        : "bin";
  const filename = `${id}.${ext}`;
  const finalPath = path.join(config.AUDIO_STORAGE_DIR, filename);
  const tmpPath = `${finalPath}.tmp`;

  fs.mkdirSync(config.AUDIO_STORAGE_DIR, { recursive: true });
  fs.writeFileSync(tmpPath, buffer);
  fs.renameSync(tmpPath, finalPath);
  return finalPath;
}

// 流式录音落盘 + 写 final_transcript（Phase 3）
// 幂等：已存在且 completed 直接返回，不重复落盘
// finalTranscript 为 null 时不写 final_transcript 列（保持 NULL），用于 ASR 失败路径
export function saveStreamedAudio(input: {
  clientSessionId: string;
  audioBuffer: Buffer;
  mimeType: string;
  durationMs: number;
  finalTranscript: string | null;
  simulated: boolean;
  status?: VoiceSessionStatus; // 默认 "completed"；ASR 失败时可传 "failed"
}): { session: VoiceSession; transcript: string; simulated: boolean } {
  const targetStatus = input.status ?? "completed";
  // failed 状态强制不写 final_transcript（保持 NULL）
  const dbFinalTranscript = targetStatus === "failed" ? null : input.finalTranscript;
  const existing = getVoiceSession(input.clientSessionId);
  if (existing && existing.status === "completed") {
    return {
      session: existing,
      transcript: existing.finalTranscript ?? "",
      simulated: input.simulated,
    };
  }

  const audioPath = saveAudioFile(
    input.audioBuffer,
    input.mimeType,
    input.clientSessionId,
  );

  const now = new Date().toISOString();
  const db = getDb();

  if (existing) {
    if (targetStatus === "completed") {
      db.prepare(
        `UPDATE voice_sessions
         SET status = 'completed', ended_at = ?, duration_ms = ?, audio_path = ?, final_transcript = ?, error_code = NULL, error_message = NULL
         WHERE id = ?`,
      ).run(now, input.durationMs, audioPath, dbFinalTranscript, input.clientSessionId);
    } else {
      db.prepare(
        `UPDATE voice_sessions
         SET status = ?, ended_at = ?, duration_ms = ?, audio_path = ?, final_transcript = ?
         WHERE id = ?`,
      ).run(targetStatus, now, input.durationMs, audioPath, dbFinalTranscript, input.clientSessionId);
    }
  } else {
    db.prepare(
      `INSERT INTO voice_sessions (id, status, started_at, ended_at, duration_ms, audio_path, final_transcript)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.clientSessionId,
      targetStatus,
      now,
      now,
      input.durationMs,
      audioPath,
      dbFinalTranscript,
    );
  }

  return {
    session: getVoiceSession(input.clientSessionId)!,
    transcript: input.finalTranscript ?? "",
    simulated: input.simulated,
  };
}
