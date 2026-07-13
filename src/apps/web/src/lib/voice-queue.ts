// 录音待上传队列：IndexedDB 持久化，刷新后可恢复
// 禁止用 localStorage 存 Blob（Phase 2 §8）

export type RecordingStatus = "pending" | "uploading" | "uploaded" | "failed";

export interface QueuedRecording {
  id: string; // clientSessionId，同时作为 voice_session.id
  blob: Blob;
  mimeType: string;
  durationMs: number;
  createdAt: string;
  status: RecordingStatus;
  error?: string;
}

const DB_NAME = "bzr-voice-queue";
const STORE = "recordings";
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putRecording(item: QueuedRecording): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function getAllRecordings(): Promise<QueuedRecording[]> {
  const db = await openDb();
  try {
    return await new Promise<QueuedRecording[]>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result as QueuedRecording[]);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function removeRecording(id: string): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function updateRecordingStatus(
  id: string,
  status: RecordingStatus,
  error?: string,
): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const item = getReq.result as QueuedRecording | undefined;
        if (!item) {
          resolve();
          return;
        }
        item.status = status;
        if (error !== undefined) {
          item.error = error;
        } else if (status !== "failed") {
          item.error = undefined;
        }
        store.put(item);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
