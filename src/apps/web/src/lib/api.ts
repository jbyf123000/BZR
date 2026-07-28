import type { ApiResult, Class, Student, StudentRecord, Reminder, UploadVoiceResponse, ConfirmationDraft } from "@bzr/shared";

const BASE_URL = "/api";

export class ApiClientError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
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
  const res = await fetch(`${BASE_URL}${path}`, {
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
    ...options,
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

  getStudents: (classId?: string) =>
    request<Student[]>(
      `/students${classId ? `?classId=${classId}` : ""}`,
    ),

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

  getReminders: (status?: string) =>
    request<Reminder[]>(
      `/reminders${status ? `?status=${status}` : ""}`,
    ),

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

  prepareConfirmation: (input: {
    classId: string;
    finalTranscript?: string;
    voiceSessionId?: string;
  }) =>
    request<ConfirmationDraft>("/ai/prepare-confirmation", {
      method: "POST",
      body: JSON.stringify(input),
    }),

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

  exportAll: () => request<Record<string, unknown>>("/export/all"),
};
