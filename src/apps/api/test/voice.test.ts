import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resetDbForTesting } from "../src/db/index.js";
import {
  saveUploadedAudio,
  getVoiceSession,
  createVoiceSession,
} from "../src/modules/voice/service.js";

let tmpDir: string;

beforeEach(() => {
  resetDbForTesting(":memory:");
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bzr-voice-"));
  process.env.AUDIO_STORAGE_DIR = tmpDir;
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("voice upload service", () => {
  test("saveUploadedAudio 成功保存并返回模拟转写", () => {
    const result = saveUploadedAudio({
      clientSessionId: "voice_test001",
      audioBuffer: Buffer.from("fake-audio-content"),
      mimeType: "audio/webm",
      durationMs: 5000,
    });

    assert.equal(result.simulated, true);
    assert.ok(result.transcript.includes("模拟转写"));
    assert.equal(result.session.status, "completed");
    assert.equal(result.session.durationMs, 5000);
    assert.ok(result.session.audioPath);
    assert.ok(fs.existsSync(result.session.audioPath));
  });

  test("幂等：同一 clientSessionId 重试返回同一结果且不重复落盘", () => {
    const first = saveUploadedAudio({
      clientSessionId: "voice_test002",
      audioBuffer: Buffer.from("fake-audio"),
      mimeType: "audio/webm",
      durationMs: 3000,
    });
    const audioPath = first.session.audioPath!;
    const mtimeBefore = fs.statSync(audioPath).mtimeMs;

    const second = saveUploadedAudio({
      clientSessionId: "voice_test002",
      audioBuffer: Buffer.from("fake-audio-different-content"),
      mimeType: "audio/webm",
      durationMs: 3000,
    });

    assert.equal(second.session.id, first.session.id);
    assert.equal(second.transcript, first.transcript);
    assert.equal(second.session.audioPath, audioPath);
    // 文件未被覆盖重写
    const mtimeAfter = fs.statSync(audioPath).mtimeMs;
    assert.equal(mtimeAfter, mtimeBefore);
  });

  test("不同 clientSessionId 创建不同 session 和文件", () => {
    const a = saveUploadedAudio({
      clientSessionId: "voice_aaa",
      audioBuffer: Buffer.from("a"),
      mimeType: "audio/webm",
      durationMs: 1000,
    });
    const b = saveUploadedAudio({
      clientSessionId: "voice_bbb",
      audioBuffer: Buffer.from("b"),
      mimeType: "audio/mp4",
      durationMs: 2000,
    });

    assert.notEqual(a.session.id, b.session.id);
    assert.notEqual(a.session.audioPath, b.session.audioPath);
    // webm → .webm，mp4 → .m4a
    assert.ok(a.session.audioPath?.endsWith(".webm"));
    assert.ok(b.session.audioPath?.endsWith(".m4a"));
  });

  test("getVoiceSession 能查到已上传的 completed session", () => {
    saveUploadedAudio({
      clientSessionId: "voice_test003",
      audioBuffer: Buffer.from("x"),
      mimeType: "audio/webm",
      durationMs: 1000,
    });

    const session = getVoiceSession("voice_test003");
    assert.equal(session?.status, "completed");
    assert.ok(session?.finalTranscript?.includes("模拟转写"));
    assert.ok(session?.audioPath);
  });

  test("模拟转写时长按 durationMs 四舍五入", () => {
    const result = saveUploadedAudio({
      clientSessionId: "voice_test004",
      audioBuffer: Buffer.from("x"),
      mimeType: "audio/webm",
      durationMs: 12500,
    });
    assert.ok(result.transcript.includes("13 秒"));
  });

  test("已存在未完成 session 更新为 completed", () => {
    const session = createVoiceSession();
    const id = session.id;
    assert.equal(session.status, "started");

    const result = saveUploadedAudio({
      clientSessionId: id,
      audioBuffer: Buffer.from("x"),
      mimeType: "audio/webm",
      durationMs: 2000,
    });

    assert.equal(result.session.id, id);
    assert.equal(result.session.status, "completed");
    assert.ok(result.session.audioPath);
  });
});
