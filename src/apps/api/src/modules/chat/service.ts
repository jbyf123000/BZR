import { randomUUID } from "node:crypto";
import type {
  ChatAttachmentView,
  ChatConversation,
  ChatConversationDetail,
  ChatMessage,
  ChatMessageStatus,
  ChatModelOption,
} from "@bzr/shared";
import {
  createTextModelAdapter,
  textModelMode,
  type ChatModelContent,
} from "../../adapters/text-model/index.js";
import {
  ALLOWED_IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  createS3ObjectStore,
  isAllowedImageType,
  type ChatObjectStore,
} from "../../adapters/s3/index.js";
import { getDb, transaction } from "../../db/index.js";

const SYSTEM_PROMPT =
  "你是班主任的通用文本助手。回答应清晰、实用；不声称读取学生档案，不生成学生事实记录，不执行外部操作。";
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_CONTEXT_CHARS = 12_000;
const DEFAULT_TITLE = "新对话";
const MODELS_CACHE_TTL_MS = 60_000;
const IMAGE_PLACEHOLDER = "（图片）";

type ChatRole = "system" | "user" | "assistant";

interface ChatAdapter {
  chat: (input: {
    messages: Array<{ role: ChatRole; content: ChatModelContent }>;
    temperature?: number;
    maxTokens?: number;
    model?: string;
    signal?: AbortSignal;
  }) => Promise<string>;
  listModels(): Promise<Array<{ id: string }>>;
}

interface ConversationRow {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string | null;
  status: ChatMessageStatus;
  client_request_id: string | null;
  created_at: string;
}

interface AttachmentRow {
  id: string;
  message_id: string | null;
  object_key: string;
  content_type: string;
  byte_size: number;
  created_at: string;
}

interface ActiveGeneration {
  conversationId: string;
  assistantMessageId: string;
  clientRequestId: string;
  controller: AbortController;
  stopped: boolean;
}

export interface ChatService {
  listConversations(): ChatConversation[];
  createConversation(): ChatConversation;
  getConversation(conversationId: string): ChatConversationDetail;
  deleteConversation(conversationId: string): { deleted: true };
  listModels(): Promise<ChatModelOption[]>;
  uploadAttachment(input: {
    body: Buffer;
    contentType: string;
    filename?: string;
  }): Promise<{ id: string; url: string; contentType: string }>;
  getAttachment(
    attachmentId: string,
  ): Promise<{ body: Buffer; contentType: string }>;
  sendMessage(
    conversationId: string,
    input: {
      content: string;
      clientRequestId: string;
      model?: string;
      attachmentIds?: string[];
    },
  ): Promise<{ userMessage: ChatMessage; assistantMessage: ChatMessage }>;
  retryMessage(
    conversationId: string,
    messageId: string,
    input: { clientRequestId: string; model?: string },
  ): Promise<{ userMessage: ChatMessage; assistantMessage: ChatMessage }>;
  stopGeneration(
    conversationId: string,
    clientRequestId: string,
  ): { stopped: true };
}

export class ChatServiceError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "ChatServiceError";
  }
}

function createConversationId(): string {
  return `chat_${randomUUID().slice(0, 12)}`;
}

function createMessageId(): string {
  return `msg_${randomUUID().slice(0, 12)}`;
}

function createAttachmentId(): string {
  return `att_${randomUUID().slice(0, 12)}`;
}

function rowToConversation(row: ConversationRow): ChatConversation {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToMessage(
  row: MessageRow,
  attachments: ChatAttachmentView[] = [],
): ChatMessage {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role,
    content: row.content,
    status: row.status,
    clientRequestId: row.client_request_id,
    createdAt: row.created_at,
    attachments,
  };
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  );
}

function titleFromContent(content: string): string {
  const normalized = content.replace(/\s+/g, " ").trim();
  if (normalized.length <= 30) return normalized;
  return `${normalized.slice(0, 30)}…`;
}

function loadConversationRow(id: string): ConversationRow | undefined {
  return getDb()
    .prepare("SELECT * FROM chat_conversations WHERE id = ?")
    .get(id) as ConversationRow | undefined;
}

function loadMessageRow(id: string): MessageRow | undefined {
  return getDb()
    .prepare("SELECT * FROM chat_messages WHERE id = ?")
    .get(id) as MessageRow | undefined;
}

function listMessageRows(targetConversationId: string): MessageRow[] {
  return getDb()
    .prepare(
      `SELECT * FROM chat_messages
       WHERE conversation_id = ?
       ORDER BY created_at ASC, id ASC`,
    )
    .all(targetConversationId) as MessageRow[];
}

function findGeneratingAssistant(
  targetConversationId: string,
): MessageRow | undefined {
  return getDb()
    .prepare(
      `SELECT * FROM chat_messages
       WHERE conversation_id = ?
         AND role = 'assistant'
         AND status = 'generating'
       LIMIT 1`,
    )
    .get(targetConversationId) as MessageRow | undefined;
}

function findPreviousMessage(
  targetConversationId: string,
  message: MessageRow,
): MessageRow | undefined {
  return getDb()
    .prepare(
      `SELECT * FROM chat_messages
       WHERE conversation_id = ?
         AND (created_at < ? OR (created_at = ? AND id < ?))
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
    )
    .get(
      targetConversationId,
      message.created_at,
      message.created_at,
      message.id,
    ) as MessageRow | undefined;
}

function buildModelMessages(
  history: MessageRow[],
  currentUserContent: string,
): Array<{ role: ChatRole; content: ChatModelContent }> {
  const completed = history.filter(
    (row) =>
      row.status === "completed" &&
      typeof row.content === "string" &&
      row.content.length > 0,
  );

  const selected: Array<{ role: "user" | "assistant"; content: ChatModelContent }> = [
    { role: "user", content: currentUserContent },
  ];
  let used = currentUserContent.length;

  for (let i = completed.length - 1; i >= 0; i -= 1) {
    const row = completed[i]!;
    const content = row.content as string;
    if (used + content.length > MAX_CONTEXT_CHARS) break;
    selected.push({ role: row.role, content });
    used += content.length;
  }

  selected.reverse();
  return [{ role: "system", content: SYSTEM_PROMPT }, ...selected];
}

function resolveDefaultModelId(): string {
  if (textModelMode() !== "doubao") return "mock";
  const name = (process.env.TEXT_MODEL_NAME ?? "").trim();
  return name || "mock";
}

function normalizeModelList(
  models: Array<{ id: string }>,
  defaultModelId: string,
): ChatModelOption[] {
  const seen = new Set<string>();
  const result: ChatModelOption[] = [];
  for (const item of models) {
    const id = typeof item?.id === "string" ? item.id.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push({ id });
  }
  if (!seen.has(defaultModelId)) {
    result.unshift({ id: defaultModelId });
  }
  return result;
}

export function createChatService(options?: {
  createAdapter?: () => ChatAdapter;
  timeoutMs?: number;
  objectStore?: ChatObjectStore;
}): ChatService {
  const createAdapter =
    options?.createAdapter ??
    (() => createTextModelAdapter() as ChatAdapter);
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const objectStore = options?.objectStore ?? createS3ObjectStore();
  const defaultModelId = resolveDefaultModelId();
  let modelsCache:
    | { expiresAt: number; models: ChatModelOption[] }
    | undefined;
  const lastCreatedAtByConversation = new Map<string, number>();

  function nextCreatedAt(targetConversationId: string): string {
    const row = getDb()
      .prepare(
        `SELECT MAX(created_at) AS max_created_at
         FROM chat_messages
         WHERE conversation_id = ?`,
      )
      .get(targetConversationId) as { max_created_at: string | null };
    const fromDb = row.max_created_at
      ? Date.parse(row.max_created_at)
      : Number.NaN;
    const fromMemory =
      lastCreatedAtByConversation.get(targetConversationId) ?? Number.NaN;
    const lastKnown = Math.max(
      Number.isFinite(fromDb) ? fromDb : 0,
      Number.isFinite(fromMemory) ? fromMemory : 0,
    );
    const next = Math.max(Date.now(), lastKnown + 1);
    lastCreatedAtByConversation.set(targetConversationId, next);
    return new Date(next).toISOString();
  }

  function viewForAttachment(row: AttachmentRow): ChatAttachmentView {
    return {
      id: row.id,
      url: objectStore.browserUrl(row.object_key, row.id),
      contentType: row.content_type,
    };
  }

  function loadAttachmentRowsByMessageIds(messageIds: string[]): AttachmentRow[] {
    if (messageIds.length === 0) return [];
    const placeholders = messageIds.map(() => "?").join(",");
    return getDb()
      .prepare(
        `SELECT * FROM chat_attachments
         WHERE message_id IN (${placeholders})
         ORDER BY created_at ASC, id ASC`,
      )
      .all(...messageIds) as AttachmentRow[];
  }

  function attachmentsByMessageId(
    messageIds: string[],
  ): Map<string, ChatAttachmentView[]> {
    const map = new Map<string, ChatAttachmentView[]>();
    for (const row of loadAttachmentRowsByMessageIds(messageIds)) {
      if (!row.message_id) continue;
      const list = map.get(row.message_id) ?? [];
      list.push(viewForAttachment(row));
      map.set(row.message_id, list);
    }
    return map;
  }

  function messageFromRow(row: MessageRow): ChatMessage {
    return rowToMessage(
      row,
      attachmentsByMessageId([row.id]).get(row.id) ?? [],
    );
  }

  const activeByConversation = new Map<string, ActiveGeneration>();

  function clearActive(
    targetConversationId: string,
    assistantMessageId?: string,
  ): void {
    const active = activeByConversation.get(targetConversationId);
    if (!active) return;
    if (
      assistantMessageId !== undefined &&
      active.assistantMessageId !== assistantMessageId
    ) {
      return;
    }
    activeByConversation.delete(targetConversationId);
  }

  function assertConversation(id: string): ConversationRow {
    const row = loadConversationRow(id);
    if (!row) {
      throw new ChatServiceError(
        "CHAT_CONVERSATION_NOT_FOUND",
        "未找到该对话。",
        404,
      );
    }
    return row;
  }

  function markAssistantFailed(assistantMessageId: string): void {
    getDb()
      .prepare(
        `UPDATE chat_messages
         SET content = NULL, status = 'failed'
         WHERE id = ? AND status = 'generating'`,
      )
      .run(assistantMessageId);
  }

  function markAssistantStopped(assistantMessageId: string): void {
    getDb()
      .prepare(
        `UPDATE chat_messages
         SET content = NULL, status = 'stopped'
         WHERE id = ? AND status = 'generating'`,
      )
      .run(assistantMessageId);
  }

  function tryCompleteAssistant(
    active: ActiveGeneration,
    content: string,
  ): boolean {
    if (active.stopped) return false;
    if (active.controller.signal.aborted) return false;
    const current = activeByConversation.get(active.conversationId);
    if (!current || current.assistantMessageId !== active.assistantMessageId) {
      return false;
    }
    if (!loadConversationRow(active.conversationId)) return false;
    const row = loadMessageRow(active.assistantMessageId);
    if (!row || row.status !== "generating") return false;
    if (!content) return false;

    getDb()
      .prepare(
        `UPDATE chat_messages
         SET content = ?, status = 'completed'
         WHERE id = ? AND status = 'generating'`,
      )
      .run(content, active.assistantMessageId);
    return true;
  }

  async function generateReply(input: {
    conversationId: string;
    userMessage: ChatMessage;
    assistantMessage: ChatMessage;
    clientRequestId: string;
    model: string;
  }): Promise<{ userMessage: ChatMessage; assistantMessage: ChatMessage }> {
    const controller = new AbortController();
    const active: ActiveGeneration = {
      conversationId: input.conversationId,
      assistantMessageId: input.assistantMessage.id,
      clientRequestId: input.clientRequestId,
      controller,
      stopped: false,
    };
    activeByConversation.set(input.conversationId, active);

    let timedOut = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const history = listMessageRows(input.conversationId).filter(
      (row) =>
        row.id !== input.assistantMessage.id &&
        row.id !== input.userMessage.id,
    );
    const messages = buildModelMessages(
      history,
      input.userMessage.content ?? "",
    );

    try {
      const userAttachmentRows = loadAttachmentRowsByMessageIds([
        input.userMessage.id,
      ]);
      if (userAttachmentRows.length > 0) {
        const last = messages[messages.length - 1];
        if (last?.role === "user") {
          const parts: Array<
            | { type: "text"; text: string }
            | { type: "image_url"; image_url: { url: string } }
          > = [{ type: "text", text: input.userMessage.content ?? "" }];
          for (const row of userAttachmentRows) {
            parts.push({
              type: "image_url",
              image_url: { url: await objectStore.modelUrl(row.object_key) },
            });
          }
          last.content = parts;
        }
      }

      const adapter = createAdapter();
      const content = await new Promise<string>((resolve, reject) => {
        timeoutHandle = setTimeout(() => {
          timedOut = true;
          controller.abort();
          reject(new Error("chat generation timeout"));
        }, timeoutMs);
        void adapter
          .chat({
            messages,
            signal: controller.signal,
            model: input.model,
          })
          .then(resolve, reject);
      });

      const trimmed = typeof content === "string" ? content.trim() : "";
      if (!trimmed) {
        markAssistantFailed(input.assistantMessage.id);
        throw new ChatServiceError(
          "CHAT_GENERATION_FAILED",
          "回复服务暂时不可用，请稍后重试。",
          502,
        );
      }

      if (!tryCompleteAssistant(active, trimmed)) {
        const latest = loadMessageRow(input.assistantMessage.id);
        if (latest?.status === "stopped" || active.stopped) {
          throw new ChatServiceError(
            "CHAT_GENERATION_STOPPED",
            "回复已停止。",
            409,
          );
        }
        throw new ChatServiceError(
          "CHAT_GENERATION_FAILED",
          "回复服务暂时不可用，请稍后重试。",
          502,
        );
      }

      const userRow = loadMessageRow(input.userMessage.id);
      return {
        userMessage: userRow ? messageFromRow(userRow) : input.userMessage,
        assistantMessage: messageFromRow(
          loadMessageRow(input.assistantMessage.id)!,
        ),
      };
    } catch (error) {
      if (error instanceof ChatServiceError) throw error;

      if (
        active.stopped ||
        loadMessageRow(input.assistantMessage.id)?.status === "stopped"
      ) {
        throw new ChatServiceError(
          "CHAT_GENERATION_STOPPED",
          "回复已停止。",
          409,
        );
      }

      if (timedOut) {
        markAssistantFailed(input.assistantMessage.id);
        throw new ChatServiceError(
          "CHAT_GENERATION_TIMEOUT",
          "回复超时，请稍后重试。",
          504,
        );
      }

      if (isAbortError(error)) {
        const latest = loadMessageRow(input.assistantMessage.id);
        if (latest?.status === "stopped") {
          throw new ChatServiceError(
            "CHAT_GENERATION_STOPPED",
            "回复已停止。",
            409,
          );
        }
      }

      markAssistantFailed(input.assistantMessage.id);
      throw new ChatServiceError(
        "CHAT_GENERATION_FAILED",
        "回复服务暂时不可用，请稍后重试。",
        502,
      );
    } finally {
      clearTimeout(timeoutHandle);
      clearActive(input.conversationId, input.assistantMessage.id);
    }
  }

  function listConversations(): ChatConversation[] {
    const rows = getDb()
      .prepare(
        `SELECT * FROM chat_conversations
         ORDER BY updated_at DESC, id DESC`,
      )
      .all() as ConversationRow[];
    return rows.map(rowToConversation);
  }

  function createConversation(): ChatConversation {
    const now = new Date().toISOString();
    const id = createConversationId();
    getDb()
      .prepare(
        `INSERT INTO chat_conversations (id, title, created_at, updated_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(id, DEFAULT_TITLE, now, now);
    return rowToConversation(loadConversationRow(id)!);
  }

  function getConversation(
    targetConversationId: string,
  ): ChatConversationDetail {
    const conversation = assertConversation(targetConversationId);
    const rows = listMessageRows(targetConversationId);
    const map = attachmentsByMessageId(rows.map((row) => row.id));
    return {
      conversation: rowToConversation(conversation),
      messages: rows.map((row) =>
        rowToMessage(row, map.get(row.id) ?? []),
      ),
    };
  }

  function deleteConversation(
    targetConversationId: string,
  ): { deleted: true } {
    assertConversation(targetConversationId);
    const active = activeByConversation.get(targetConversationId);
    if (active) {
      active.stopped = true;
      active.controller.abort();
      activeByConversation.delete(targetConversationId);
    }
    lastCreatedAtByConversation.delete(targetConversationId);
    getDb()
      .prepare("DELETE FROM chat_conversations WHERE id = ?")
      .run(targetConversationId);
    return { deleted: true };
  }

  async function listModels(): Promise<ChatModelOption[]> {
    const now = Date.now();
    if (modelsCache && modelsCache.expiresAt > now) {
      return modelsCache.models.map((item) => ({ ...item }));
    }

    try {
      const adapter = createAdapter();
      const models = normalizeModelList(
        await adapter.listModels(),
        defaultModelId,
      );
      modelsCache = {
        expiresAt: now + MODELS_CACHE_TTL_MS,
        models,
      };
      return models.map((item) => ({ ...item }));
    } catch {
      const fallback = [{ id: defaultModelId }];
      return fallback;
    }
  }

  async function resolveRequestedModel(
    model: string | undefined,
  ): Promise<string> {
    if (model === undefined) return defaultModelId;
    const allowed = new Set((await listModels()).map((item) => item.id));
    allowed.add(defaultModelId);
    if (!allowed.has(model)) {
      throw new ChatServiceError(
        "VALIDATION_ERROR",
        "模型不可用。",
        400,
      );
    }
    return model;
  }

  async function uploadAttachment(input: {
    body: Buffer;
    contentType: string;
  }): Promise<{ id: string; url: string; contentType: string }> {
    if (!objectStore.configured) {
      throw new ChatServiceError(
        "VALIDATION_ERROR",
        "图片存储未配置。",
        400,
      );
    }
    if (!isAllowedImageType(input.contentType)) {
      throw new ChatServiceError(
        "VALIDATION_ERROR",
        "仅支持 JPEG、PNG 或 WebP 图片。",
        400,
      );
    }
    if (input.body.byteLength > MAX_IMAGE_BYTES) {
      throw new ChatServiceError(
        "VALIDATION_ERROR",
        "图片不能超过 5MB。",
        400,
      );
    }
    const id = createAttachmentId();
    const now = new Date();
    const yyyy = String(now.getUTCFullYear());
    const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
    const ext = ALLOWED_IMAGE_TYPES[input.contentType];
    const key = `chat/${yyyy}/${mm}/${id}.${ext}`;
    await objectStore.putObject({
      key,
      body: input.body,
      contentType: input.contentType,
    });
    getDb()
      .prepare(
        `INSERT INTO chat_attachments
         (id, message_id, object_key, content_type, byte_size, created_at)
         VALUES (?, NULL, ?, ?, ?, ?)`,
      )
      .run(
        id,
        key,
        input.contentType,
        input.body.byteLength,
        now.toISOString(),
      );
    return {
      id,
      url: objectStore.browserUrl(key, id),
      contentType: input.contentType,
    };
  }

  async function getAttachment(
    attachmentId: string,
  ): Promise<{ body: Buffer; contentType: string }> {
    const row = getDb()
      .prepare("SELECT * FROM chat_attachments WHERE id = ?")
      .get(attachmentId) as AttachmentRow | undefined;
    if (!row) {
      throw new ChatServiceError(
        "CHAT_ATTACHMENT_NOT_FOUND",
        "未找到该附件。",
        404,
      );
    }
    const object = await objectStore.getObject(row.object_key);
    if (!object) {
      throw new ChatServiceError(
        "CHAT_ATTACHMENT_NOT_FOUND",
        "未找到该附件。",
        404,
      );
    }
    return { body: object.body, contentType: row.content_type };
  }

  async function sendMessage(
    targetConversationId: string,
    input: {
      content: string;
      clientRequestId: string;
      model?: string;
      attachmentIds?: string[];
    },
  ): Promise<{ userMessage: ChatMessage; assistantMessage: ChatMessage }> {
    const conversation = assertConversation(targetConversationId);
    if (findGeneratingAssistant(targetConversationId)) {
      throw new ChatServiceError(
        "CHAT_GENERATION_IN_PROGRESS",
        "当前对话正在生成回复。",
        409,
      );
    }

    const attachmentIds = input.attachmentIds;
    if (attachmentIds && attachmentIds.length > 4) {
      throw new ChatServiceError(
        "VALIDATION_ERROR",
        "一次最多发送 4 张图片。",
        400,
      );
    }
    const trimmed = input.content.trim();
    if (!trimmed && (!attachmentIds || attachmentIds.length === 0)) {
      throw new ChatServiceError(
        "VALIDATION_ERROR",
        "请输入文字或添加图片。",
        400,
      );
    }
    const storedContent = trimmed || IMAGE_PLACEHOLDER;

    const model = await resolveRequestedModel(input.model);

    const userCreatedAt = nextCreatedAt(targetConversationId);
    const assistantCreatedAt = nextCreatedAt(targetConversationId);
    const userMessageRow: MessageRow = {
      id: createMessageId(),
      conversation_id: targetConversationId,
      role: "user",
      content: storedContent,
      status: "completed",
      client_request_id: null,
      created_at: userCreatedAt,
    };
    const assistantMessageRow: MessageRow = {
      id: createMessageId(),
      conversation_id: targetConversationId,
      role: "assistant",
      content: null,
      status: "generating",
      client_request_id: input.clientRequestId,
      created_at: assistantCreatedAt,
    };

    transaction(() => {
      const db = getDb();
      db.prepare(
        `INSERT INTO chat_messages
         (id, conversation_id, role, content, status, client_request_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        userMessageRow.id,
        userMessageRow.conversation_id,
        userMessageRow.role,
        userMessageRow.content,
        userMessageRow.status,
        userMessageRow.client_request_id,
        userMessageRow.created_at,
      );
      db.prepare(
        `INSERT INTO chat_messages
         (id, conversation_id, role, content, status, client_request_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        assistantMessageRow.id,
        assistantMessageRow.conversation_id,
        assistantMessageRow.role,
        assistantMessageRow.content,
        assistantMessageRow.status,
        assistantMessageRow.client_request_id,
        assistantMessageRow.created_at,
      );

      if (attachmentIds && attachmentIds.length > 0) {
        const placeholders = attachmentIds.map(() => "?").join(",");
        const rows = db
          .prepare(
            `SELECT * FROM chat_attachments WHERE id IN (${placeholders})`,
          )
          .all(...attachmentIds) as AttachmentRow[];
        if (rows.length !== attachmentIds.length) {
          throw new ChatServiceError("VALIDATION_ERROR", "附件无效。", 400);
        }
        for (const row of rows) {
          if (row.message_id !== null) {
            throw new ChatServiceError("VALIDATION_ERROR", "附件无效。", 400);
          }
        }
        const bind = db.prepare(
          `UPDATE chat_attachments SET message_id = ? WHERE id = ? AND message_id IS NULL`,
        );
        for (const id of attachmentIds) {
          const result = bind.run(userMessageRow.id, id);
          if (result.changes !== 1) {
            throw new ChatServiceError("VALIDATION_ERROR", "附件无效。", 400);
          }
        }
      }

      let nextTitle = conversation.title;
      if (conversation.title === DEFAULT_TITLE) {
        nextTitle = titleFromContent(storedContent);
      }
      db.prepare(
        `UPDATE chat_conversations
         SET title = ?, updated_at = ?
         WHERE id = ?`,
      ).run(nextTitle, assistantCreatedAt, targetConversationId);
    });

    return generateReply({
      conversationId: targetConversationId,
      userMessage: messageFromRow(userMessageRow),
      assistantMessage: rowToMessage(assistantMessageRow),
      clientRequestId: input.clientRequestId,
      model,
    });
  }

  async function retryMessage(
    targetConversationId: string,
    targetMessageId: string,
    input: { clientRequestId: string; model?: string },
  ): Promise<{ userMessage: ChatMessage; assistantMessage: ChatMessage }> {
    assertConversation(targetConversationId);
    if (findGeneratingAssistant(targetConversationId)) {
      throw new ChatServiceError(
        "CHAT_GENERATION_IN_PROGRESS",
        "当前对话正在生成回复。",
        409,
      );
    }

    const assistant = loadMessageRow(targetMessageId);
    if (
      !assistant ||
      assistant.conversation_id !== targetConversationId ||
      assistant.role !== "assistant" ||
      assistant.status !== "failed"
    ) {
      throw new ChatServiceError(
        "CHAT_MESSAGE_NOT_FOUND",
        "未找到该消息。",
        404,
      );
    }

    const previous = findPreviousMessage(targetConversationId, assistant);
    if (
      !previous ||
      previous.role !== "user" ||
      previous.status !== "completed" ||
      typeof previous.content !== "string"
    ) {
      throw new ChatServiceError(
        "CHAT_MESSAGE_NOT_FOUND",
        "未找到该消息。",
        404,
      );
    }

    const model = await resolveRequestedModel(input.model);

    const now = new Date().toISOString();
    getDb()
      .prepare(
        `UPDATE chat_messages
         SET content = NULL,
             status = 'generating',
             client_request_id = ?
         WHERE id = ?`,
      )
      .run(input.clientRequestId, assistant.id);
    getDb()
      .prepare(
        `UPDATE chat_conversations
         SET updated_at = ?
         WHERE id = ?`,
      )
      .run(now, targetConversationId);

    const refreshed = loadMessageRow(assistant.id)!;
    return generateReply({
      conversationId: targetConversationId,
      userMessage: messageFromRow(previous),
      assistantMessage: rowToMessage(refreshed),
      clientRequestId: input.clientRequestId,
      model,
    });
  }

  function stopGeneration(
    targetConversationId: string,
    clientRequestId: string,
  ): { stopped: true } {
    assertConversation(targetConversationId);

    const row = getDb()
      .prepare(
        `SELECT * FROM chat_messages
         WHERE conversation_id = ?
           AND client_request_id = ?
           AND role = 'assistant'
         LIMIT 1`,
      )
      .get(targetConversationId, clientRequestId) as MessageRow | undefined;

    if (!row) {
      throw new ChatServiceError(
        "CHAT_GENERATION_NOT_FOUND",
        "未找到该生成任务。",
        404,
      );
    }

    if (row.status === "stopped") {
      return { stopped: true };
    }

    if (row.status === "completed" || row.status === "failed") {
      throw new ChatServiceError(
        "CHAT_GENERATION_NOT_ACTIVE",
        "当前生成任务已结束。",
        409,
      );
    }

    const active = activeByConversation.get(targetConversationId);
    if (active && active.assistantMessageId === row.id) {
      active.stopped = true;
      active.controller.abort();
    }

    markAssistantStopped(row.id);
    clearActive(targetConversationId, row.id);
    return { stopped: true };
  }

  return {
    listConversations,
    createConversation,
    getConversation,
    deleteConversation,
    listModels,
    uploadAttachment,
    getAttachment,
    sendMessage,
    retryMessage,
    stopGeneration,
  };
}
