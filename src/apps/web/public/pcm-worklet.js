// PCM 采集 AudioWorklet：Float32 → Int16 PCM，攒够 200ms 发一次
// 火山要求：16kHz / 16bit / mono → 16000 * 0.2s = 3200 样本/包
// flush 协议：
//   主线程发 {type:'flush', requestId:string} → worklet 先 postMessage 尾部 PCM buffer（若有），
//   再 post {type:'flushed', requestId} 确认。
// 本文件必须放 public 目录：AudioWorklet 通过 URL 加载，不走打包器
class PcmRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = [];
    this.targetSamples = 3200; // 200ms @ 16kHz
    this.port.onmessage = (event) => {
      const data = event.data;
      if (typeof data === "string" && data === "flush") {
        // 兼容旧协议：简单 flush（无 requestId）
        this.flush();
      } else if (data && typeof data === "object" && data.type === "flush") {
        const requestId = data.requestId;
        // 先发送尾部 PCM buffer
        this.flush();
        // 再发送 flushed 确认
        this.port.postMessage({ type: "flushed", requestId });
      }
    };
  }

  flush() {
    if (this.buffer.length === 0) return;
    const chunk = this.buffer.splice(0, this.buffer.length);
    const pcm16 = new Int16Array(chunk.length);
    for (let i = 0; i < chunk.length; i++) {
      const s = Math.max(-1, Math.min(1, chunk[i]));
      pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    this.port.postMessage(pcm16.buffer, [pcm16.buffer]);
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;

    const channelData = input[0]; // mono 取第一个声道
    for (let i = 0; i < channelData.length; i++) {
      this.buffer.push(channelData[i]);
    }

    // 攒够 200ms 就发（transferable 转移所有权，避免拷贝）
    while (this.buffer.length >= this.targetSamples) {
      const chunk = this.buffer.splice(0, this.targetSamples);
      const pcm16 = new Int16Array(chunk.length);
      for (let i = 0; i < chunk.length; i++) {
        const s = Math.max(-1, Math.min(1, chunk[i]));
        pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      this.port.postMessage(pcm16.buffer, [pcm16.buffer]);
    }

    return true;
  }
}

registerProcessor("pcm-recorder", PcmRecorderProcessor);
