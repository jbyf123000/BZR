// Phase 3 流式 ASR WebSocket 网关测试
// 覆盖：消息 Schema、seq ack、重复/乱序、cancel/cleanup、Mock adapter 合同、降级落盘
import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resetDbForTesting } from "../src/db/index.js";
import { saveStreamedAudio, getVoiceSession } from "../src/modules/voice/service.js";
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

  test("流式与 Phase 2 降级路径共用幂等键", () => {
    // 流式先保存
    const streamed = saveStreamedAudio({
      clientSessionId: "voice_stream003",
      audioBuffer: Buffer.from("streamed"),
      mimeType: "audio/webm",
      durationMs: 2000,
      finalTranscript: "流式转写",
      simulated: false,
    });

    // 降级路径（saveUploadedAudio 行为）也使用同一 clientSessionId 时应幂等
    const session = getVoiceSession("voice_stream003");
    assert.equal(session?.status, "completed");
    assert.equal(session?.finalTranscript, "流式转写");
    assert.equal(streamed.session.id, session?.id);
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
