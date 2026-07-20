# Phase 3 火山引擎真实接入实施文档

> **前置状态**：Phase 3 骨架已闭环（Mock 模式），WebSocket 协议、降级路径、断线重连、密钥扫描、采样率探测已就绪。
> **本文档目的**：把 Mock adapter 替换为真实火山 adapter 所需的全部实施细节、代码骨架、测试用例。
> **当前阻塞**：需要火山引擎凭据（见 §2）。

---

## 1. 接入目标

将 `src/apps/api/src/adapters/volcano-asr/index.ts` 中的 `VolcanoAsrStream.sendAudioChunk` 从 `throw new Error` 实现为真实的火山引擎大模型流式 ASR 调用，同时把前端音频采集从 MediaRecorder WebM/MP4 切换为 AudioContext + AudioWorklet 输出 PCM 裸流。

完成标准：
- 5/15/30 秒普通话真实语音返回 `final_transcript`
- 录音中可见 partial（火山每包返回）
- 鉴权失败、限流、超时映射到稳定内部错误码
- 前端、后端日志、构建产物、Git diff 中无密钥

---

## 2. 凭据准备（用户需提供）

### 2.1 开通服务

1. 登录火山引擎控制台：https://console.volcengine.com/speech
2. 开通"豆包流式语音识别模型 2.0"（推荐，性能优于 1.0）
3. 选择计费模式：
   - **小时版**：按识别时长计费，资源 ID `volc.seedasr.sauc.duration`
   - **并发版**：按并发路数计费，资源 ID `volc.seedasr.sauc.concurrent`
   - 建议先用小时版，成本可控

### 2.2 获取凭据

控制台 → 应用管理 → 创建应用 → 记录：

| 字段 | 来源 | 示例（非真实值） |
|------|------|-----------------|
| `VOLCANO_ASR_APP_ID` | 新版控制台的 APP Key | `123456789` |
| `VOLCANO_ASR_ACCESS_KEY` | 新版控制台**不需要** | 留空字符串 |
| `VOLCANO_ASR_SECRET_KEY` | 新版控制台**不需要** | 留空字符串 |
| `VOLCANO_ASR_WS_URL` | 大模型流式端点 | `wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async` |
| `VOLCANO_ASR_RESOURCE_ID` | 资源 ID（新增配置） | `volc.seedasr.sauc.duration` |

**新版控制台只需 APP Key + Resource ID**。如果使用旧版控制台，则需额外提供 Access Token。

### 2.3 写入 .env（不入库）

```bash
# src/apps/api/.env（已 .gitignore）
VOLCANO_ASR_APP_ID=123456789
VOLCANO_ASR_ACCESS_KEY=
VOLCANO_ASR_SECRET_KEY=
VOLCANO_ASR_WS_URL=wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async
VOLCANO_ASR_RESOURCE_ID=volc.seedasr.sauc.duration
```

更新 `src/apps/api/.env.example`（不含真实值）：

```bash
VOLCANO_ASR_APP_ID=
VOLCANO_ASR_ACCESS_KEY=
VOLCANO_ASR_SECRET_KEY=
VOLCANO_ASR_WS_URL=wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async
VOLCANO_ASR_RESOURCE_ID=volc.seedasr.sauc.duration
```

并在 `src/apps/api/src/config/index.ts` 中新增 `VOLCANO_ASR_RESOURCE_ID` 读取。

---

## 3. 火山协议关键参数（已固化）

| 参数 | 值 | 说明 |
|------|---|------|
| 端点 | `wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async` | 双向流式优化版，官方推荐 |
| 鉴权 Header | `X-Api-Key: <APP_ID>`<br>`X-Api-Resource-Id: <RESOURCE_ID>`<br>`X-Api-Request-Id: <UUID>`<br>`X-Api-Sequence: -1` | 新版控制台 |
| 音频采样率 | 16000 Hz | 火山仅支持 16k |
| 音频位深 | 16 bit | 仅支持 16bit |
| 音频声道 | 1（mono） | 默认 |
| 音频容器 | `pcm` | 裸流，codec=raw |
| 单包大小 | 200ms | 官方推荐最优值 |
| 发包间隔 | 200ms | 不能过大或过小 |

每包 PCM 字节数计算：`16000 样本/秒 × 2 字节/样本 × 0.2 秒 = 6400 字节`

---

## 4. 二进制帧结构（火山协议）

### 4.1 通用 Header（4 字节）

```
Byte 0: [Protocol version 4bit=0b0001] [Header size 4bit=0b0001]
Byte 1: [Message type 4bit]            [Message type specific flags 4bit]
Byte 2: [Serialization method 4bit]    [Compression 4bit]
Byte 3: [Reserved 8bit = 0x00]
```

### 4.2 帧类型

| Message Type | 含义 | 方向 |
|--------------|------|------|
| `0b0001` | Full Client Request | 客户端 → 服务端（首帧，含 JSON 元数据） |
| `0b0010` | Audio Only Request | 客户端 → 服务端（音频数据帧） |
| `0b1001` | Full Server Response | 服务端 → 客户端（识别结果） |
| `0b1111` | Error Message | 服务端 → 客户端（错误） |

### 4.3 Message Type Specific Flags

| Flags | 含义 |
|-------|------|
| `0b0000` | 无 sequence |
| `0b0001` | 正 sequence |
| `0b0010` | 最后一包（负包，无 sequence） |
| `0b0011` | 负 sequence（最后一包） |

### 4.4 Serialization Method

| Method | 含义 |
|--------|------|
| `0b0000` | 无序列化（音频帧用） |
| `0b0001` | JSON（Full Client Request 用） |

### 4.5 Compression

| Compression | 含义 |
|-------------|------|
| `0b0000` | 无压缩（MVP 先用此） |
| `0b0001` | Gzip（后续优化） |

---

## 5. 后端实现：VolcanoAsrAdapter

### 5.1 文件位置

`src/apps/api/src/adapters/volcano-asr/index.ts` 中替换 `VolcanoAsrStream` 和 `VolcanoAsrAdapter` 的 TODO 实现。

### 5.2 完整代码骨架

```typescript
// 需要新增依赖：无（ws 已在 dependencies）
import WebSocket from "ws";
import { randomUUID } from "node:crypto";
import config from "../../config/index.js";

// ===== 帧类型常量 =====
const MSG_TYPE_FULL_CLIENT_REQUEST = 0b0001;
const MSG_TYPE_AUDIO_ONLY_REQUEST = 0b0010;
const MSG_TYPE_FULL_SERVER_RESPONSE = 0b1001;
const MSG_TYPE_ERROR = 0b1111;

const FLAG_NO_SEQUENCE = 0b0000;
const FLAG_POSITIVE_SEQUENCE = 0b0001;
const FLAG_LAST_PACKET_NO_SEQ = 0b0010;
const FLAG_NEGATIVE_SEQUENCE = 0b0011;

const SERIALIZATION_NONE = 0b0000;
const SERIALIZATION_JSON = 0b0001;

const COMPRESSION_NONE = 0b0000;

// ===== 帧封装 =====
function buildFrame(
  messageType: number,
  flags: number,
  serialization: number,
  compression: number,
  payload: Buffer,
): Buffer {
  // 通用 header（4 字节）
  const header = Buffer.alloc(4);
  header[0] = (0b0001 << 4) | 0b0001; // version=1, headerSize=1 (4字节)
  header[1] = (messageType << 4) | flags;
  header[2] = (serialization << 4) | compression;
  header[3] = 0x00;

  // Payload size（4 字节大端）
  const sizeBuf = Buffer.alloc(4);
  sizeBuf.writeUInt32BE(payload.length, 0);

  return Buffer.concat([header, sizeBuf, payload]);
}

// Full Client Request（首帧，JSON 元数据）
function buildFullClientRequest(payloadJson: object): Buffer {
  const payload = Buffer.from(JSON.stringify(payloadJson), "utf-8");
  return buildFrame(
    MSG_TYPE_FULL_CLIENT_REQUEST,
    FLAG_NO_SEQUENCE,
    SERIALIZATION_JSON,
    COMPRESSION_NONE,
    payload,
  );
}

// Audio Only Request（音频数据帧，可带 sequence）
function buildAudioOnlyRequest(
  audioData: Buffer,
  sequence: number | null,
  isLast: boolean,
): Buffer {
  let flags: number;
  let header = Buffer.alloc(4);

  if (isLast && sequence !== null && sequence < 0) {
    flags = FLAG_NEGATIVE_SEQUENCE;
  } else if (isLast) {
    flags = FLAG_LAST_PACKET_NO_SEQ;
  } else if (sequence !== null) {
    flags = FLAG_POSITIVE_SEQUENCE;
  } else {
    flags = FLAG_NO_SEQUENCE;
  }

  header[0] = (0b0001 << 4) | 0b0001;
  header[1] = (MSG_TYPE_AUDIO_ONLY_REQUEST << 4) | flags;
  header[2] = (SERIALIZATION_NONE << 4) | COMPRESSION_NONE;
  header[3] = 0x00;

  const buffers: Buffer[] = [header];

  // 如果带 sequence，写入 4 字节大端 sequence
  if (flags === FLAG_POSITIVE_SEQUENCE && sequence !== null) {
    const seqBuf = Buffer.alloc(4);
    seqBuf.writeInt32BE(sequence, 0);
    buffers.push(seqBuf);
  } else if (flags === FLAG_NEGATIVE_SEQUENCE && sequence !== null) {
    const seqBuf = Buffer.alloc(4);
    seqBuf.writeInt32BE(sequence, 0);
    buffers.push(seqBuf);
  }

  // Payload size + payload
  const sizeBuf = Buffer.alloc(4);
  sizeBuf.writeUInt32BE(audioData.length, 0);
  buffers.push(sizeBuf, audioData);

  return Buffer.concat(buffers);
}

// ===== 帧解析 =====
interface ParsedFrame {
  messageType: number;
  flags: number;
  sequence?: number;
  errorCode?: number;
  payload: Buffer;
}

function parseFrame(data: Buffer): ParsedFrame | null {
  if (data.length < 4) return null;

  const messageType = (data[1] >> 4) & 0x0f;
  const flags = data[1] & 0x0f;

  let offset = 4;
  let sequence: number | undefined;
  let errorCode: number | undefined;

  if (
    flags === FLAG_POSITIVE_SEQUENCE ||
    flags === FLAG_NEGATIVE_SEQUENCE
  ) {
    if (data.length < offset + 4) return null;
    sequence = data.readInt32BE(offset);
    offset += 4;
  }

  if (messageType === MSG_TYPE_ERROR) {
    if (data.length < offset + 4) return null;
    errorCode = data.readUInt32BE(offset);
    offset += 4;
  }

  if (data.length < offset + 4) return null;
  const payloadSize = data.readUInt32BE(offset);
  offset += 4;

  if (data.length < offset + payloadSize) return null;
  const payload = data.subarray(offset, offset + payloadSize);

  return { messageType, flags, sequence, errorCode, payload };
}

// ===== VolcanoAsrStream 真实实现 =====
class VolcanoAsrStream implements AsrStream {
  private ws: WebSocket | null = null;
  private sessionId: string;
  private partialCb: ((text: string) => void) | null = null;
  private finalCb: ((text: string) => void) | null = null;
  private errorCb: ((error: AsrError) => void) | null = null;
  private seq = 1;
  private stopped = false;
  private cancelled = false;
  private latestText = ""; // 累计识别文本
  private connectResolve: (() => void) | null = null;
  private connectReject: ((err: Error) => void) | null = null;

  constructor(input: AsrStartInput) {
    this.sessionId = input.sessionId;
  }

  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.connectResolve = resolve;
      this.connectReject = reject;

      const url = config.VOLCANO_ASR_WS_URL;
      const requestId = randomUUID();

      const headers: Record<string, string> = {
        "X-Api-Key": config.VOLCANO_ASR_APP_ID,
        "X-Api-Resource-Id": config.VOLCANO_ASR_RESOURCE_ID,
        "X-Api-Request-Id": requestId,
        "X-Api-Sequence": "-1",
      };

      this.ws = new WebSocket(url, { headers });

      this.ws.on("open", () => {
        // 发送 Full Client Request（首帧 JSON）
        const fullRequest = buildFullClientRequest({
          user: { uid: "bzr-teacher" },
          audio: {
            format: "pcm",
            rate: 16000,
            bits: 16,
            channel: 1,
            codec: "raw",
          },
          request: {
            model_name: "bigmodel",
            enable_punc: true,
            result_type: "full",
            show_utterances: true,
          },
        });
        this.ws!.send(fullRequest);
        resolve();
      });

      this.ws.on("message", (data: Buffer) => {
        const frame = parseFrame(data);
        if (!frame) return;

        if (frame.messageType === MSG_TYPE_FULL_SERVER_RESPONSE) {
          try {
            const json = JSON.parse(frame.payload.toString("utf-8"));
            this.handleResponse(json);
          } catch {
            // 忽略解析失败
          }
        } else if (frame.messageType === MSG_TYPE_ERROR) {
          const errorMsg = frame.payload.toString("utf-8");
          this.errorCb?.({
            code: String(frame.errorCode ?? "ASR_ERROR"),
            message: errorMsg,
          });
        }
      });

      this.ws.on("error", (err) => {
        this.errorCb?.({ code: "ASR_ERROR", message: err.message });
        reject(err);
      });

      this.ws.on("close", () => {
        if (!this.cancelled && !this.stopped) {
          this.errorCb?.({
            code: "ASR_ERROR",
            message: "识别服务连接中断。",
          });
        }
      });
    });
  }

  private handleResponse(json: any): void {
    if (this.cancelled) return;

    const text = json?.result?.text;
    if (typeof text === "string" && text !== this.latestText) {
      this.latestText = text;
      this.partialCb?.(text);
    }

    // 检查是否为最终分句（definite=true）
    const utterances = json?.result?.utterances;
    if (Array.isArray(utterances)) {
      const hasDefinite = utterances.some((u: any) => u?.definite === true);
      if (hasDefinite && this.stopped) {
        this.finalCb?.(this.latestText);
      }
    }
  }

  async sendAudioChunk(chunk: Buffer): Promise<void> {
    if (this.cancelled || this.stopped) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("火山 WebSocket 未连接");
    }
    const frame = buildAudioOnlyRequest(chunk, this.seq++, false);
    this.ws.send(frame);
  }

  async stop(): Promise<void> {
    if (this.cancelled || this.stopped) return;
    this.stopped = true;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    // 发送最后一包（负包）
    const frame = buildAudioOnlyRequest(Buffer.alloc(0), -this.seq, true);
    this.ws.send(frame);
    // 等待 final（通过 handleResponse 中 definite=true 触发）
  }

  async cancel(): Promise<void> {
    this.cancelled = true;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  onPartial(cb: (text: string) => void): void {
    this.partialCb = cb;
  }

  onFinal(cb: (text: string) => void): void {
    this.finalCb = cb;
  }

  onError(cb: (error: AsrError) => void): void {
    this.errorCb = cb;
  }
}

export class VolcanoAsrAdapter implements AsrAdapter {
  async start(input: AsrStartInput): Promise<AsrStream> {
    const stream = new VolcanoAsrStream(input);
    await stream.connect();
    return stream;
  }
}
```

### 5.3 错误码映射

| 火山错误码 | 含义 | 映射到内部 VoiceStreamErrorCode |
|-----------|------|-------------------------------|
| 45000001 | 请求参数无效 | `INVALID_MESSAGE` |
| 45000002 | 空音频 | `INVALID_MESSAGE` |
| 45000081 | 等包超时 | `ASR_TIMEOUT` |
| 45000151 | 音频格式不正确 | `UNSUPPORTED_AUDIO` |
| 55000031 | 服务器繁忙 | `ASR_RATE_LIMITED` |
| 550xxxxx | 服务内部错误 | `ASR_ERROR` |
| HTTP 401/403（握手阶段） | 鉴权失败 | `ASR_AUTH_FAILED` |

在 `ws-gateway.ts` 的 `mapAsrErrorCode` 函数中扩展。

### 5.4 关键测试用例（无需真实凭据的 Mock 帧测试）

在 `src/apps/api/test/volcano-asr.test.ts` 新增：

```typescript
import { describe, test } from "node:test";
import assert from "node:assert/strict";
// 导入帧封装/解析函数（需要 export）

describe("火山协议帧封装/解析", () => {
  test("buildFullClientRequest 帧结构正确", () => {
    // 验证 header[0] = 0b00010001 (version=1, headerSize=1)
    // 验证 header[1] 高 4 位 = 0b0001 (MSG_TYPE_FULL_CLIENT_REQUEST)
    // 验证 header[2] 高 4 位 = 0b0001 (SERIALIZATION_JSON)
    // 验证 payload 是合法 JSON
  });

  test("buildAudioOnlyRequest 正 sequence 帧结构", () => {
    // seq=5 → flags=0b0001，含 4 字节大端 sequence
  });

  test("buildAudioOnlyRequest 负 sequence 最后一包", () => {
    // seq=-10 → flags=0b0011，含 4 字节大端 sequence=-10
  });

  test("parseFrame 解析 Full Server Response", () => {
    // 构造一个模拟响应帧，验证解析出 messageType=0b1001 + payload JSON
  });

  test("parseFrame 解析 Error Message", () => {
    // 构造一个错误帧，验证 errorCode 和 payload
  });
});
```

---

## 6. 前端实现：PCM AudioWorklet 采集

### 6.1 当前架构问题

当前 `useVoiceStream.ts` 使用 `MediaRecorder` 输出 WebM/MP4 容器，但火山**不支持 WebM**。需要改用 `AudioContext + AudioWorklet` 输出 PCM 16kHz 16bit 裸流。

### 6.2 新增 AudioWorklet Processor

**文件**：`src/apps/web/public/audio-worklet-processor.js`（必须放 public，因为 AudioWorklet 通过 URL 加载）

```javascript
// PCM 采集 AudioWorklet：把 Float32 转为 Int16 PCM，攒够 200ms 发一次
class PcmRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = [];
    this.targetSamples = 3200; // 16000 Hz * 0.2s = 3200 样本
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;

    const channelData = input[0]; // mono，取第一个声道
    for (let i = 0; i < channelData.length; i++) {
      this.buffer.push(channelData[i]);
    }

    // 攒够 200ms 就发送
    while (this.buffer.length >= this.targetSamples) {
      const chunk = this.buffer.splice(0, this.targetSamples);
      const pcm16 = new Int16Array(chunk.length);
      for (let i = 0; i < chunk.length; i++) {
        // Float32 [-1, 1] → Int16 [-32768, 32767]
        const s = Math.max(-1, Math.min(1, chunk[i]));
        pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      this.port.postMessage(pcm16.buffer, [pcm16.buffer]);
    }

    return true;
  }
}

registerProcessor("pcm-recorder", PcmRecorderProcessor);
```

### 6.3 改造 useVoiceStream.ts（核心变化）

替换 MediaRecorder 相关逻辑为 AudioWorklet：

```typescript
// 伪代码骨架（实际实现时填充）
const audioContextRef = useRef<AudioContext | null>(null);
const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
const workletNodeRef = useRef<AudioWorkletNode | null>(null);

// start() 中：
const audioContext = new AudioContext({ sampleRate: 16000 }); // 强制 16k，浏览器自动重采样
await audioContext.audioWorklet.addModule("/audio-worklet-processor.js");

const sourceNode = audioContext.createMediaStreamSource(stream);
const workletNode = new AudioWorkletNode(audioContext, "pcm-recorder");

workletNode.port.onmessage = (event) => {
  const pcmBuffer = event.data as ArrayBuffer;
  // 1. 累积到 allChunksRef（降级用，存原始 PCM）
  // 2. base64 编码后通过 WS 发送
  const seq = nextSeqRef.current++;
  const dataBase64 = arrayBufferToBase64(pcmBuffer);
  sendWs({ type: "audio_chunk", sessionId, seq, timestampMs, dataBase64 });
};

sourceNode.connect(workletNode);
// 注意：不要 connect 到 destination，否则会回放

audioContextRef.current = audioContext;
sourceNodeRef.current = sourceNode;
workletNodeRef.current = workletNode;
```

**关键点**：
- `new AudioContext({ sampleRate: 16000 })` 强制 16k，浏览器自动重采样
- AudioWorklet 输出 PCM Int16 裸流，**直接符合火山要求**
- 降级路径仍需要 MediaRecorder 录完整 WebM/MP4 文件（与 PCM 流并行）
- `releaseTracks` 中要 `audioContext.close()` + `sourceNode.disconnect()` + `workletNode.disconnect()`

### 6.4 双轨并行采集

```
MediaStream
    ├──→ AudioContext → AudioWorklet → PCM 200ms 分片 → WS 流式
    └──→ MediaRecorder → WebM/MP4 完整文件 → 降级 IndexedDB
```

MediaRecorder 继续用 `pickMimeType()` 探测的格式，但**只用于降级**，不走 WS。

---

## 7. 实施步骤（拿到凭据后）

| 步骤 | 内容 | 预计工作量 |
|------|------|-----------|
| 1 | 配置 `.env` 凭据（用户操作） | 5 分钟 |
| 2 | `config/index.ts` 新增 `VOLCANO_ASR_RESOURCE_ID` 读取 | 5 分钟 |
| 3 | 实现火山帧封装/解析 + VolcanoAsrStream 完整代码（§5.2） | 3 小时 |
| 4 | 新增 `volcano-asr.test.ts` 帧结构测试（§5.4） | 1 小时 |
| 5 | 实现 `audio-worklet-processor.js`（§6.2） | 30 分钟 |
| 6 | 改造 `useVoiceStream.ts` 为 PCM AudioWorklet + MediaRecorder 双轨（§6.3） | 2 小时 |
| 7 | 扩展 `mapAsrErrorCode` 火山错误码映射（§5.3） | 15 分钟 |
| 8 | `npm run build && npm run lint && npm run test` 验证 | 15 分钟 |
| 9 | 真实服务受控验收（§8） | 1 小时 |
| 10 | 真机验收（iPhone Safari/PWA） | 1 小时 |

**总计**：约 9 小时（含测试）。

---

## 8. 真实服务受控验收

### 8.1 验收用例

| 用例 | 输入 | 预期 |
|------|------|------|
| V01 | 5 秒普通话："今天张三上课表现很好" | partial 实时可见，final 完整准确 |
| V02 | 15 秒普通话（含停顿） | partial 更新，final 包含所有句子 |
| V03 | 30 秒普通话（长句） | partial 持续，final 完整 |
| V04 | 静音 5 秒 | final 为空或极短 |
| V05 | 弱网（3G 限速）录音 10 秒 | partial 可能延迟，final 仍可达；失败可降级 |
| V06 | 录音中断网 5 秒后恢复 | 触发断线重连，重连成功后补发未确认分片，final 完整 |
| V07 | 录音中主动取消 | 无 final，voice_session 状态 cancelled |
| V08 | 凭据错误（故意填错 APP_ID） | 前端显示"识别服务暂时不可用"，已保留录音，可降级 |

### 8.2 测试报告模板

```
用例：V01
时间：2026-XX-XX HH:MM
环境：iPhone 13 / Safari 17 / WiFi
结果：✅ / ❌
partial 文本（前 3 次）：...
final 文本：...
时延（partial→final）：...ms
缺陷：...
```

### 8.3 密钥泄露检查

每次验收后执行：

```bash
cd src/apps/api
node scripts/scan-secrets.mjs
```

必须输出 `✅ 未发现密钥泄露`。

---

## 9. 回滚方案

凭据配置错误或火山服务不可用时：

1. 将 `.env` 中 `VOLCANO_ASR_APP_ID` 置空
2. `createAsrAdapter()` 自动切回 MockAsrAdapter
3. 前端无需改动，仍可使用 Mock 流式闭环

完整回滚到 Phase 2：
- 删除 `useVoiceStream.ts` 入口
- HomePage 改回直接用 `useVoiceRecorder`
- 后端删除 `/api/voice/stream` 路由
- 保留已录音频和 voice_session

---

## 10. 风险与缓解

| 风险 | 概率 | 缓解 |
|------|------|------|
| 凭据错误导致 401 | 高 | §2 凭据准备逐项核对；V08 用例验证 |
| iPhone Safari AudioWorklet 兼容性 | 中 | iOS 15+ 支持 AudioWorklet；低版本 fallback 到 MediaRecorder-only 模式 |
| 火山协议帧结构变化 | 低 | 帧封装/解析独立成函数，单元测试覆盖；协议变更时仅需改这两个函数 |
| PCM 数据量大导致 WS 拥塞 | 中 | 200ms 一包符合火山推荐；前端加发流控（未确认队列长度上限） |
| 服务进程重启内存会话丢失 | 低 | Phase 3 §11 已知行为；客户端检测到 WS close 自动重连 |

---

## 11. 参考文档

- 火山引擎大模型流式语音识别 API：https://volcengine.com/docs/6758/1354869
- 火山引擎传统流式语音识别（v2）：https://volcengine.com/docs/6561/113644
- 火山引擎控制台：https://console.volcengine.com/speech
- Web Audio API AudioWorklet：https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet
