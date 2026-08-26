// 待上传队列：展示 IndexedDB 中的 pending/failed 项，支持重试和删除
import { useCallback, useEffect, useRef, useState } from "react";
import {
  getAllRecordings,
  removeRecording,
  type QueuedRecording,
} from "../../lib/voice-queue";
import { uploadRecording } from "./upload";
import "./UploadQueue.css";

function formatDuration(ms: number): string {
  return `${Math.round(ms / 1000)}s`;
}

function statusLabel(status: QueuedRecording["status"]): string {
  switch (status) {
    case "pending":
      return "待上传";
    case "uploading":
      return "上传中";
    case "failed":
      return "失败";
    default:
      return status;
  }
}

export function UploadQueue({
  onUploaded,
  refreshKey,
}: {
  onUploaded: (transcript: string, voiceSessionId: string, simulated: boolean) => void;
  refreshKey: number;
}) {
  const [items, setItems] = useState<QueuedRecording[]>([]);
  const reloadSequenceRef = useRef(0);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const reload = useCallback(async () => {
    const sequence = ++reloadSequenceRef.current;
    try {
      const all = await getAllRecordings();
      if (sequence !== reloadSequenceRef.current) return;
      setItems(
        all.filter(
          (item) =>
            item.status === "pending" ||
            item.status === "failed" ||
            item.status === "uploading",
        ),
      );
    } catch {
      // IndexedDB 不可用
    } finally {
      if (sequence === reloadSequenceRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [refreshKey, reload]);

  const handleRetry = async (item: QueuedRecording) => {
    setBusyId(item.id);
    try {
      const result = await uploadRecording(item);
      onUploaded(result.transcript, result.voiceSessionId, result.simulated);
    } catch {
      // 失败保留在列表
    } finally {
      setBusyId(null);
      await reload();
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm("确认删除这条本地录音？此操作无法撤销。")) return;
    await removeRecording(id);
    await reload();
  };

  if (loading || items.length === 0) return null;

  return (
    <section className="upload-queue" aria-labelledby="upload-queue-title">
      <div className="upload-queue__heading">
        <h2 id="upload-queue-title">待上传录音</h2>
        <p>录音已本地保留，网络恢复后可重试。</p>
      </div>
      <ul className="upload-queue__list">
        {items.map((item) => (
          <li key={item.id} className="upload-queue__item">
            <div className="upload-queue__meta">
              <span
                className={`upload-queue__badge upload-queue__badge--${item.status}`}
              >
                {statusLabel(item.status)}
              </span>
              <span className="upload-queue__duration">
                {formatDuration(item.durationMs)}
              </span>
            </div>
            {item.error && <p className="upload-queue__error">{item.error}</p>}
            <div className="upload-queue__actions">
              <button
                type="button"
                className="text-button"
                disabled={busyId === item.id || item.status === "uploading"}
                onClick={() => void handleRetry(item)}
              >
                {busyId === item.id ? "上传中..." : "重试"}
              </button>
              <button
                type="button"
                className="text-button upload-queue__delete"
                disabled={busyId === item.id}
                onClick={() => void handleDelete(item.id)}
              >
                删除
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
