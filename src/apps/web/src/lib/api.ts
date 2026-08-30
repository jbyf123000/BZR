import type {
  ApiResult,
  Class,
  Student,
  StudentImportDraft,
  StudentRecord,
  Reminder,
  UploadVoiceResponse,
  ConfirmationDraft,
  RecordRangePreset,
  RecordTimelinePage,
  RecordType,
  RecordTimeRange,
  StudentSituationResult,
  TalkCardResult,
  ParentMessageResult,
  FullDataExport,
  BackupStatus,
  BackupCreateResult,
  DiagnosticSummary,
  ChatAttachmentView,
  ChatConversation,
  ChatConversationDetail,
  ChatMessage,
  ChatModelList,
} from "@bzr/shared";
import type { ServiceHealth } from "./preferences";

const BASE_URL = "/api";

export class ApiClientError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

// 会话过期回调：业务请求收到 401 时触发，由 App 注册以返回登录页
let authExpiredHandler: (() => void) | null = null;

export function setAuthExpiredHandler(fn: (() => void) | null): void {
  authExpiredHandler = fn;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (
    options.body != null &&
    !headers.has("Content-Type") &&
    !(options.body instanceof FormData)
  ) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(`${BASE_URL}${path}`, {
    credentials: "include",
    ...options,
    headers,
  });

  const json = (await res.json().catch(() => null)) as ApiResult<T> | null;
  // 业务请求 401（会话过期）触发全局回调；/auth/ 路径由调用方自行处理
  if (res.status === 401 && !path.startsWith("/auth/")) {
    authExpiredHandler?.();
  }
  if (!json) {
    throw new ApiClientError("服务返回了无法识别的响应。", res.status);
  }
  if (!json.ok) {
    throw new ApiClientError(
      json.error?.message ?? "请求失败",
      res.status,
      json.error?.code,
      json.error?.details,
    );
  }
  return json.data;
}

export const api = {
  login: (password: string) =>
    request<{ user: { id: string; displayName: string } }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),

  logout: () =>
    request<{ success: true }>("/auth/logout", { method: "POST" }),

  getMe: () =>
    request<{ user: { id: string; displayName: string } }>("/auth/me"),

  getClasses: () => request<Class[]>("/classes"),

  createClass: (input: {
    name: string;
    grade?: string;
    schoolYear?: string;
  }) =>
    request<Class>("/classes", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  deleteClass: (id: string) =>
    request<{ deleted: true }>(`/classes/${id}`, {
      method: "DELETE",
    }),

  getStudents: (classId?: string) =>
    request<Student[]>(
      `/students${classId ? `?classId=${classId}` : ""}`,
    ),

  getRecordTimeline: (filter: {
    studentId: string;
    preset?: RecordRangePreset;
    from?: string;
    to?: string;
    type?: RecordType;
    limit?: number;
    cursor?: string;
  }) => {
    const params = new URLSearchParams({ studentId: filter.studentId });
    if (filter.preset) params.set("preset", String(filter.preset));
    if (filter.from) params.set("from", filter.from);
    if (filter.to) params.set("to", filter.to);
    if (filter.type) params.set("type", filter.type);
    if (filter.limit) params.set("limit", String(filter.limit));
    if (filter.cursor) params.set("cursor", filter.cursor);
    return request<RecordTimelinePage>(`/records/timeline?${params.toString()}`);
  },

  getRecordById: (id: string, studentId: string) =>
    request<StudentRecord>(`/records/${id}?studentId=${encodeURIComponent(studentId)}`),

  queryStudent: (input: { studentId: string; timeRange?: RecordTimeRange; type?: RecordType }) =>
    request<StudentSituationResult>("/ai/query-student", { method: "POST", body: JSON.stringify(input) }),

  generateTalkCard: (input: { studentId: string; timeRange?: RecordTimeRange; recordIds: string[] }) =>
    request<TalkCardResult>("/ai/generate-talk-card", { method: "POST", body: JSON.stringify(input) }),

  generateParentMessage: (input: { studentId: string; timeRange?: RecordTimeRange; recordId: string }) =>
    request<ParentMessageResult>("/ai/generate-parent-message", { method: "POST", body: JSON.stringify(input) }),

  getRecords: (filter?: {
    studentId?: string;
    type?: string;
    from?: string;
    to?: string;
  }) => {
    const params = new URLSearchParams();
    if (filter?.studentId) params.set("studentId", filter.studentId);
    if (filter?.type) params.set("type", filter.type);
    if (filter?.from) params.set("from", filter.from);
    if (filter?.to) params.set("to", filter.to);
    return request<StudentRecord[]>(`/records?${params.toString()}`);
  },

  getReminders: (status?: "pending" | "completed", studentId?: string) => {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    if (studentId) params.set("studentId", studentId);
    const query = params.toString();
    return request<Reminder[]>(`/reminders${query ? `?${query}` : ""}`);
  },


  createReminder: (input: { studentId?: string; recordId?: string; dueAt: string; content: string }) =>
    request<Reminder>("/reminders", { method: "POST", body: JSON.stringify(input) }),

  completeReminder: (id: string) =>
    request<Reminder>(`/reminders/${id}`, { method: "PATCH", body: JSON.stringify({ status: "completed" }) }),
  createStudent: (input: {
    classId: string;
    name: string;
    gender?: string;
    studentNo?: string;
    aliases?: string[];
    notes?: string;
  }) =>
    request<Student>("/students", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateStudent: (
    id: string,
    input: {
      name: string;
      gender?: string;
      studentNo?: string;
      aliases?: string[];
      notes?: string;
    },
  ) =>
    request<Student>(`/students/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  deleteStudent: (id: string) =>
    request<{ deleted: true }>(`/students/${id}`, {
      method: "DELETE",
    }),

  previewStudentImport: (input: {
    classId: string;
    text?: string;
    file?: File;
  }) => {
    if (input.file) {
      const body = new FormData();
      body.append("classId", input.classId);
      if (input.text) body.append("text", input.text);
      body.append("file", input.file);
      return request<{ drafts: StudentImportDraft[] }>(
        "/students/import/preview",
        { method: "POST", body },
      );
    }
    return request<{ drafts: StudentImportDraft[] }>(
      "/students/import/preview",
      {
        method: "POST",
        body: JSON.stringify({
          classId: input.classId,
          text: input.text ?? "",
        }),
      },
    );
  },

  createStudentsBatch: (input: {
    classId: string;
    students: Array<{
      name: string;
      gender?: string;
      studentNo?: string;
      aliases?: string[];
    }>;
  }) =>
    request<{ students: Student[] }>("/students/batch", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  createRecord: (input: {
    studentIds: string[];
    type: string;
    occurredAt: string;
    title: string;
    summary: string;
    details?: string;
    involvedPeople?: string[];
    teacherAction?: string;
    followUp?: string;
    source: string;
    rawTranscript?: string;
    normalizedText?: string;
    aiStructuredJson?: Record<string, unknown>;
    reminders?: Array<{
      studentId?: string;
      dueAt: string;
      content: string;
    }>;
    voiceSessionId?: string;
  }) =>
    request<{
      record: StudentRecord;
      createdReminderIds: string[];
      created?: boolean;
    }>("/records", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  prepareConfirmation: (
    input: {
      classId: string;
      finalTranscript?: string;
      voiceSessionId?: string;
    },
    init?: { signal?: AbortSignal },
  ) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 28_000);
    const onAbort = () => controller.abort();
    init?.signal?.addEventListener("abort", onAbort);
    return request<ConfirmationDraft>("/ai/prepare-confirmation", {
      method: "POST",
      body: JSON.stringify(input),
      signal: controller.signal,
    }).finally(() => {
      clearTimeout(timer);
      init?.signal?.removeEventListener("abort", onAbort);
    });
  },

  updateRecord: (
    id: string,
    input: {
      title?: string;
      summary?: string;
      details?: string;
      involvedPeople?: string[];
      teacherAction?: string;
      followUp?: string;
    },
  ) =>
    request<StudentRecord>(`/records/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  deleteRecord: (id: string) =>
    request<{ deleted: true }>(`/records/${id}`, {
      method: "DELETE",
    }),

  uploadVoice: (input: {
    clientSessionId: string;
    audioBase64: string;
    mimeType: string;
    durationMs: number;
  }) =>
    request<UploadVoiceResponse>("/voice/upload", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  exportAll: () => request<FullDataExport>("/export/all"),
  getBackupStatus: () => request<BackupStatus>("/backup/status"),
  createBackup: () =>
    request<BackupCreateResult>("/backup", {
      method: "POST",
    }),
  getDiagnosticSummary: () => request<DiagnosticSummary>("/diagnostics/summary"),

  getChatConversations: () =>
    request<ChatConversation[]>("/chat/conversations"),

  createChatConversation: () =>
    request<ChatConversation>("/chat/conversations", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  getChatConversation: (id: string) =>
    request<ChatConversationDetail>(`/chat/conversations/${id}`),

  deleteChatConversation: (id: string) =>
    request<{ deleted: true }>(`/chat/conversations/${id}`, {
      method: "DELETE",
    }),

  getChatModels: () => request<ChatModelList>("/chat/models"),

  uploadChatAttachment: (file: File) => {
    const body = new FormData();
    body.append("file", file);
    return request<ChatAttachmentView>("/chat/attachments", {
      method: "POST",
      body,
    });
  },

  sendChatMessage: (
    id: string,
    input: {
      content: string;
      clientRequestId: string;
      model?: string;
      attachmentIds?: string[];
    },
    options?: { signal?: AbortSignal },
  ) =>
    request<{ userMessage: ChatMessage; assistantMessage: ChatMessage }>(
      `/chat/conversations/${id}/messages`,
      {
        method: "POST",
        body: JSON.stringify(input),
        signal: options?.signal,
      },
    ),

  retryChatMessage: (
    id: string,
    messageId: string,
    input: { clientRequestId: string; model?: string },
    options?: { signal?: AbortSignal },
  ) =>
    request<{ userMessage: ChatMessage; assistantMessage: ChatMessage }>(
      `/chat/conversations/${id}/messages/${messageId}/retry`,
      {
        method: "POST",
        body: JSON.stringify(input),
        signal: options?.signal,
      },
    ),

  stopChatGeneration: (id: string, clientRequestId: string) =>
    request<{ stopped: true }>(
      `/chat/conversations/${id}/generations/${clientRequestId}/stop`,
      {
        method: "POST",
      },
    ),

  getHealth: async (): Promise<ServiceHealth> => {
    const res = await fetch(`${BASE_URL}/health`);
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      asr?: string;
      textModel?: string;
    } | null;
    if (!res.ok || !json?.ok) {
      throw new ApiClientError("服务状态不可用。", res.status);
    }
    return {
      asr: json.asr === "volcano" ? "volcano" : "mock",
      textModel: json.textModel === "doubao" ? "doubao" : "mock",
    };
  },
};
