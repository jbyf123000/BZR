// WS gateway integration tests with real Fastify + ws + MockASR
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import websocket from "@fastify/websocket";
import WebSocket from "ws";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resetDbForTesting } from "../src/db/index.js";
import {
  registerVoiceWebSocket, createVoiceGatewayHandler,
  isValidBase64, isNonnullObject, isValidSeq,
} from "../src/modules/voice/ws-gateway.js";
import { getVoiceSession } from "../src/modules/voice/service.js";
import { createSessionValue } from "../src/modules/auth/service.js";
import { type AsrAdapter, type AsrStream, AsrConnectionError } from "../src/adapters/volcano-asr/index.js";

const COOKIE_NAME = "bzr_session";
let cidCounter = 0;
function nextCid(): string {
  const n = (++cidCounter).toString(16).padStart(12, "0");
  return `voice_${n}`;
}
function createCookie(): string {
  return createSessionValue({ userId: "t", displayName: "T", createdAt: Date.now() });
}

let app: ReturnType<typeof Fastify> | null = null;
let port = 0;
let tmpDir: string;
const sockets: WebSocket[] = [];
let savedStorageDir: string | undefined;

function dial(): WebSocket {
  const ws = new WebSocket(`ws://localhost:${port}/api/voice/stream`, {
    headers: { Cookie: `${COOKIE_NAME}=${createCookie()}` },
  });
  sockets.push(ws);
  return ws;
}
function opened(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.OPEN) return Promise.resolve();
  return new Promise((r, f) => { ws.on("open", r); ws.on("error", f); });
}
function recv(ws: WebSocket, ms = 2000): Promise<string> {
  return new Promise((r, f) => {
    const t = setTimeout(() => f(new Error("timeout")), ms);
    ws.once("message", (d) => { clearTimeout(t); r(d.toString()); });
    ws.once("error", (e) => { clearTimeout(t); f(e); });
  });
}
function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
function closeSocket(ws: WebSocket): Promise<void> {
  return new Promise((r) => {
    if (ws.readyState === WebSocket.CLOSED) { r(); return; }
    if (ws.readyState === WebSocket.CLOSING) {
      let fallbackTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => r(), 200);
      ws.once("close", () => { if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; } r(); });
      ws.once("error", () => { if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; } r(); });
      return;
    }
    ws.once("close", () => r());
    ws.once("error", () => r());
    ws.close();
  });
}
async function closeAll(): Promise<void> {
  await Promise.all(sockets.map((ws) => closeSocket(ws).catch(() => undefined)));
  sockets.length = 0;
}
function startMsg(c: string): string {
  return JSON.stringify({ type: "start", clientSessionId: c, audio: { format: "pcm", sampleRate: 16000 } });
}
function aMsg(s: string, n: number): string {
  return JSON.stringify({ type: "audio_chunk", sessionId: s, seq: n, timestampMs: 100, dataBase64: "AAAA" });
}
function stopMsg(s: string, n: number): string {
  return JSON.stringify({ type: "stop", sessionId: s, lastSeq: n });
}
function cancelMsg(s: string): string {
  return JSON.stringify({ type: "cancel", sessionId: s });
}
function parse(r: string): Record<string, unknown> { return JSON.parse(r); }

// 受控 adapter：注入 stop 后延迟 final/onError
// 默认 cancel 清除延迟 timer（防止泄漏）。
// emitAfterCancel=true 时 cancel 不清除 timer——callback 强制触发，
// 用于验证 production gateway enterTerminal fence 正确守卫 DB 状态。
class CtrlStream implements AsrStream {
  private finalCb: ((text: string) => void) | null = null;
  private errorCb: ((error: { code: string; message: string }) => void) | null = null;
  stopped = false;
  cancelled = false;
  rejectSend = false;
  received: Buffer[] = [];
  delayFinalMs = 0;
  delayErrorMs = 0;
  private delayTimer: ReturnType<typeof setTimeout> | null = null;
  /** cancel 时不清除 timer，让 callback 强制触发 */
  emitAfterCancel = false;
  /** Promise 和 resolve，回调实际触发时 resolve */
  private _callbackFired: (() => void) | null = null;
  readonly callbackFired: Promise<void>;

  constructor() {
    this.callbackFired = new Promise<void>((r) => { this._callbackFired = r; });
  }

  async sendAudioChunk(chunk: Buffer): Promise<void> {
    if (this.rejectSend) throw new AsrConnectionError("ASR_ERROR", "adapter reject");
    this.received.push(chunk);
  }
  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    if (this.delayTimer) { clearTimeout(this.delayTimer); this.delayTimer = null; }
    if (this.delayFinalMs > 0) {
      this.delayTimer = setTimeout(() => {
        this.delayTimer = null;
        this.finalCb?.("延迟识别结果");
        this._callbackFired?.();
      }, this.delayFinalMs);
    } else if (this.delayErrorMs > 0) {
      this.delayTimer = setTimeout(() => {
        this.delayTimer = null;
        this.errorCb?.({ code: "ASR_ERROR", message: "延迟错误" });
        this._callbackFired?.();
      }, this.delayErrorMs);
    } else {
      this.finalCb?.("控制适配器识别结果");
      this._callbackFired?.();
    }
  }
  async cancel(): Promise<void> {
    this.cancelled = true;
    // emitAfterCancel: 保留延迟 callback 触发（测试 gateway fence）
    // 默认: 清除 timer
    if (!this.emitAfterCancel && this.delayTimer) {
      clearTimeout(this.delayTimer);
      this.delayTimer = null;
    }
  }
  onPartial(_cb: (text: string) => void): void {}
  onFinal(cb: (text: string) => void): void { this.finalCb = cb; }
  onError(cb: (error: { code: string; message: string }) => void): void { this.errorCb = cb; }
}
class CtrlAdapter implements AsrAdapter {
  lastStream: CtrlStream | null = null;
  rejectSend = false;
  delayFinalMs = 0;
  delayErrorMs = 0;
  startDelayMs = 0;
  emitAfterCancel = false;
  async start(_input: { sessionId: string; audioFormat: string; sampleRate: number }): Promise<AsrStream> {
    if (this.startDelayMs > 0) {
      await wait(this.startDelayMs);
    }
    const s = new CtrlStream();
    s.rejectSend = this.rejectSend;
    s.delayFinalMs = this.delayFinalMs;
    s.delayErrorMs = this.delayErrorMs;
    s.emitAfterCancel = this.emitAfterCancel;
    this.lastStream = s;
    return s;
  }
}

before(async () => {
  savedStorageDir = process.env.AUDIO_STORAGE_DIR;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wgw-"));
  process.env.AUDIO_STORAGE_DIR = tmpDir;
  resetDbForTesting(":memory:");
  app = Fastify();
  await app.register(websocket);
  registerVoiceWebSocket(app);
  await app.listen({ port: 0, host: "127.0.0.1" });
  port = (app.addresses()[0] as { port: number }).port;
});

after(async () => {
  await closeAll();
  if (app) {
    try {
      const wss = (app as any).websocketServer;
      if (wss) for (const c of wss.clients) c.close();
    } catch { /* ignore */ }
    await app.close();
    app = null;
  }
  resetDbForTesting();
  if (tmpDir) { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} }
  if (savedStorageDir !== undefined) {
    process.env.AUDIO_STORAGE_DIR = savedStorageDir;
  } else {
    delete process.env.AUDIO_STORAGE_DIR;
  }
});

describe("lifecycle", () => {
  test("normal start/audio/stop/final", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(aMsg(sid, 1));
    assert.equal((parse(await recv(ws)) as any).type, "ack");
    ws.send(stopMsg(sid, 1));
    assert.equal((parse(await recv(ws)) as any).type, "final_transcript");
    await closeSocket(ws);
  });
});

describe("seq", () => {
  test("duplicate seq idempotent ack", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(aMsg(sid, 1)); await recv(ws);
    ws.send(aMsg(sid, 1));
    assert.equal((parse(await recv(ws)) as any).type, "ack");
    await closeSocket(ws);
  });
  test("skip seq rejected", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(aMsg(sid, 5));
    assert.equal((parse(await recv(ws)) as any).code, "INVALID_SEQ");
    await closeSocket(ws);
  });
  test("seq ordering one-at-a-time", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(aMsg(sid, 1));
    assert.equal((parse(await recv(ws)) as any).type, "ack");
    ws.send(aMsg(sid, 2));
    assert.equal((parse(await recv(ws)) as any).type, "ack");
    ws.send(stopMsg(sid, 2));
    assert.equal((parse(await recv(ws)) as any).type, "final_transcript");
    await closeSocket(ws);
  });
});

describe("stop/cancel", () => {
  test("cancel produces cancelled status", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(cancelMsg(sid));
    assert.equal((parse(await recv(ws)) as any).type, "cancelled");
    assert.equal(getVoiceSession(sid)?.status, "cancelled");
    await closeSocket(ws);
  });
  test("wrong sessionId rejected", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid())); await recv(ws);
    ws.send(aMsg("bad_sid", 1));
    assert.equal((parse(await recv(ws)) as any).code, "INVALID_SESSION");
    await closeSocket(ws);
  });
  test("negative lastSeq rejected", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(JSON.stringify({ type: "stop", sessionId: sid, lastSeq: -1 }));
    assert.equal((parse(await recv(ws)) as any).code, "INVALID_MESSAGE");
    await closeSocket(ws);
  });
  test("lastSeq mismatch rejected", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(aMsg(sid, 1)); await recv(ws);
    ws.send(stopMsg(sid, 99));
    assert.equal((parse(await recv(ws)) as any).code, "INVALID_MESSAGE");
    await closeSocket(ws);
  });
  test("cancel after stop is idempotent", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(aMsg(sid, 1)); await recv(ws);
    ws.send(stopMsg(sid, 1));
    await recv(ws); // final
    ws.send(cancelMsg(sid));
    assert.equal(getVoiceSession(sid)?.status, "completed");
    await closeSocket(ws);
  });
});

describe("validation", () => {
  test("invalid clientSessionId rejected", async () => {
    const ws = dial(); await opened(ws);
    ws.send(JSON.stringify({ type: "start", clientSessionId: "bad", audio: { format: "pcm", sampleRate: 16000 } }));
    assert.equal((parse(await recv(ws)) as any).code, "INVALID_MESSAGE");
    await closeSocket(ws);
  });
  test("invalid base64 rejected", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(JSON.stringify({ type: "audio_chunk", sessionId: sid, seq: 1, timestampMs: 100, dataBase64: "invalid@@@" }));
    assert.equal((parse(await recv(ws)) as any).code, "INVALID_MESSAGE");
    await closeSocket(ws);
  });
  test("missing timestampMs rejected", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(JSON.stringify({ type: "audio_chunk", sessionId: sid, seq: 1, dataBase64: "AAAA" }));
    assert.equal((parse(await recv(ws)) as any).code, "INVALID_MESSAGE");
    await closeSocket(ws);
  });
});

describe("identity & terminal", () => {
  test("new connection replaces old", async () => {
    const cid = nextCid();
    const ws1 = dial(); await opened(ws1);
    ws1.send(startMsg(cid));
    const sid = (parse(await recv(ws1)) as any).sessionId;
    ws1.send(aMsg(sid, 1)); await recv(ws1);
    const ws2 = dial(); await opened(ws2);
    ws2.send(startMsg(cid)); await recv(ws2);
    ws2.send(aMsg(sid, 1)); await recv(ws2);
    ws2.send(stopMsg(sid, 1));
    assert.equal((parse(await recv(ws2)) as any).type, "final_transcript");
    await closeSocket(ws1);
    await wait(30);
    assert.equal(getVoiceSession(sid)?.status, "completed");
    await closeSocket(ws2);
  });
  test("cancel not overwritten by close", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(cancelMsg(sid)); await recv(ws);
    await closeSocket(ws);
    await wait(30);
    assert.equal(getVoiceSession(sid)?.status, "cancelled");
  });
  test("old socket close does not affect new session", async () => {
    const cid = nextCid();
    const ws1 = dial(); await opened(ws1);
    ws1.send(startMsg(cid));
    const sid = (parse(await recv(ws1)) as any).sessionId;
    ws1.send(aMsg(sid, 1)); await recv(ws1);
    const ws2 = dial(); await opened(ws2);
    ws2.send(startMsg(cid)); await recv(ws2);
    await closeSocket(ws1);
    ws2.send(aMsg(sid, 1)); await recv(ws2);
    ws2.send(stopMsg(sid, 1));
    assert.equal((parse(await recv(ws2)) as any).type, "final_transcript");
    assert.equal(getVoiceSession(sid)?.status, "completed");
    await closeSocket(ws2);
  });
  test("close before stop -> failed not completed", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(aMsg(sid, 1)); await recv(ws);
    await closeSocket(ws);
    await wait(30);
    assert.equal(getVoiceSession(sid)?.status, "failed");
  });

  test("disconnect then reconnect same CID -> replay seq=1 + final", async () => {
    const cid = nextCid();
    // 第一次：start→audio→close（DB 标记为 failed）
    const ws1 = dial(); await opened(ws1);
    ws1.send(startMsg(cid));
    const sid = (parse(await recv(ws1)) as any).sessionId;
    ws1.send(aMsg(sid, 1)); await recv(ws1);
    await closeSocket(ws1);
    await wait(30);
    assert.equal(getVoiceSession(sid)?.status, "failed");

    // 第二次：同一 CID 重连→session_started→replay seq=1→stop→final
    const ws2 = dial(); await opened(ws2);
    ws2.send(startMsg(cid));
    const sess2 = parse(await recv(ws2));
    assert.equal(sess2.type, "session_started");
    assert.equal(sess2.clientSessionId, cid);
    assert.equal(sess2.sessionId, sid); // 同一 DB row
    // replay seq=1
    ws2.send(aMsg(sid, 1));
    const ack2 = parse(await recv(ws2));
    assert.equal(ack2.type, "ack");
    // stop
    ws2.send(stopMsg(sid, 1));
    const final2 = parse(await recv(ws2));
    assert.equal(final2.type, "final_transcript");
    assert.equal(getVoiceSession(sid)?.status, "completed");
    await closeSocket(ws2);
  });

  test("ASR failed close disconnects -> WS_DISCONNECT not ASR_ERROR", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(aMsg(sid, 1)); await recv(ws);
    await closeSocket(ws);
    await wait(30);
    assert.equal(getVoiceSession(sid)?.status, "failed");
    assert.equal(getVoiceSession(sid)?.errorCode, "WS_DISCONNECT");
  });

  test("empty audio stop -> DB stays started/failed not completed", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(JSON.stringify({ type: "stop", sessionId: sid, lastSeq: 0 }));
    const resp = parse(await recv(ws));
    assert.equal(resp.type, "error");
    assert.equal(getVoiceSession(sid)?.status, "failed");
    assert.equal(getVoiceSession(sid)?.finalTranscript, null);
    await closeSocket(ws);
  });

  test("WS_DISCONNECT failed -> completed via stream -> errorCode cleared to null", async () => {
    const ws = dial(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(aMsg(sid, 1)); await recv(ws);
    // close 触发 WS_DISCONNECT failed
    await closeSocket(ws);
    await wait(30);
    assert.equal(getVoiceSession(sid)?.status, "failed");
    assert.equal(getVoiceSession(sid)?.errorCode, "WS_DISCONNECT");
    // Phase 2 上传完成（模拟 saveUploadedAudio）
    const { saveUploadedAudio } = await import("../src/modules/voice/service.js");
    saveUploadedAudio({
      clientSessionId: sid,
      audioBuffer: Buffer.from("phase2-completed-audio"),
      mimeType: "audio/webm",
      durationMs: 2000,
    });
    const s = getVoiceSession(sid);
    assert.equal(s?.status, "completed");
    assert.equal(s?.errorCode, null); // 升级为 completed 后清除
    assert.equal(s?.errorMessage, null);
  });

});

describe("production helpers", () => {
  test("isValidSeq", () => {
    assert.ok(isValidSeq(0)); assert.ok(isValidSeq(1));
    assert.equal(isValidSeq(-1), false); assert.equal(isValidSeq(1.5), false);
  });
  test("isNonnullObject", () => {
    assert.equal(isNonnullObject(null), false);
    assert.equal(isNonnullObject([1, 2, 3]), false);
    assert.equal(isNonnullObject({ type: "start" }), true);
  });
  test("isValidBase64", () => {
    assert.ok(isValidBase64("AAAA"));
    assert.equal(isValidBase64(""), false);
    assert.equal(isValidBase64("AAA"), false);
  });
});

// === 受控 adapter 测试 ===
let ctrlApp: ReturnType<typeof Fastify> | null = null;
let ctrlPort = 0;
let ctrlTmpDir: string;
const ctrlAdapter = new CtrlAdapter();

describe("controlled adapter", () => {
  before(async () => {
    ctrlTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wgw-ctrl-"));
    process.env.AUDIO_STORAGE_DIR = ctrlTmpDir;
    resetDbForTesting(":memory:");
    ctrlApp = Fastify();
    await ctrlApp.register(websocket);
    ctrlApp.get("/api/voice/stream", { websocket: true }, createVoiceGatewayHandler(ctrlAdapter, { finalTimeoutMs: 200 }));
    await ctrlApp.listen({ port: 0, host: "127.0.0.1" });
    ctrlPort = (ctrlApp.addresses()[0] as { port: number }).port;
  });

  after(async () => {
    // 清理受控 adapter 的延迟计时器和 flag
    ctrlAdapter.delayFinalMs = 0;
    ctrlAdapter.delayErrorMs = 0;
    ctrlAdapter.rejectSend = false;
    ctrlAdapter.emitAfterCancel = false;
    ctrlAdapter.startDelayMs = 0;
    await closeAll();
    if (ctrlApp) {
      try {
        const wss = (ctrlApp as any).websocketServer;
        if (wss) for (const c of wss.clients) c.close();
      } catch { /* ignore */ }
      await ctrlApp.close();
      ctrlApp = null;
    }
    resetDbForTesting();
    if (ctrlTmpDir) { try { fs.rmSync(ctrlTmpDir, { recursive: true, force: true }); } catch {} }
  });

  function dialCtrl(): WebSocket {
    const ws = new WebSocket(`ws://localhost:${ctrlPort}/api/voice/stream`, {
      headers: { Cookie: `${COOKIE_NAME}=${createCookie()}` },
    });
    sockets.push(ws);
    return ws;
  }

  test("send reject => error + failed + reconnect blocked", async () => {
    ctrlAdapter.rejectSend = true;
    const ws1 = dialCtrl(); await opened(ws1);
    ws1.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws1)) as any).sessionId;
    ws1.send(aMsg(sid, 1));
    let rejectMsg = parse(await recv(ws1));
    if (rejectMsg.type === "ack") rejectMsg = parse(await recv(ws1));
    assert.equal(rejectMsg.type, "error");
    const session1 = getVoiceSession(sid);
    assert.equal(session1?.status, "failed");
    assert.equal(session1?.errorCode, "ASR_ERROR");
    await closeSocket(ws1);

    // ASR_ERROR failed sessions reject reconnect
    const ws2 = dialCtrl(); await opened(ws2);
    ws2.send(startMsg(sid));
    const resp = parse(await recv(ws2));
    assert.equal(resp.code, "INVALID_SESSION");
    await closeSocket(ws2);
    ctrlAdapter.rejectSend = false;
  });

  test("no-final timeout => failed + NULL transcript + audio retained", async () => {
    ctrlAdapter.delayFinalMs = 500; // 超过 200ms finalTimeout
    ctrlAdapter.delayErrorMs = 0;
    const ws = dialCtrl(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(aMsg(sid, 1)); await recv(ws);
    ws.send(stopMsg(sid, 1));
    assert.equal((parse(await recv(ws)) as any).type, "error");
    assert.equal(getVoiceSession(sid)?.status, "failed");
    assert.equal(getVoiceSession(sid)?.finalTranscript, null);
    assert.ok(getVoiceSession(sid)?.audioPath);
    await closeSocket(ws);
    ctrlAdapter.delayFinalMs = 0;
  });

  test("cancel stop scheduled delayFinal -> callback fires -> DB stays cancelled, no final sent", async () => {
    ctrlAdapter.delayFinalMs = 150;
    // emitAfterCancel: cancel 后 timer 仍保留，callback 强制触发
    ctrlAdapter.emitAfterCancel = true;
    const ws = dialCtrl(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(aMsg(sid, 1)); await recv(ws); // ack
    ws.send(stopMsg(sid, 1));
    ws.send(cancelMsg(sid));
    const msg = parse(await recv(ws));
    assert.equal(msg.type, "cancelled");

    // 获取 CtrlStream 引用，await callback 实际触发信号
    const stream = ctrlAdapter.lastStream;
    assert.ok(stream, "should have a stream reference");
    await stream!.callbackFired;
    // callback 已触发。gateway enterTerminal fence 应已抑制它。
    // 断言无 final 消息到达客户端
    const late = await recv(ws, 200).then((m) => m, () => null);
    assert.equal(late, null, `unexpected message after cancel+fired callback: ${(late || "").substring(0, 40)}`);
    // DB 不可逆
    assert.equal(getVoiceSession(sid)?.status, "cancelled");
    await closeSocket(ws);
    ctrlAdapter.delayFinalMs = 0;
    ctrlAdapter.emitAfterCancel = false;
  });

  test("cancel stop scheduled delay onError -> callback fires -> DB stays cancelled, no error sent", async () => {
    ctrlAdapter.delayErrorMs = 150;
    ctrlAdapter.emitAfterCancel = true;
    const ws = dialCtrl(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(aMsg(sid, 1)); await recv(ws); // ack
    ws.send(stopMsg(sid, 1));
    ws.send(cancelMsg(sid));
    const msg = parse(await recv(ws));
    assert.equal(msg.type, "cancelled");

    const stream = ctrlAdapter.lastStream;
    assert.ok(stream, "should have a stream reference");
    await stream!.callbackFired;
    // callback 已触发。gateway fence 已守卫。
    const late = await recv(ws, 200).then((m) => m, () => null);
    assert.equal(late, null, `unexpected message after cancel+fired error callback: ${(late || "").substring(0, 40)}`);
    assert.equal(getVoiceSession(sid)?.status, "cancelled");
    await closeSocket(ws);
    ctrlAdapter.delayErrorMs = 0;
    ctrlAdapter.emitAfterCancel = false;
  });

  test("ASR_ERROR failed -> completed via Phase 2 upload -> errorCode cleared to null", async () => {
    const cid = nextCid();
    ctrlAdapter.rejectSend = true;
    const ws = dialCtrl(); await opened(ws);
    ws.send(startMsg(cid));
    const sid = (parse(await recv(ws)) as any).sessionId;
    ws.send(aMsg(sid, 1));
    await recv(ws); // error
    await closeSocket(ws);
    await wait(30);
    assert.equal(getVoiceSession(sid)?.status, "failed");
    assert.equal(getVoiceSession(sid)?.errorCode, "ASR_ERROR");
    // Phase 2 上传完成
    const { saveUploadedAudio } = await import("../src/modules/voice/service.js");
    saveUploadedAudio({
      clientSessionId: sid,
      audioBuffer: Buffer.from("phase2-audio"),
      mimeType: "audio/webm",
      durationMs: 1500,
    });
    const s = getVoiceSession(sid);
    assert.equal(s?.status, "completed");
    assert.equal(s?.errorCode, null);
    assert.equal(s?.errorMessage, null);
    ctrlAdapter.rejectSend = false;
  });

  test("WS_DISCONNECT recover -> ASR error upgrade -> 3rd reconnect blocked", async () => {
    const cid = nextCid();
    // 第 1 次：纯 WS 断线（WS_DISCONNECT，允许重连）
    const ws1 = dialCtrl(); await opened(ws1);
    ws1.send(startMsg(cid));
    const sid = (parse(await recv(ws1)) as any).sessionId;
    ws1.send(aMsg(sid, 1)); await recv(ws1);
    await closeSocket(ws1);
    await wait(30);
    assert.equal(getVoiceSession(sid)?.status, "failed");
    assert.equal(getVoiceSession(sid)?.errorCode, "WS_DISCONNECT");
    assert.ok(getVoiceSession(sid)?.audioPath); // 音频已保留

    // 第 2 次：重连（合法）→ ASR send reject → DB errorCode 升级为 ASR_ERROR
    ctrlAdapter.rejectSend = true;
    const ws2 = dialCtrl(); await opened(ws2);
    ws2.send(startMsg(cid));
    await recv(ws2); // session_started
    ws2.send(aMsg(sid, 1));
    let err2 = parse(await recv(ws2));
    if (err2.type === "ack") err2 = parse(await recv(ws2));
    assert.equal(err2.type, "error");
    await closeSocket(ws2);
    await wait(30);
    assert.equal(getVoiceSession(sid)?.status, "failed");
    assert.equal(getVoiceSession(sid)?.errorCode, "ASR_ERROR");
    // 音频仍保留（第二阶段积累音频）
    assert.ok(getVoiceSession(sid)?.audioPath);

    // 第 3 次：应被拒绝（ASR_ERROR 不可恢复）
    const ws3 = dialCtrl(); await opened(ws3);
    ws3.send(startMsg(cid));
    const err3 = parse(await recv(ws3));
    assert.equal(err3.code, "INVALID_SESSION");
    await closeSocket(ws3);
    ctrlAdapter.rejectSend = false;
  });

  test("session_started before slow ASR attach, early audio is replayed", async () => {
    ctrlAdapter.lastStream = null;
    ctrlAdapter.startDelayMs = 120;
    const ws = dialCtrl(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const started = parse(await recv(ws));
    assert.equal(started.type, "session_started");
    assert.equal(ctrlAdapter.lastStream, null);
    const sid = typeof started.sessionId === "string" ? started.sessionId : "";
    assert.ok(sid);
    ws.send(aMsg(sid, 1));
    assert.equal(parse(await recv(ws)).type, "ack");
    const attachedAt = Date.now() + 1000;
    while (!ctrlAdapter.lastStream && Date.now() < attachedAt) {
      await wait(10);
    }
    assert.ok(ctrlAdapter.lastStream);
    ws.send(stopMsg(sid, 1));
    const final = parse(await recv(ws));
    assert.equal(final.type, "final_transcript");
    assert.equal(ctrlAdapter.lastStream.received.length, 1);
    await closeSocket(ws);
    ctrlAdapter.startDelayMs = 0;
  });

  test("stop before ASR attach still waits and returns final", async () => {
    ctrlAdapter.lastStream = null;
    ctrlAdapter.startDelayMs = 120;
    const ws = dialCtrl(); await opened(ws);
    ws.send(startMsg(nextCid()));
    const sid = (parse(await recv(ws)) as { sessionId: string }).sessionId;
    ws.send(aMsg(sid, 1));
    assert.equal((parse(await recv(ws)) as { type: string }).type, "ack");
    ws.send(stopMsg(sid, 1));
    const final = parse(await recv(ws, 2000));
    assert.equal(final.type, "final_transcript");
    assert.notEqual(final.type, "error");
    await closeSocket(ws);
    ctrlAdapter.startDelayMs = 0;
  });
});
