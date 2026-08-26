// 火山二进制协议帧封装/解析单元测试（无需真实凭据）
// 测试目标：buildFrame / buildFullClientRequest / buildAudioOnlyRequest / parseFrame / mapVolcanoErrorCode
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { WebSocketServer } from "ws";
import config from "../src/config/index.js";
import type { AsrStream } from "../src/adapters/volcano-asr/index.js";
import {
  buildFrame,
  buildFullClientRequest,
  buildAudioOnlyRequest,
  parseFrame,
  mapVolcanoErrorCode,
  MSG_TYPE_FULL_CLIENT_REQUEST,
  MSG_TYPE_AUDIO_ONLY_REQUEST,
  MSG_TYPE_FULL_SERVER_RESPONSE,
  MSG_TYPE_ERROR,
  FLAG_NO_SEQUENCE,
  FLAG_POSITIVE_SEQUENCE,
  FLAG_NEGATIVE_SEQUENCE,
  FLAG_LAST_PACKET_NO_SEQ,
  SERIALIZATION_JSON,
  SERIALIZATION_NONE,
  COMPRESSION_NONE,
  AsrConnectionError,
  buildVolcanoHeaders,
  buildVolcanoRequestPayload,
  createAsrAdapter,
  MockAsrAdapter,
  shouldEmitFinalResponse,
  VolcanoAsrAdapter,
} from "../src/adapters/volcano-asr/index.js";

describe("火山协议帧封装", () => {
  test("buildFrame 通用结构：header 4 字节 + 大端长度 + payload", () => {
    const payload = Buffer.from([0x01, 0x02, 0x03]);
    const frame = buildFrame(
      MSG_TYPE_AUDIO_ONLY_REQUEST,
      FLAG_NO_SEQUENCE,
      SERIALIZATION_NONE,
      COMPRESSION_NONE,
      payload,
    );

    assert.equal(frame.length, 4 + 4 + 3);
    // Byte 0: version=0b0001, headerSize=0b0001 → 0b00010001 = 0x11
    assert.equal(frame[0], 0b00010001);
    // Byte 1: messageType=0b0010 高 4 位, flags=0b0000 低 4 位
    assert.equal(frame[1] >> 4, MSG_TYPE_AUDIO_ONLY_REQUEST);
    assert.equal(frame[1] & 0x0f, FLAG_NO_SEQUENCE);
    // Byte 2: serialization=0, compression=0
    assert.equal(frame[2], 0x00);
    // Byte 3: reserved
    assert.equal(frame[3], 0x00);
    // 长度字段大端
    assert.equal(frame.readUInt32BE(4), 3);
    // payload
    assert.deepEqual(frame.subarray(8), payload);
  });

  test("buildFullClientRequest：JSON 序列化 + 无 sequence", () => {
    const meta = { user: { uid: "test" }, audio: { format: "pcm", rate: 16000 } };
    const frame = buildFullClientRequest(meta);

    assert.equal(frame[0], 0b00010001);
    assert.equal(frame[1] >> 4, MSG_TYPE_FULL_CLIENT_REQUEST);
    assert.equal(frame[1] & 0x0f, FLAG_NO_SEQUENCE);
    assert.equal(frame[2] >> 4, SERIALIZATION_JSON);

    const payloadSize = frame.readUInt32BE(4);
    const payload = frame.subarray(8, 8 + payloadSize);
    const parsed = JSON.parse(payload.toString("utf-8")) as typeof meta;
    assert.equal(parsed.user.uid, "test");
    assert.equal(parsed.audio.rate, 16000);
  });

  test("buildAudioOnlyRequest 正 sequence：flags=0b0001，含 4 字节大端 seq", () => {
    const audio = Buffer.alloc(6400, 0x7f);
    const frame = buildAudioOnlyRequest(audio, 5, false);

    assert.equal(frame[1] >> 4, MSG_TYPE_AUDIO_ONLY_REQUEST);
    assert.equal(frame[1] & 0x0f, FLAG_POSITIVE_SEQUENCE);
    // seq 在 header 后
    assert.equal(frame.readInt32BE(4), 5);
    // 长度与 payload 在 seq 后
    assert.equal(frame.readUInt32BE(8), 6400);
    assert.equal(frame.length, 4 + 4 + 4 + 6400);
  });

  test("buildAudioOnlyRequest 负 sequence 最后一包：flags=0b0011", () => {
    const frame = buildAudioOnlyRequest(Buffer.alloc(0), -10, true);

    assert.equal(frame[1] & 0x0f, FLAG_NEGATIVE_SEQUENCE);
    assert.equal(frame.readInt32BE(4), -10);
    assert.equal(frame.readUInt32BE(8), 0);
  });

  test("buildAudioOnlyRequest 无 sequence 最后一包：flags=0b0010", () => {
    const frame = buildAudioOnlyRequest(Buffer.alloc(0), null, true);
    assert.equal(frame[1] & 0x0f, FLAG_LAST_PACKET_NO_SEQ);
  });

  test("buildAudioOnlyRequest 无 sequence 普通包：flags=0b0000，无 seq 字段", () => {
    const audio = Buffer.from([0xaa, 0xbb]);
    const frame = buildAudioOnlyRequest(audio, null, false);

    assert.equal(frame[1] & 0x0f, FLAG_NO_SEQUENCE);
    assert.equal(frame.readUInt32BE(4), 2);
    assert.deepEqual(frame.subarray(8), audio);
  });
});

describe("火山连接请求合同", () => {
  test("优化双向流式请求启用 nonstream 以提供 definite", () => {
    const payload = buildVolcanoRequestPayload();

    assert.equal(payload.request.enable_nonstream, true);
    assert.equal(payload.request.result_type, "full");
    assert.equal(payload.audio.format, "pcm");
  });

  test("新版控制台使用 X-Api-Key，且不发送旧版凭据头", () => {
    const headers = buildVolcanoHeaders({
      appId: "app-id",
      accessKey: "",
      resourceId: "resource-id",
      requestId: "request-id",
    });

    assert.deepEqual(headers, {
      "X-Api-Resource-Id": "resource-id",
      "X-Api-Request-Id": "request-id",
      "X-Api-Sequence": "-1",
      "X-Api-Key": "app-id",
    });
    assert.equal("Authorization" in headers, false);
  });

  test("旧版控制台使用 App Key 和 Access Key 头", () => {
    const headers = buildVolcanoHeaders({
      appId: "app-id",
      accessKey: "access-token",
      resourceId: "resource-id",
      requestId: "request-id",
    });

    assert.deepEqual(headers, {
      "X-Api-Resource-Id": "resource-id",
      "X-Api-Request-Id": "request-id",
      "X-Api-Sequence": "-1",
      "X-Api-App-Key": "app-id",
      "X-Api-Access-Key": "access-token",
    });
    assert.equal("Authorization" in headers, false);
  });

  test("豆包 2.0 小时版有 Access Token 时走旧控制台鉴权头", () => {
    const headers = buildVolcanoHeaders({
      appId: "app-id",
      accessKey: "access-token",
      resourceId: "volc.seedasr.sauc.duration",
      requestId: "request-id",
    });

    assert.deepEqual(headers, {
      "X-Api-Resource-Id": "volc.seedasr.sauc.duration",
      "X-Api-Request-Id": "request-id",
      "X-Api-Sequence": "-1",
      "X-Api-App-Key": "app-id",
      "X-Api-Access-Key": "access-token",
    });
    assert.equal("X-Api-Key" in headers, false);
  });

  test("final 只在 stop 后收到 definite 的非空结果时触发", () => {
    const definite = [{ definite: true }];

    assert.equal(shouldEmitFinalResponse(true, "已完成", definite), true);
    assert.equal(shouldEmitFinalResponse(false, "已完成", definite), false);
    assert.equal(shouldEmitFinalResponse(true, "", definite), false);
    assert.equal(shouldEmitFinalResponse(true, "已完成", [{ definite: false }]), false);
  });
});

describe("VolcanoAsrAdapter 本地生产链路", () => {
  test("经真实 WebSocket 握手、首帧、音频、停止和最终响应触发一次 final", async () => {
    const originalConfig = {
      appId: config.VOLCANO_ASR_APP_ID,
      accessKey: config.VOLCANO_ASR_ACCESS_KEY,
      wsUrl: config.VOLCANO_ASR_WS_URL,
      resourceId: config.VOLCANO_ASR_RESOURCE_ID,
    };
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    const listening = Promise.withResolvers<void>();
    wss.once("listening", listening.resolve);
    wss.once("error", listening.reject);
    await listening.promise;
    const address = wss.address();
    assert.ok(address && typeof address !== "string");
    let stream: AsrStream | undefined;
    let clientClosed: Promise<void> | undefined;
    let finalCallbackCount = 0;
    let fullRequestSeen = false;
    let audioSeen = false;
    let stopSeen = false;
    let finalResponseSent = false;
    const observed = Promise.withResolvers<void>();
    // 本机 WebSocket 集成链路没有可替换的计时器；deadline 防止回归时永久等待事件。
    const deadline = Promise.withResolvers<never>();
    const deadlineTimer = setTimeout(() => {
      deadline.reject(new Error("本地 Volcano adapter 链路在 2000ms 内未完成"));
    }, 2000);

    config.VOLCANO_ASR_APP_ID = "local-app-id";
    config.VOLCANO_ASR_ACCESS_KEY = "local-access-token";
    config.VOLCANO_ASR_WS_URL = `ws://127.0.0.1:${address.port}`;
    const resourceDesc = Object.getOwnPropertyDescriptor(
      config,
      "VOLCANO_ASR_RESOURCE_ID",
    );
    Object.defineProperty(config, "VOLCANO_ASR_RESOURCE_ID", {
      configurable: true,
      enumerable: true,
      get: () => "local-resource-id",
    });

    wss.on("connection", (socket, request) => {
      const closed = Promise.withResolvers<void>();
      socket.once("close", closed.resolve);
      clientClosed = closed.promise;
      try {
        assert.equal(request.headers["x-api-app-key"], "local-app-id");
        assert.equal(request.headers["x-api-access-key"], "local-access-token");
        assert.equal(request.headers.authorization, undefined);
      } catch (error) {
        observed.reject(error as Error);
      }

      socket.on("message", (data) => {
        try {
          const frame = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data);
          const messageType = frame[1] >> 4;
          const flags = frame[1] & 0x0f;

          if (messageType === MSG_TYPE_FULL_CLIENT_REQUEST) {
            const payloadSize = frame.readUInt32BE(4);
            assert.equal(frame.length, 8 + payloadSize);
            const payload = JSON.parse(frame.subarray(8).toString("utf-8")) as {
              audio: { format: string; rate: number; bits: number; channel: number };
              request: { enable_nonstream: boolean };
            };
            assert.equal(payload.request.enable_nonstream, true);
            assert.deepEqual(payload.audio, {
              format: "pcm",
              rate: 16000,
              bits: 16,
              channel: 1,
              codec: "raw",
            });
            fullRequestSeen = true;
            return;
          }

          assert.equal(messageType, MSG_TYPE_AUDIO_ONLY_REQUEST);
          if (flags === FLAG_POSITIVE_SEQUENCE) {
            assert.equal(frame.readInt32BE(4), 2);
            assert.equal(frame.readUInt32BE(8), 4);
            audioSeen = true;
            return;
          }

          assert.equal(flags, FLAG_NEGATIVE_SEQUENCE);
          assert.equal(frame.readInt32BE(4), -3);
          assert.equal(frame.readUInt32BE(8), 0);
          assert.equal(fullRequestSeen, true);
          assert.equal(audioSeen, true);
          stopSeen = true;

          const payload = Buffer.from(JSON.stringify({
            result: { text: "本地最终结果", utterances: [{ definite: true }] },
          }), "utf-8");
          const header = Buffer.from([
            0b00010001,
            (MSG_TYPE_FULL_SERVER_RESPONSE << 4) | FLAG_NEGATIVE_SEQUENCE,
            SERIALIZATION_JSON << 4,
            0,
          ]);
          const sequence = Buffer.alloc(4);
          sequence.writeInt32BE(-1, 0);
          const payloadSize = Buffer.alloc(4);
          payloadSize.writeUInt32BE(payload.length, 0);
          socket.send(Buffer.concat([header, sequence, payloadSize, payload]));
          finalResponseSent = true;
          observed.resolve();
        } catch (error) {
          observed.reject(error as Error);
        }
      });
    });

    try {
      stream = await Promise.race([
        new VolcanoAsrAdapter().start({
          sessionId: "local-volcano-session",
          audioFormat: "pcm",
          sampleRate: 16000,
        }),
        deadline.promise,
      ]);
      const finalText = Promise.withResolvers<string>();
      stream.onFinal((text) => {
        finalCallbackCount += 1;
        finalText.resolve(text);
      });
      stream.onError((error) => finalText.reject(new Error(error.code)));

      await stream.sendAudioChunk(Buffer.alloc(4));
      await stream.stop();
      const [text] = await Promise.race([
        Promise.all([finalText.promise, observed.promise]),
        deadline.promise,
      ]);
      assert.equal(text, "本地最终结果");
      assert.equal(finalCallbackCount, 1);
      assert.equal(fullRequestSeen, true);
      assert.equal(audioSeen, true);
      assert.equal(stopSeen, true);
      assert.equal(finalResponseSent, true);
    } finally {
      clearTimeout(deadlineTimer);
      try {
        await stream?.cancel();
        if (!stream) {
          for (const client of wss.clients) client.close();
        }
        if (clientClosed) await clientClosed;
        for (const client of wss.clients) client.close();
        const serverClosed = Promise.withResolvers<void>();
        wss.close((error) => error ? serverClosed.reject(error) : serverClosed.resolve());
        await serverClosed.promise;
      } finally {
        config.VOLCANO_ASR_APP_ID = originalConfig.appId;
        config.VOLCANO_ASR_ACCESS_KEY = originalConfig.accessKey;
        config.VOLCANO_ASR_WS_URL = originalConfig.wsUrl;
        if (resourceDesc) {
          Object.defineProperty(config, "VOLCANO_ASR_RESOURCE_ID", resourceDesc);
        }
      }
    }
  });
});

describe("火山协议帧解析", () => {
  test("parseFrame 解析 Full Server Response", () => {
    const responseJson = { result: { text: "你好" } };
    const frame = buildFrame(
      MSG_TYPE_FULL_SERVER_RESPONSE,
      FLAG_NO_SEQUENCE,
      SERIALIZATION_JSON,
      COMPRESSION_NONE,
      Buffer.from(JSON.stringify(responseJson), "utf-8"),
    );

    const parsed = parseFrame(frame);
    assert.ok(parsed);
    assert.equal(parsed.messageType, MSG_TYPE_FULL_SERVER_RESPONSE);
    const json = JSON.parse(parsed.payload.toString("utf-8")) as typeof responseJson;
    assert.equal(json.result.text, "你好");
  });

  test("parseFrame 解析带 sequence 的响应帧", () => {
    const payload = Buffer.from("test-payload");
    const header = Buffer.alloc(4);
    header[0] = 0b00010001;
    header[1] = (MSG_TYPE_FULL_SERVER_RESPONSE << 4) | FLAG_POSITIVE_SEQUENCE;
    header[2] = 0x00;
    header[3] = 0x00;
    const seqBuf = Buffer.alloc(4);
    seqBuf.writeInt32BE(42, 0);
    const sizeBuf = Buffer.alloc(4);
    sizeBuf.writeUInt32BE(payload.length, 0);
    const frame = Buffer.concat([header, seqBuf, sizeBuf, payload]);

    const parsed = parseFrame(frame);
    assert.ok(parsed);
    assert.equal(parsed.sequence, 42);
    assert.deepEqual(parsed.payload, payload);
  });

  test("parseFrame 解析 Error Message：errorCode + payload", () => {
    const errPayload = Buffer.from("server busy", "utf-8");
    const header = Buffer.alloc(4);
    header[0] = 0b00010001;
    header[1] = (MSG_TYPE_ERROR << 4) | FLAG_NO_SEQUENCE;
    header[2] = 0x00;
    header[3] = 0x00;
    const codeBuf = Buffer.alloc(4);
    codeBuf.writeUInt32BE(55000031, 0);
    const sizeBuf = Buffer.alloc(4);
    sizeBuf.writeUInt32BE(errPayload.length, 0);
    const frame = Buffer.concat([header, codeBuf, sizeBuf, errPayload]);

    const parsed = parseFrame(frame);
    assert.ok(parsed);
    assert.equal(parsed.messageType, MSG_TYPE_ERROR);
    assert.equal(parsed.errorCode, 55000031);
    assert.equal(parsed.payload.toString("utf-8"), "server busy");
  });

  test("parseFrame 对截断数据返回 null", () => {
    assert.equal(parseFrame(Buffer.alloc(2)), null);
    assert.equal(parseFrame(Buffer.alloc(4)), null); // 无长度字段
    const header = Buffer.alloc(8);
    header[1] = (MSG_TYPE_FULL_SERVER_RESPONSE << 4) | FLAG_NO_SEQUENCE;
    header.writeUInt32BE(100, 4); // 声明 100 字节但无 payload
    assert.equal(parseFrame(header), null);
  });

  test("parseFrame 严格校验 version 字段", () => {
    const payload = Buffer.from("test");
    const frame = buildFrame(MSG_TYPE_FULL_SERVER_RESPONSE, FLAG_NO_SEQUENCE, SERIALIZATION_JSON, COMPRESSION_NONE, payload);
    // 篡改 version 为 2
    const bad = Buffer.from(frame);
    bad[0] = (2 << 4) | 0b0001;
    assert.equal(parseFrame(bad), null);
  });

  test("parseFrame 严格校验 headerSize 字段", () => {
    const payload = Buffer.from("test");
    const frame = buildFrame(MSG_TYPE_FULL_SERVER_RESPONSE, FLAG_NO_SEQUENCE, SERIALIZATION_JSON, COMPRESSION_NONE, payload);
    // 篡改 headerSize 为 2
    const bad = Buffer.from(frame);
    bad[0] = (1 << 4) | 0b0010;
    assert.equal(parseFrame(bad), null);
  });

  test("parseFrame 严格校验 reserved 字段必须为 0", () => {
    const payload = Buffer.from("test");
    const frame = buildFrame(MSG_TYPE_FULL_SERVER_RESPONSE, FLAG_NO_SEQUENCE, SERIALIZATION_JSON, COMPRESSION_NONE, payload);
    // 篡改 reserved 为非 0
    const bad = Buffer.from(frame);
    bad[3] = 0x01;
    assert.equal(parseFrame(bad), null);
  });

  test("parseFrame 接受合法 serialization 和 compression 值", () => {
    const payload = Buffer.from("test");
    const frame = buildFrame(MSG_TYPE_FULL_SERVER_RESPONSE, FLAG_NO_SEQUENCE, SERIALIZATION_JSON, COMPRESSION_NONE, payload);
    assert.ok(parseFrame(frame) !== null);
    assert.equal(parseFrame(frame)!.messageType, MSG_TYPE_FULL_SERVER_RESPONSE);
  });

  test("parseFrame 正确校验 payload 长度边界", () => {
    // 声明 payload 长度为 100 但只有 5 字节
    const header = Buffer.alloc(4);
    header[0] = (1 << 4) | 1;
    header[1] = (MSG_TYPE_FULL_SERVER_RESPONSE << 4) | FLAG_NO_SEQUENCE;
    header[2] = 0;
    header[3] = 0;
    const sizeBuf = Buffer.alloc(4);
    sizeBuf.writeUInt32BE(100, 0);
    const frag = Buffer.alloc(5);
    const frame = Buffer.concat([header, sizeBuf, frag]);
    assert.equal(parseFrame(frame), null);
  });

  test("parseFrame 拒绝客户端侧 messageType（例如 AUDIO_ONLY_REQUEST）", () => {
    const payload = Buffer.from("test");
    const frame = buildFrame(MSG_TYPE_AUDIO_ONLY_REQUEST, FLAG_NO_SEQUENCE, SERIALIZATION_NONE, COMPRESSION_NONE, payload);
    assert.equal(parseFrame(frame), null);
  });

  test("parseFrame 拒绝非法 flag（例如 FLAG_LAST_PACKET_NO_SEQ）", () => {
    const payload = Buffer.from("test");
    const frame = buildFrame(MSG_TYPE_FULL_SERVER_RESPONSE, FLAG_LAST_PACKET_NO_SEQ, SERIALIZATION_JSON, COMPRESSION_NONE, payload);
    assert.equal(parseFrame(frame), null);
  });

  test("parseFrame 解析官方最终 Full Server Response 的负 sequence", () => {
    const payload = Buffer.from(JSON.stringify({ result: { text: "最终结果", utterances: [{ definite: true }] } }), "utf-8");
    const header = Buffer.from([0b00010001, (MSG_TYPE_FULL_SERVER_RESPONSE << 4) | FLAG_NEGATIVE_SEQUENCE, SERIALIZATION_JSON << 4, 0]);
    const sequence = Buffer.alloc(4);
    sequence.writeInt32BE(-1, 0);
    const payloadSize = Buffer.alloc(4);
    payloadSize.writeUInt32BE(payload.length, 0);
    const frame = Buffer.concat([header, sequence, payloadSize, payload]);

    const parsed = parseFrame(frame);
    assert.ok(parsed);
    assert.equal(parsed.flags, FLAG_NEGATIVE_SEQUENCE);
    assert.equal(parsed.sequence, -1);
    assert.deepEqual(parsed.payload, payload);
    assert.equal(parseFrame(frame.subarray(0, 7)), null);
  });

  test("parseFrame 拒绝非法 serialization 值", () => {
    const payload = Buffer.from("test");
    const frame = buildFrame(MSG_TYPE_FULL_SERVER_RESPONSE, FLAG_NO_SEQUENCE, 0b0010, COMPRESSION_NONE, payload);
    assert.equal(parseFrame(frame), null);
  });

  test("parseFrame 拒绝非零 compression", () => {
    const payload = Buffer.from("test");
    const frame = buildFrame(MSG_TYPE_FULL_SERVER_RESPONSE, FLAG_NO_SEQUENCE, SERIALIZATION_JSON, 0b0001, payload);
    assert.equal(parseFrame(frame), null);
  });

  test("parseFrame 拒绝超限 payload", () => {
    const header = Buffer.alloc(4);
    header[0] = (1 << 4) | 1;
    header[1] = (MSG_TYPE_FULL_SERVER_RESPONSE << 4) | FLAG_NO_SEQUENCE;
    header[2] = 0;
    header[3] = 0;
    const sizeBuf = Buffer.alloc(4);
    sizeBuf.writeUInt32BE(1024 * 1024 + 1, 0); // MAX_PAYLOAD_SIZE + 1
    const frame = Buffer.concat([header, sizeBuf]);
    assert.equal(parseFrame(frame), null);
  });

  test("parseFrame 拒绝非精确剩余字节（额外尾部数据）", () => {
    const payload = Buffer.from("hello");
    const frame = buildFrame(MSG_TYPE_FULL_SERVER_RESPONSE, FLAG_NO_SEQUENCE, SERIALIZATION_JSON, COMPRESSION_NONE, payload);
    const padded = Buffer.concat([frame, Buffer.from("extra")]);
    assert.equal(parseFrame(padded), null);
  });
});

describe("火山错误码映射", () => {
  test("45000001/45000002 → INVALID_MESSAGE", () => {
    assert.equal(mapVolcanoErrorCode(45000001), "INVALID_MESSAGE");
    assert.equal(mapVolcanoErrorCode(45000002), "INVALID_MESSAGE");
  });

  test("45000081 → ASR_TIMEOUT", () => {
    assert.equal(mapVolcanoErrorCode(45000081), "ASR_TIMEOUT");
  });

  test("45000151 → UNSUPPORTED_AUDIO", () => {
    assert.equal(mapVolcanoErrorCode(45000151), "UNSUPPORTED_AUDIO");
  });

  test("55000031 → ASR_RATE_LIMITED", () => {
    assert.equal(mapVolcanoErrorCode(55000031), "ASR_RATE_LIMITED");
  });

  test("其他 55xxxxx → ASR_ERROR", () => {
    assert.equal(mapVolcanoErrorCode(55000001), "ASR_ERROR");
    assert.equal(mapVolcanoErrorCode(55999999), "ASR_ERROR");
  });

  test("未知码 → ASR_ERROR", () => {
    assert.equal(mapVolcanoErrorCode(0), "ASR_ERROR");
    assert.equal(mapVolcanoErrorCode(99999999), "ASR_ERROR");
  });
});

describe("createAsrAdapter 工厂", () => {
  test("无凭据时返回 MockAsrAdapter", () => {
    const adapter = createAsrAdapter();
    assert.ok(adapter instanceof MockAsrAdapter);
  });

  test("MockAsrStream cancel 清除所有计时器", async () => {
    const adapter = new MockAsrAdapter();
    const stream = await adapter.start({ sessionId: "test", audioFormat: "pcm", sampleRate: 16000 });

    // 发送音频触发 partialTimer
    for (let i = 0; i < 4; i++) {
      await stream.sendAudioChunk(Buffer.alloc(6400));
    }

    // stop 触发 stopTimer
    await stream.stop();

    // cancel 应清除 partialTimer 和 stopTimer（不泄漏）
    await stream.cancel();

    // cancel 后不应再有回调
    let cbCalled = false;
    stream.onFinal(() => { cbCalled = true; });
    stream.onPartial(() => { cbCalled = true; });
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(cbCalled, false);
  });
});

describe("AsrConnectionError", () => {
  test("携带稳定内部错误码", () => {
    const authErr = new AsrConnectionError("ASR_AUTH_FAILED", "auth failed");
    assert.equal(authErr.code, "ASR_AUTH_FAILED");
    assert.equal(authErr.message, "auth failed");
    assert.equal(authErr.name, "AsrConnectionError");

    const genericErr = new AsrConnectionError("ASR_ERROR", "generic");
    assert.equal(genericErr.code, "ASR_ERROR");
  });
});

describe("火山协议最后一包语义（isLast）", () => {
  test("负 sequence 最后一包：isLast=true + sequence<0 → FLAG_NEGATIVE_SEQUENCE", () => {
    const frame = buildAudioOnlyRequest(Buffer.alloc(4, 0x00), -5, true);
    assert.equal(frame[1] & 0x0f, FLAG_NEGATIVE_SEQUENCE);
    assert.equal(frame.readInt32BE(4), -5); // seq 字段
    assert.equal(frame.readUInt32BE(8), 4); // 长度
  });

  test("null sequence 最后一包：isLast=true + sequence=null → FLAG_LAST_PACKET_NO_SEQ", () => {
    const frame = buildAudioOnlyRequest(Buffer.alloc(0), null, true);
    assert.equal(frame[1] & 0x0f, FLAG_LAST_PACKET_NO_SEQ);
    // 无 seq 字段，header 后直接是 size
    assert.equal(frame.readUInt32BE(4), 0);
  });

  test("正 sequence 非最后一包：isLast=false + sequence>0 → FLAG_POSITIVE_SEQUENCE", () => {
    const frame = buildAudioOnlyRequest(Buffer.alloc(10), 42, false);
    assert.equal(frame[1] & 0x0f, FLAG_POSITIVE_SEQUENCE);
    assert.equal(frame.readInt32BE(4), 42);
    assert.equal(frame.readUInt32BE(8), 10);
  });
});
