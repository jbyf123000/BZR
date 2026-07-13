export interface AsrAdapter {
  start(input: {
    sessionId: string;
    audioFormat: string;
    sampleRate: number;
  }): Promise<AsrStream>;
}

export interface AsrStream {
  sendAudioChunk(chunk: Buffer): Promise<void>;
  stop(): Promise<void>;
  cancel(): Promise<void>;
  onPartial(cb: (text: string) => void): void;
  onFinal(cb: (text: string) => void): void;
  onError(cb: (error: { code: string; message: string }) => void): void;
}

export class MockAsrAdapter implements AsrAdapter {
  async start(_input: {
    sessionId: string;
    audioFormat: string;
    sampleRate: number;
  }): Promise<AsrStream> {
    return new MockAsrStream();
  }
}

class MockAsrStream implements AsrStream {
  private partialCb: ((text: string) => void) | null = null;
  private finalCb: ((text: string) => void) | null = null;
  private errorCb: ((error: { code: string; message: string }) => void) | null =
    null;
  private chunks: Buffer[] = [];

  async sendAudioChunk(chunk: Buffer): Promise<void> {
    this.chunks.push(chunk);
  }

  async stop(): Promise<void> {
    if (this.finalCb) {
      this.finalCb("（模拟 ASR 结果）这是模拟的语音转写文本。");
    }
  }

  async cancel(): Promise<void> {
    this.chunks = [];
  }

  onPartial(cb: (text: string) => void): void {
    this.partialCb = cb;
  }

  onFinal(cb: (text: string) => void): void {
    this.finalCb = cb;
  }

  onError(cb: (error: { code: string; message: string }) => void): void {
    this.errorCb = cb;
  }
}

export function createAsrAdapter(): AsrAdapter {
  return new MockAsrAdapter();
}
