// ASR adapter：第三方语音识别协议封装
// 真实火山/豆包 adapter 在凭据齐全时启用，否则使用 Mock
import config from "../../config/index.js";

export interface AsrStartInput {
  sessionId: string;
  audioFormat: string; // 如 "webm-opus" | "mp4" | "ogg-opus"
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

// ============ Mock 实现（开发/测试用） ============

class MockAsrStream implements AsrStream {
  private partialCb: ((text: string) => void) | null = null;
  private finalCb: ((text: string) => void) | null = null;
  private errorCb: ((error: AsrError) => void) | null = null;
  private chunks: Buffer[] = [];
  private cancelled = false;
  private stopped = false;
  private partialTimer: NodeJS.Timeout | null = null;

  async sendAudioChunk(chunk: Buffer): Promise<void> {
    if (this.cancelled || this.stopped) return;
    this.chunks.push(chunk);

    // 模拟 partial：收到 4 片（约 1 秒）后给一次 partial
    if (this.chunks.length === 4 && !this.partialTimer) {
      this.partialTimer = setTimeout(() => {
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
    setTimeout(() => {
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

// ============ 真实火山/豆包 adapter 骨架（凭据齐全时启用） ============

/**
 * TODO Phase 3 真实接入：
 * - 使用 VOLCANO_ASR_WS_URL 建立到火山引擎的 WebSocket 连接
 * - 按官方协议发送鉴权帧、配置帧、音频分片
 * - 解析 partial/final/error 响应
 * - 第三方错误码映射到 VoiceStreamErrorCode
 *
 * 凭据来源：config.VOLCANO_ASR_APP_ID / ACCESS_KEY / SECRET_KEY / WS_URL
 * 禁止：日志打印密钥、把密钥写入错误消息
 */
class VolcanoAsrStream implements AsrStream {
  private partialCb: ((text: string) => void) | null = null;
  private finalCb: ((text: string) => void) | null = null;
  private errorCb: ((error: AsrError) => void) | null = null;

  async sendAudioChunk(_chunk: Buffer): Promise<void> {
    // TODO: 发送到火山 WebSocket
    throw new Error("Volcano ASR 真实接入尚未实现，请配置 Mock 模式。");
  }

  async stop(): Promise<void> {
    // TODO: 发送结束帧并等待 final
  }

  async cancel(): Promise<void> {
    // TODO: 关闭连接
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
  async start(_input: AsrStartInput): Promise<AsrStream> {
    // TODO: 鉴权、建立到火山的 WebSocket、返回 stream
    return new VolcanoAsrStream();
  }
}

// ============ 工厂：按配置选择 ============

export function createAsrAdapter(): AsrAdapter {
  const hasCredentials =
    config.VOLCANO_ASR_APP_ID &&
    config.VOLCANO_ASR_ACCESS_KEY &&
    config.VOLCANO_ASR_SECRET_KEY &&
    config.VOLCANO_ASR_WS_URL;

  if (hasCredentials) {
    return new VolcanoAsrAdapter();
  }
  return new MockAsrAdapter();
}
