// 录音上传逻辑：blob → base64 → API → 成功移除/失败标记
import { api } from "../../lib/api";
import {
  getAllRecordings,
  putRecording,
  removeRecording,
  updateRecordingStatus,
  type QueuedRecording,
} from "../../lib/voice-queue";

// Blob 转 base64（不含 data:URL 前缀）
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export interface UploadResult {
  transcript: string;
  simulated: boolean;
  voiceSessionId: string;
}

// 上传单个录音：先标记 uploading，成功后移除，失败标记 failed
export async function uploadRecording(
  item: QueuedRecording,
): Promise<UploadResult> {
  await updateRecordingStatus(item.id, "uploading");
  try {
    const audioBase64 = await blobToBase64(item.blob);
    const result = await api.uploadVoice({
      clientSessionId: item.id,
      audioBase64,
      mimeType: item.mimeType,
      durationMs: item.durationMs,
    });
    await removeRecording(item.id);
    return {
      transcript: result.transcript,
      simulated: result.simulated,
      voiceSessionId: result.session.id,
    };
  } catch (error) {
    await updateRecordingStatus(
      item.id,
      "failed",
      error instanceof Error ? error.message : "上传失败",
    );
    throw error;
  }
}

// 应用启动时恢复待上传项，逐个重试
export async function retryPendingUploads(
  onUploaded?: (transcript: string, voiceSessionId: string, simulated: boolean) => void,
): Promise<void> {
  const items = await getAllRecordings();
  for (const item of items) {
    if (item.status === "pending" || item.status === "failed") {
      try {
        const result = await uploadRecording(item);
        onUploaded?.(result.transcript, result.voiceSessionId, result.simulated);
      } catch {
        // 失败保留在队列，由 UI 提示重试
      }
    }
  }
}
