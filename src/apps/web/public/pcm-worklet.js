// PCM 采集 AudioWorklet：Float32 → 16kHz Int16 PCM，攒够 200ms 发一次
// 火山要求：16kHz / 16bit / mono → 16000 * 0.2s = 3200 样本/包
// 浏览器 AudioContext 可能是 48k/44.1k，这里线性重采样到 16k
// flush 协议：
//   主线程发 {type:'flush', requestId:string} → worklet 先 postMessage 尾部 PCM buffer（若有），
//   再 post {type:'flushed', requestId} 确认。
// 本文件必须放 public 目录：AudioWorklet 通过 URL 加载，不走打包器
class PcmRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = [];
    this.targetSamples = 3200;
    this.srcRate = sampleRate;
    this.dstRate = 16000;
    this.srcBuf = [];
    this.srcPos = 0;
    this.port.onmessage = (event) => {
      const data = event.data;
      if (typeof data === "string" && data === "flush") {
        this.flush();
      } else if (data && typeof data === "object" && data.type === "flush") {
        const requestId = data.requestId;
        this.flush();
        this.port.postMessage({ type: "flushed", requestId });
      }
    };
  }

  emitChunk(chunk) {
    const pcm16 = new Int16Array(chunk.length);
    for (let i = 0; i < chunk.length; i++) {
      const s = Math.max(-1, Math.min(1, chunk[i]));
      pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    this.port.postMessage(pcm16.buffer, [pcm16.buffer]);
  }

  pushSample(sample) {
    this.buffer.push(sample);
    while (this.buffer.length >= this.targetSamples) {
      this.emitChunk(this.buffer.splice(0, this.targetSamples));
    }
  }

  ingest(channelData) {
    if (this.srcRate === this.dstRate) {
      for (let i = 0; i < channelData.length; i++) {
        this.pushSample(channelData[i]);
      }
      return;
    }

    for (let i = 0; i < channelData.length; i++) {
      this.srcBuf.push(channelData[i]);
    }
    const step = this.srcRate / this.dstRate;
    while (this.srcPos + 1 < this.srcBuf.length) {
      const index = Math.floor(this.srcPos);
      const frac = this.srcPos - index;
      const a = this.srcBuf[index];
      const b = this.srcBuf[index + 1];
      this.pushSample(a + (b - a) * frac);
      this.srcPos += step;
    }
    const consumed = Math.floor(this.srcPos);
    if (consumed > 0) {
      this.srcBuf.splice(0, consumed);
      this.srcPos -= consumed;
    }
  }

  flush() {
    if (this.buffer.length === 0) return;
    const chunk = this.buffer.splice(0, this.buffer.length);
    this.emitChunk(chunk);
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    this.ingest(input[0]);
    return true;
  }
}

registerProcessor("pcm-recorder", PcmRecorderProcessor);
