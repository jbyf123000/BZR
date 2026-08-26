// ASR adapter：第三方语音识别协议封装
// 真实火山/豆包 adapter 在凭据齐全时启用，否则使用 Mock
// 火山协议：大模型流式语音识别（bigmodel_async），二进制帧 + JSON 元数据 + PCM 裸流
// 参考：docs/phases/PHASE_3_VOLCANO_INTEGRATION.md §4 帧结构、§5.3 错误码映射
import WebSocket from "ws";
import { randomUUID } from "node:crypto";
import config from "../../config/index.js";

export interface AsrStartInput {
  sessionId: string;
  audioFormat: string; // 如 "pcm" | "webm-opus" | "mp4" | "ogg-opus"
  sampleRate: number; // Hz
}

export interface AsrError {
  code: string;
  message: string;
}

export interface AsrStream {
  sendAudioChunk(chunk: Buffer): Promise<void>;
  stop(): Promise<void>;
  cancel(): Promise<void>;
  onPartial(cb: (text: string) => void): void;
  onFinal(cb: (text: string) => void): void;
  onError(cb: (error: AsrError) => void): void;
}

export interface AsrAdapter {
  start(input: AsrStartInput): Promise<AsrStream>;
}

// ============ 火山二进制协议：帧类型常量 ============

export const MSG_TYPE_FULL_CLIENT_REQUEST = 0b0001;
export const MSG_TYPE_AUDIO_ONLY_REQUEST = 0b0010;
export const MSG_TYPE_FULL_SERVER_RESPONSE = 0b1001;
export const MSG_TYPE_ERROR = 0b1111;

export const FLAG_NO_SEQUENCE = 0b0000;
export const FLAG_POSITIVE_SEQUENCE = 0b0001;
export const FLAG_LAST_PACKET_NO_SEQ = 0b0010;
export const FLAG_NEGATIVE_SEQUENCE = 0b0011;

export const SERIALIZATION_NONE = 0b0000;
export const SERIALIZATION_JSON = 0b0001;

export const COMPRESSION_NONE = 0b0000;

const PROTOCOL_VERSION = 0b0001;
const HEADER_SIZE_WORDS = 0b0001; // 4 字节 = 1 个 32bit 字

// ============ 帧封装（导出供单元测试） ============

export function buildFrame(
  messageType: number,
  flags: number,
  serialization: number,
  compression: number,
  payload: Buffer,
): Buffer {
  const header = Buffer.alloc(4);
  header[0] = (PROTOCOL_VERSION << 4) | HEADER_SIZE_WORDS;
  header[1] = (messageType << 4) | flags;
  header[2] = (serialization << 4) | compression;
  header[3] = 0x00;

  const sizeBuf = Buffer.alloc(4);
  sizeBuf.writeUInt32BE(payload.length, 0);

  return Buffer.concat([header, sizeBuf, payload]);
}

// Full Client Request（首帧，JSON 元数据）
export function buildFullClientRequest(payloadJson: object): Buffer {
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
export function buildAudioOnlyRequest(
  audioData: Buffer,
  sequence: number | null,
  isLast: boolean,
): Buffer {
  let flags: number;
  if (isLast && sequence !== null && sequence < 0) {
    flags = FLAG_NEGATIVE_SEQUENCE;
  } else if (isLast) {
    flags = FLAG_LAST_PACKET_NO_SEQ;
  } else if (sequence !== null) {
    flags = FLAG_POSITIVE_SEQUENCE;
  } else {
    flags = FLAG_NO_SEQUENCE;
  }

  const header = Buffer.alloc(4);
  header[0] = (PROTOCOL_VERSION << 4) | HEADER_SIZE_WORDS;
  header[1] = (MSG_TYPE_AUDIO_ONLY_REQUEST << 4) | flags;
  header[2] = (SERIALIZATION_NONE << 4) | COMPRESSION_NONE;
  header[3] = 0x00;

  const buffers: Buffer[] = [header];

  // 带 sequence 时写入 4 字节大端有符号整数
  if (
    (flags === FLAG_POSITIVE_SEQUENCE || flags === FLAG_NEGATIVE_SEQUENCE) &&
    sequence !== null
  ) {
    const seqBuf = Buffer.alloc(4);
    seqBuf.writeInt32BE(sequence, 0);
    buffers.push(seqBuf);
  }

  const sizeBuf = Buffer.alloc(4);
  sizeBuf.writeUInt32BE(audioData.length, 0);
  buffers.push(sizeBuf, audioData);

  return Buffer.concat(buffers);
}

// ============ 帧解析（导出供单元测试） ============

export interface ParsedFrame {
  messageType: number;
  flags: number;
  sequence?: number;
  errorCode?: number;
  payload: Buffer;
}

const MAX_PAYLOAD_SIZE = 1024 * 1024; // 1MB

export function parseFrame(data: Buffer): ParsedFrame | null {
  if (data.length < 4) return null;

  // 严格校验协议头部字段
  const version = (data[0] >> 4) & 0x0f;
  const headerSizeWords = data[0] & 0x0f;
  if (version !== PROTOCOL_VERSION) return null;       // 仅支持版本 1
  if (headerSizeWords !== HEADER_SIZE_WORDS) return null; // 仅支持 4 字节 header

  const messageType = (data[1] >> 4) & 0x0f;
  // 服务端只应返回 FULL_SERVER_RESPONSE 或 ERROR
  if (messageType !== MSG_TYPE_FULL_SERVER_RESPONSE && messageType !== MSG_TYPE_ERROR) return null;

  const flags = data[1] & 0x0f;
  if (
    flags !== FLAG_NO_SEQUENCE &&
    flags !== FLAG_POSITIVE_SEQUENCE &&
    flags !== FLAG_NEGATIVE_SEQUENCE
  ) return null;

  const serialization = (data[2] >> 4) & 0x0f;
  // 服务端只应使用 SERIALIZATION_NONE 或 SERIALIZATION_JSON
  if (serialization !== SERIALIZATION_NONE && serialization !== SERIALIZATION_JSON) return null;

  const compression = data[2] & 0x0f;
  if (compression !== COMPRESSION_NONE) return null; // 不支持压缩

  const reserved = data[3];
  if (reserved !== 0x00) return null; // reserved 必须为 0

  let offset = 4;
  let sequence: number | undefined;
  let errorCode: number | undefined;

  if (flags === FLAG_POSITIVE_SEQUENCE || flags === FLAG_NEGATIVE_SEQUENCE) {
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

  if (payloadSize > MAX_PAYLOAD_SIZE) return null;
  if (data.length < offset + payloadSize) return null;
  // 拒绝非精确剩余字节（有额外数据）
  if (data.length !== offset + payloadSize) return null;
  const payload = data.subarray(offset, offset + payloadSize);

  return { messageType, flags, sequence, errorCode, payload };
}

// ============ 火山数字错误码 → 语义化 code（供 gateway mapAsrErrorCode 识别） ============
// 映射表见 PHASE_3_VOLCANO_INTEGRATION.md §5.3

export function mapVolcanoErrorCode(volcanoCode: number): string {
  switch (volcanoCode) {
    case 45000001: // 请求参数无效
    case 45000002: // 空音频
      return "INVALID_MESSAGE";
    case 45000081: // 等包超时
      return "ASR_TIMEOUT";
    case 45000151: // 音频格式不正确
      return "UNSUPPORTED_AUDIO";
    case 55000031: // 服务器繁忙
      return "ASR_RATE_LIMITED";
    default:
      if (volcanoCode >= 55000000) return "ASR_ERROR"; // 55xxxxx 服务内部错误
      return "ASR_ERROR";
  }
}

// ============ Mock 实现（开发/测试用） ============

class MockAsrStream implements AsrStream {
  private partialCb: ((text: string) => void) | null = null;
  private finalCb: ((text: string) => void) | null = null;
  private errorCb: ((error: AsrError) => void) | null = null;
  private chunks: Buffer[] = [];
  private cancelled = false;
  private stopped = false;
  private partialTimer: NodeJS.Timeout | null = null;
  private stopTimer: NodeJS.Timeout | null = null;

  async sendAudioChunk(chunk: Buffer): Promise<void> {
    if (this.cancelled || this.stopped) return;
    this.chunks.push(chunk);

    // 模拟 partial：收到 4 片（约 1 秒）后给一次 partial
    if (this.chunks.length === 4 && !this.partialTimer) {
      this.partialTimer = setTimeout(() => {
        this.partialTimer = null;
        if (!this.cancelled && !this.stopped && this.partialCb) {
          this.partialCb("[Mock] 正在识别...");
        }
      }, 300);
    }
  }

  async stop(): Promise<void> {
    if (this.cancelled || this.stopped) return;
    this.stopped = true;
    if (this.partialTimer) {
      clearTimeout(this.partialTimer);
      this.partialTimer = null;
    }

    // 模拟 final：500ms 后返回
    this.stopTimer = setTimeout(() => {
      this.stopTimer = null;
      if (!this.cancelled && this.finalCb) {
        const seconds = Math.max(
          1,
          Math.round((this.chunks.length * 250) / 1000),
        );
        this.finalCb(
          `[模拟 ASR] 收到 ${this.chunks.length} 片音频（约 ${seconds} 秒），真实识别将在凭据配置后启用。`,
        );
      }
    }, 500);
  }

  async cancel(): Promise<void> {
    this.cancelled = true;
    if (this.partialTimer) {
      clearTimeout(this.partialTimer);
      this.partialTimer = null;
    }
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    this.chunks = [];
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

export class MockAsrAdapter implements AsrAdapter {
  async start(_input: AsrStartInput): Promise<AsrStream> {
    return new MockAsrStream();
  }
}

// ============ 真实火山/豆包 adapter（凭据齐全时启用） ============
// 注意：密钥仅在本文件后端使用，禁止写入日志、错误消息、响应体

// 携带稳定内部错误码的连接错误，供 gateway catch 提取准确 code
export class AsrConnectionError extends Error {
  public code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "AsrConnectionError";
  }
}

interface VolcanoResultPayload {
  result?: {
    text?: string;
    utterances?: Array<{ definite?: boolean }>;
  };
}

export function buildVolcanoHeaders(input: {
  appId: string;
  accessKey: string;
  resourceId: string;
  requestId: string;
}): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Api-Resource-Id": input.resourceId,
    "X-Api-Request-Id": input.requestId,
    "X-Api-Sequence": "-1",
  };

  if (input.accessKey) {
    headers["X-Api-App-Key"] = input.appId;
    headers["X-Api-Access-Key"] = input.accessKey;
  } else {
    headers["X-Api-Key"] = input.appId;
  }

  return headers;
}

export function buildVolcanoRequestPayload(): {
  user: { uid: string };
  audio: {
    format: string;
    rate: number;
    bits: number;
    channel: number;
    codec: string;
  };
  request: {
    model_name: string;
    enable_punc: boolean;
    result_type: string;
    show_utterances: boolean;
    enable_nonstream: boolean;
  };
} {
  return {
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
      enable_nonstream: true,
    },
  };
}

export function shouldEmitFinalResponse(
  stopped: boolean,
  text: string | undefined,
  utterances: Array<{ definite?: boolean }> | undefined,
): text is string {
  return (
    stopped &&
    text !== undefined &&
    text.length > 0 &&
    utterances?.some((utterance) => utterance.definite === true) === true
  );
}

class VolcanoAsrStream implements AsrStream {
  private ws: WebSocket | null = null;
  private sessionId: string;
  private partialCb: ((text: string) => void) | null = null;
  private finalCb: ((text: string) => void) | null = null;
  private errorCb: ((error: AsrError) => void) | null = null;
  private seq = 2;
  private stopped = false;
  private cancelled = false;
  private finalEmitted = false;
  private pendingError: AsrError | null = null;

  constructor(input: AsrStartInput) {
    this.sessionId = input.sessionId;
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const url = config.VOLCANO_ASR_WS_URL;
      const requestId = randomUUID();

      const headers = buildVolcanoHeaders({
        appId: config.VOLCANO_ASR_APP_ID,
        accessKey: config.VOLCANO_ASR_ACCESS_KEY,
        resourceId: config.VOLCANO_ASR_RESOURCE_ID,
        requestId,
      });

      let settled = false;
      const ws = new WebSocket(url, { headers });
      this.ws = ws;

      // 握手阶段 HTTP 非 101 响应（401/403 等）——ws 库先触发此事件再触发 error
      ws.on("unexpected-response", (_req, res) => {
        if (settled) return;
        settled = true;
        const isAuth = res.statusCode === 401 || res.statusCode === 403;
        const code = isAuth ? "ASR_AUTH_FAILED" : "ASR_ERROR";
        reject(new AsrConnectionError(code, "识别服务连接失败。"));
      });

      ws.on("open", () => {
        const fullRequest = buildFullClientRequest(buildVolcanoRequestPayload());
        try {
          ws.send(fullRequest);
          if (!settled) {
            settled = true;
            resolve();
          }
        } catch (err) {
          if (!settled) {
            settled = true;
            reject(new AsrConnectionError("ASR_ERROR", "识别服务连接失败。"));
          }
        }
      });

      ws.on("message", (data: Buffer) => {
        const frame = parseFrame(data);
        if (!frame) return;

        if (frame.messageType === MSG_TYPE_FULL_SERVER_RESPONSE) {
          try {
            const json = JSON.parse(
              frame.payload.toString("utf-8"),
            ) as VolcanoResultPayload;
            this.handleResponse(json);
          } catch {
            // 忽略无法解析的响应帧
          }
        } else if (frame.messageType === MSG_TYPE_ERROR) {
          const mapped = mapVolcanoErrorCode(frame.errorCode ?? 0);
          const error = { code: mapped, message: "识别服务返回错误。" };
          if (!settled) {
            settled = true;
            reject(new AsrConnectionError(mapped, "识别服务返回错误。"));
          }
          this.emitError(error);
        }
      });

      ws.on("error", (err) => {
        const msg = err.message ?? "";
        const isAuth = msg.includes("401") || msg.includes("403");
        this.emitError({
          code: isAuth ? "ASR_AUTH_FAILED" : "ASR_ERROR",
          message: "识别服务连接失败。",
        });
        if (!settled) {
          settled = true;
          reject(isAuth ? new AsrConnectionError("ASR_AUTH_FAILED", "识别服务连接失败。") : err);
        }
      });

      ws.on("close", () => {
        if (!this.cancelled && !this.stopped) {
          this.emitError({
            code: "ASR_ERROR",
            message: "识别服务连接中断。",
          });
        }
      });
    });
  }

  private handleResponse(json: VolcanoResultPayload): void {
    if (this.cancelled || this.finalEmitted) return;

    const text = json?.result?.text;
    if (typeof text === "string") {
      this.partialCb?.(text);
    }

    if (shouldEmitFinalResponse(this.stopped, text, json?.result?.utterances)) {
      this.finalEmitted = true;
      this.finalCb?.(text);
    }
  }

  async sendAudioChunk(chunk: Buffer): Promise<void> {
    if (this.cancelled || this.stopped) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new AsrConnectionError("ASR_ERROR", "识别服务连接中断。");
    }
    const frame = buildAudioOnlyRequest(chunk, this.seq++, false);
    try { this.ws.send(frame); } catch {
      throw new AsrConnectionError("ASR_ERROR", "识别服务连接中断。");
    }
  }

  async stop(): Promise<void> {
    if (this.cancelled || this.stopped) return;
    this.stopped = true;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new AsrConnectionError("ASR_ERROR", "识别服务连接中断。");
    }
    const frame = buildAudioOnlyRequest(Buffer.alloc(0), -this.seq, true);
    this.ws.send(frame);
  }

  async cancel(): Promise<void> {
    if (this.cancelled) return;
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
    if (this.pendingError) {
      const error = this.pendingError;
      this.pendingError = null;
      cb(error);
    }
  }

  private emitError(error: AsrError): void {
    if (this.errorCb) this.errorCb(error);
    else this.pendingError = error;
  }
}

export class VolcanoAsrAdapter implements AsrAdapter {
  async start(input: AsrStartInput): Promise<AsrStream> {
    const stream = new VolcanoAsrStream(input);
    await stream.connect();
    return stream;
  }
}

// ============ 工厂：按配置选择 ============

export function asrMode(): "mock" | "volcano" {
  if (process.env.npm_lifecycle_event === "test") return "mock";
  const appId = (process.env.VOLCANO_ASR_APP_ID ?? "").trim();
  const url = (process.env.VOLCANO_ASR_WS_URL ?? "").trim();
  return appId && url ? "volcano" : "mock";
}

export function createAsrAdapter(): AsrAdapter {
  if (asrMode() === "volcano") return new VolcanoAsrAdapter();
  return new MockAsrAdapter();
}
