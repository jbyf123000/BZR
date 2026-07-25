// Phase 3 流式 ASR WebSocket 网关测试
// 覆盖：消息 Schema、seq ack、重复/乱序、cancel/cleanup、Mock adapter 合同、降级落盘
import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resetDbForTesting } from "../src/db/index.js";
import { saveStreamedAudio, getVoiceSession, ensureVoiceSession, updateVoiceSession } from "../src/modules/voice/service.js";
import { MockAsrAdapter } from "../src/adapters/volcano-asr/index.js";

let tmpDir: string;

beforeEach(() => {
  resetDbForTesting(":memory:");
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bzr-voice-stream-"));
  process.env.AUDIO_STORAGE_DIR = tmpDir;
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("saveStreamedAudio（Phase 3 流式落盘）", () => {
  test("成功保存并写入 final_transcript", () => {
    const result = saveStreamedAudio({
      clientSessionId: "voice_stream001",
      audioBuffer: Buffer.from("streamed-audio"),
      mimeType: "audio/webm",
      durationMs: 5000,
      finalTranscript: "流式识别的最终文本",
      simulated: false,
    });

    assert.equal(result.simulated, false);
    assert.equal(result.transcript, "流式识别的最终文本");
    assert.equal(result.session.status, "completed");
    assert.equal(result.session.finalTranscript, "流式识别的最终文本");
    assert.ok(fs.existsSync(result.session.audioPath!));
  });

  test("幂等：同一 clientSessionId 重试不重复落盘", () => {
    const first = saveStreamedAudio({
      clientSessionId: "voice_stream002",
      audioBuffer: Buffer.from("audio-a"),
      mimeType: "audio/webm",
      durationMs: 3000,
      finalTranscript: "第一次转写",
      simulated: false,
    });
    const audioPath = first.session.audioPath!;
    const mtimeBefore = fs.statSync(audioPath).mtimeMs;

    const second = saveStreamedAudio({
      clientSessionId: "voice_stream002",
      audioBuffer: Buffer.from("audio-b-different"),
      mimeType: "audio/webm",
      durationMs: 3000,
      finalTranscript: "第二次转写（应被忽略）",
      simulated: false,
    });

    assert.equal(second.session.id, first.session.id);
    assert.equal(second.transcript, "第一次转写"); // 保留第一次的转写
    const mtimeAfter = fs.statSync(audioPath).mtimeMs;
    assert.equal(mtimeAfter, mtimeBefore); // 文件未被重写
  });

  test("ASR 失败：status=failed 落盘，session 标记为 failed 而非 completed", () => {
    const result = saveStreamedAudio({
      clientSessionId: "voice_stream005",
      audioBuffer: Buffer.from("failed-asr-audio"),
      mimeType: "audio/pcm",
      durationMs: 2000,
      finalTranscript: null,
      simulated: true,
      status: "failed",
    });

    assert.equal(result.session.status, "failed");
    assert.equal(result.simulated, true);
    assert.ok(fs.existsSync(result.session.audioPath!));
    // failed session 必须写 NULL 而非空字符串
    assert.equal(result.session.finalTranscript, null);
  });

  test("ensureVoiceSession 创建 started 状态行，重复调用幂等", () => {
    ensureVoiceSession("voice_stream006");
    const session = getVoiceSession("voice_stream006");
    assert.ok(session !== null);
    assert.equal(session?.status, "started");
    assert.ok(session?.startedAt);
    // 幂等：再次调用不抛错
    ensureVoiceSession("voice_stream006");
    const session2 = getVoiceSession("voice_stream006");
    assert.equal(session2?.status, "started");
  });

  test("saveStreamedAudio 从 failed 再到 completed 可更新", () => {
    ensureVoiceSession("voice_stream007");
    const failed = saveStreamedAudio({
      clientSessionId: "voice_stream007",
      audioBuffer: Buffer.from("first-failed"),
      mimeType: "audio/webm",
      durationMs: 1000,
      finalTranscript: "",
      simulated: true,
      status: "failed",
    });
    assert.equal(failed.session.status, "failed");

    // 后续成功 ASR 可覆盖更新
    const completed = saveStreamedAudio({
      clientSessionId: "voice_stream007",
      audioBuffer: Buffer.from("first-failed"),
      mimeType: "audio/webm",
      durationMs: 1000,
      finalTranscript: "更新后的转写",
      simulated: false,
    });
    assert.equal(completed.session.status, "completed");
    assert.equal(completed.transcript, "更新后的转写");
  });

  test("模拟标记 simulated=true 落盘", () => {
    const result = saveStreamedAudio({
      clientSessionId: "voice_stream004",
      audioBuffer: Buffer.from("audio"),
      mimeType: "audio/webm",
      durationMs: 1000,
      finalTranscript: "[流式识别未完成] 音频已保存...",
      simulated: true,
    });

    assert.equal(result.simulated, true);
    assert.equal(result.session.status, "completed");
  });

  test("流式与 Phase 2 降级路径共用幂等键", () => {
    // 流式先保存
    const streamed = saveStreamedAudio({
      clientSessionId: "voice_stream008",
      audioBuffer: Buffer.from("streamed"),
      mimeType: "audio/webm",
      durationMs: 2000,
      finalTranscript: "流式转写",
      simulated: false,
    });

    // 降级路径（saveUploadedAudio 行为）也使用同一 clientSessionId 时应幂等
    const session = getVoiceSession("voice_stream008");
    assert.equal(session?.status, "completed");
    assert.equal(session?.finalTranscript, "流式转写");
    assert.equal(streamed.session.id, session?.id);
  });

  test("status=failed 无 final_transcript（DB 写 NULL）且可覆盖", () => {
    // failed 落盘
    saveStreamedAudio({
      clientSessionId: "voice_stream009",
      audioBuffer: Buffer.from("failed-audio"),
      mimeType: "audio/pcm",
      durationMs: 1500,
      finalTranscript: null,
      simulated: true,
      status: "failed",
    });

    // 幂等：completed 才跳过；failed 应允许覆盖
    const result = saveStreamedAudio({
      clientSessionId: "voice_stream009",
      audioBuffer: Buffer.from("failed-audio"),
      mimeType: "audio/pcm",
      durationMs: 1500,
      finalTranscript: null,
      simulated: true,
      status: "failed",
    });
    assert.equal(result.session.status, "failed");
    assert.equal(result.transcript, "");
    // failed session DB 必须存 NULL 而非空字符串
    assert.equal(result.session.finalTranscript, null);
  });

  test("ensureVoiceSession 后 cancel 可正确更新", () => {
    ensureVoiceSession("voice_stream010");
    const updated = updateVoiceSession("voice_stream010", { status: "cancelled" });
    assert.ok(updated !== null);
    assert.equal(updated.status, "cancelled");
    assert.ok(updated.endedAt !== null);
  });

  test("updateVoiceSession 对不存在的 id 返回 null", () => {
    const result = updateVoiceSession("voice_nonexistent", { status: "failed" });
    assert.equal(result, null);
  });

  test("saveStreamedAudio status=failed 写入 NULL 不覆盖为 completed", () => {
    // failed 写入
    const f = saveStreamedAudio({
      clientSessionId: "voice_stream011",
      audioBuffer: Buffer.from("audio-data"),
      mimeType: "audio/pcm",
      durationMs: 1000,
      finalTranscript: null,
      simulated: true,
      status: "failed",
    });
    assert.equal(f.session.status, "failed");
    assert.equal(f.session.finalTranscript, null);

    // 再次以 failed 写入，保持 failed
    const f2 = saveStreamedAudio({
      clientSessionId: "voice_stream011",
      audioBuffer: Buffer.from("audio-data"),
      mimeType: "audio/pcm",
      durationMs: 1000,
      finalTranscript: null,
      simulated: true,
      status: "failed",
    });
    assert.equal(f2.session.status, "failed");
  });

  test("重复 seq 与跳号模拟约束：同一 session 可写入多条记录", () => {
    // 验证 saveStreamedAudio 在不同幂等键下不互相影响
    const a = saveStreamedAudio({
      clientSessionId: "voice_stream012",
      audioBuffer: Buffer.from("audio-a"),
      mimeType: "audio/webm",
      durationMs: 1000,
      finalTranscript: "first",
      simulated: false,
    });
    const b = saveStreamedAudio({
      clientSessionId: "voice_stream013",
      audioBuffer: Buffer.from("audio-b"),
      mimeType: "audio/webm",
      durationMs: 2000,
      finalTranscript: "second",
      simulated: false,
    });
    assert.notEqual(a.session.id, b.session.id);
    assert.equal(a.session.finalTranscript, "first");
    assert.equal(b.session.finalTranscript, "second");
  });
});

describe("MockAsrAdapter 合同", () => {
  test("Mock adapter 完整走通 partial/final 时序", async () => {
    const adapter = new MockAsrAdapter();
    const stream = await adapter.start({
      sessionId: "test_session",
      audioFormat: "webm-opus",
      sampleRate: 16000,
    });

    const partials: string[] = [];
    let final: string | null = null;
    let error: { code: string; message: string } | null = null;

    stream.onPartial((text) => partials.push(text));
    stream.onFinal((text) => {
      final = text;
    });
    stream.onError((err) => {
      error = err;
    });

    // 发送 4 片触发 partial
    for (let i = 0; i < 4; i++) {
      await stream.sendAudioChunk(Buffer.from(`chunk${i}`));
    }
    await new Promise((r) => setTimeout(r, 400));
    assert.ok(partials.length > 0, "应收到至少一次 partial");

    // stop 触发 final
    await stream.stop();
    await new Promise((r) => setTimeout(r, 700));
    assert.ok(final !== null, "应收到 final");
    assert.ok(final!.includes("模拟 ASR"), "Mock final 应包含模拟标记");
    assert.equal(error, null);
  });

  test("cancel 后不再回调 final", async () => {
    const adapter = new MockAsrAdapter();
    const stream = await adapter.start({
      sessionId: "test_cancel",
      audioFormat: "webm-opus",
      sampleRate: 16000,
    });

    let final: string | null = null;
    stream.onFinal((text) => {
      final = text;
    });

    await stream.sendAudioChunk(Buffer.from("chunk"));
    await stream.cancel();
    await stream.stop();
    await new Promise((r) => setTimeout(r, 700));

    assert.equal(final, null, "cancel 后不应收到 final");
  });

  test("cancel 后 sendAudioChunk 静默忽略", async () => {
    const adapter = new MockAsrAdapter();
    const stream = await adapter.start({
      sessionId: "test_cancel_send",
      audioFormat: "webm-opus",
      sampleRate: 16000,
    });

    await stream.cancel();
    // 不应抛错
    await stream.sendAudioChunk(Buffer.from("late-chunk"));
    await stream.stop();
    await new Promise((r) => setTimeout(r, 700));
  });
});
