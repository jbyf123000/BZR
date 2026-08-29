import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";
import type {
  ChatConversation,
  ChatConversationDetail,
  ChatMessage,
} from "@bzr/shared";
import { api, ApiClientError } from "../../lib/api";
import "./ChatPage.css";

type ChatPageProps = {
  feedbackMode: boolean;
  textModelMock: boolean;
};

const CHAT_MODEL_STORAGE_KEY = "bzr.chat.model";
const CHAT_SESSIONS_COLLAPSED_KEY = "bzr.chat.sessions.collapsed";
const IMAGE_PLACEHOLDER = "（图片）";

type PendingImage = { id: string; file: File; previewUrl: string };


function isDesktopPointer(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(pointer: fine)").matches ||
    window.matchMedia("(min-width: 860px)").matches
  );
}

function readStoredChatModel(): string {
  try {
    return window.localStorage.getItem(CHAT_MODEL_STORAGE_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

function writeStoredChatModel(id: string): void {
  try {
    window.localStorage.setItem(CHAT_MODEL_STORAGE_KEY, id);
  } catch {
    /* ignore quota / private mode */
  }
}

function sortConversations(list: ChatConversation[]): ChatConversation[] {
  return [...list].sort((a, b) => {
    if (a.updatedAt === b.updatedAt) return b.id.localeCompare(a.id);
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export function ChatPage({ feedbackMode, textModelMock }: ChatPageProps) {
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ChatConversationDetail | null>(null);
  const [draft, setDraft] = useState("");
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [sessionPanelOpen, setSessionPanelOpen] = useState(false);
  const [sessionsCollapsed, setSessionsCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem(CHAT_SESSIONS_COLLAPSED_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [optimisticUser, setOptimisticUser] = useState<ChatMessage | null>(null);
  const [models, setModels] = useState<Array<{ id: string }>>([]);
  const [selectedModel, setSelectedModel] = useState("");
  const [loadingModels, setLoadingModels] = useState(
    () => !(textModelMock && !feedbackMode),
  );
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
  const [uploading, setUploading] = useState(false);

  const requestVersionRef = useRef(0);
  const detailVersionRef = useRef(0);
  const activeIdRef = useRef<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const activeClientRequestIdRef = useRef<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingImagesRef = useRef<PendingImage[]>([]);
  pendingImagesRef.current = pendingImages;
  const mockBlocked = textModelMock && !feedbackMode;
  const mockFeedback = textModelMock && feedbackMode;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestVersionRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      activeClientRequestIdRef.current = null;
      for (const item of pendingImagesRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  useEffect(() => {
    if (mockBlocked) {
      setLoadingModels(false);
      return;
    }
    let cancelled = false;
    setLoadingModels(true);
    void api
      .getChatModels()
      .then((list) => {
        if (cancelled || !mountedRef.current) return;
        const next = Array.isArray(list.models) ? list.models : [];
        setModels(next);
        if (next.length === 0) return;
        const stored = readStoredChatModel();
        const chosen =
          (stored && next.some((item) => item.id === stored) && stored) ||
          next[0]!.id;
        setSelectedModel(chosen);
        writeStoredChatModel(chosen);
      })
      .catch(() => {
        /* keep composer usable; send without model uses backend default */
      })
      .finally(() => {
        if (cancelled || !mountedRef.current) return;
        setLoadingModels(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mockBlocked]);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [detail, optimisticUser, generating, scrollToBottom]);

  const loadDetail = useCallback(async (conversationId: string) => {
    const version = ++detailVersionRef.current;
    setLoadingDetail(true);
    setErrorMessage("");
    try {
      const next = await api.getChatConversation(conversationId);
      if (
        !mountedRef.current ||
        version !== detailVersionRef.current ||
        activeIdRef.current !== conversationId
      ) {
        return;
      }
      setDetail(next);
      activeIdRef.current = next.conversation.id;
      setActiveId(next.conversation.id);
      setOptimisticUser(null);
    } catch (error) {
      if (
        !mountedRef.current ||
        version !== detailVersionRef.current ||
        activeIdRef.current !== conversationId
      )
        return;
      setErrorMessage(
        error instanceof Error ? error.message : "加载对话失败。",
      );
    } finally {
      if (
        mountedRef.current &&
        version === detailVersionRef.current &&
        activeIdRef.current === conversationId
      ) {
        setLoadingDetail(false);
      }
    }
  }, []);

  const openLatestOrCreate = useCallback(
    async (list: ChatConversation[]) => {
      if (list.length === 0) {
        const created = await api.createChatConversation();
        if (!mountedRef.current) return;
        detailVersionRef.current += 1;
        setLoadingDetail(false);
        setConversations([created]);
        activeIdRef.current = created.id;
        setActiveId(created.id);
        setDetail({ conversation: created, messages: [] });
        setOptimisticUser(null);
        return;
      }
      const latest = sortConversations(list)[0];
      setConversations(sortConversations(list));
      activeIdRef.current = latest.id;
      setActiveId(latest.id);
      await loadDetail(latest.id);
    },
    [loadDetail],
  );

  const bootstrap = useCallback(async () => {
    setLoadingList(true);
    setErrorMessage("");
    try {
      const list = await api.getChatConversations();
      if (!mountedRef.current) return;
      await openLatestOrCreate(list);
    } catch (error) {
      if (!mountedRef.current) return;
      setErrorMessage(
        error instanceof Error ? error.message : "加载会话列表失败。",
      );
    } finally {
      if (mountedRef.current) setLoadingList(false);
    }
  }, [openLatestOrCreate]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const refreshConversations = useCallback(async () => {
    const list = await api.getChatConversations();
    if (!mountedRef.current) return list;
    setConversations(sortConversations(list));
    return list;
  }, []);

  const invalidateRequest = useCallback(() => {
    requestVersionRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    activeClientRequestIdRef.current = null;
    setGenerating(false);
  }, []);

  const handleSelectConversation = async (conversationId: string) => {
    if (conversationId === activeId || generating) return;
    setSessionPanelOpen(false);
    setOptimisticUser(null);
    setStatusMessage("");
    setDraft("");
    for (const item of pendingImages) URL.revokeObjectURL(item.previewUrl);
    setPendingImages([]);
    activeIdRef.current = conversationId;
    setActiveId(conversationId);
    await loadDetail(conversationId);
  };

  const handleCreateConversation = async () => {
    if (generating) return;
    setErrorMessage("");
    setStatusMessage("");
    try {
      const created = await api.createChatConversation();
      if (!mountedRef.current) return;
      detailVersionRef.current += 1;
      setLoadingDetail(false);
      setConversations((prev) => sortConversations([created, ...prev]));
      activeIdRef.current = created.id;
      setActiveId(created.id);
      setDetail({ conversation: created, messages: [] });
      setOptimisticUser(null);
      setDraft("");
      setSessionPanelOpen(false);
    } catch (error) {
      if (!mountedRef.current) return;
      setErrorMessage(
        error instanceof Error ? error.message : "创建对话失败。",
      );
    }
  };

  const handleDeleteConversation = async () => {
    if (!activeId || generating) return;
    const confirmed = window.confirm(
      "删除此对话后，消息无法恢复。确定删除吗？",
    );
    if (!confirmed) return;

    const deletingId = activeId;
    setErrorMessage("");
    setStatusMessage("");
    invalidateRequest();
    try {
      await api.deleteChatConversation(deletingId);
      if (!mountedRef.current) return;
      const remaining = (await refreshConversations()).filter(
        (item) => item.id !== deletingId,
      );
      setOptimisticUser(null);
      setDraft("");
      setSessionPanelOpen(false);
      if (remaining.length === 0) {
        const created = await api.createChatConversation();
        if (!mountedRef.current) return;
        detailVersionRef.current += 1;
        setLoadingDetail(false);
        setConversations([created]);
        activeIdRef.current = created.id;
        setActiveId(created.id);
        setDetail({ conversation: created, messages: [] });
        return;
      }
      const latest = sortConversations(remaining)[0];
      activeIdRef.current = latest.id;
      setActiveId(latest.id);
      await loadDetail(latest.id);
    } catch (error) {
      if (!mountedRef.current) return;
      setErrorMessage(
        error instanceof Error ? error.message : "删除对话失败。",
      );
    }
  };

  const clearPendingImages = () => {
    for (const item of pendingImagesRef.current) {
      URL.revokeObjectURL(item.previewUrl);
    }
    setPendingImages([]);
  };

  const runGeneration = async (params: {
    mode: "send" | "retry";
    content?: string;
    messageId?: string;
  }) => {
    if (!activeId || generating || uploading) return;

    const content = (params.content ?? "").trim();
    const files = params.mode === "send" ? pendingImages : [];
    if (params.mode === "send") {
      if (content.length === 0 && files.length === 0) {
        setErrorMessage("请输入文字或添加图片。");
        return;
      }
      if (content.length > 4000) {
        setErrorMessage("请输入 1 到 4000 个字符的内容。");
        return;
      }
    }

    const clientRequestId = crypto.randomUUID();
    const version = ++requestVersionRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    activeClientRequestIdRef.current = clientRequestId;
    setGenerating(true);
    setErrorMessage("");
    setStatusMessage("");

    let uploaded: Array<{ id: string; url: string; contentType: string }> = [];
    if (params.mode === "send" && files.length > 0) {
      setUploading(true);
      try {
        for (const item of files) {
          uploaded.push(await api.uploadChatAttachment(item.file));
        }
      } catch (error) {
        if (!mountedRef.current || version !== requestVersionRef.current) return;
        setErrorMessage(
          error instanceof Error ? error.message : "图片上传失败。",
        );
        setGenerating(false);
        setUploading(false);
        abortRef.current = null;
        activeClientRequestIdRef.current = null;
        return;
      }
      setUploading(false);
    }

    if (params.mode === "send") {
      const optimistic: ChatMessage = {
        id: `optimistic_${clientRequestId}`,
        conversationId: activeId,
        role: "user",
        content: content || (uploaded.length > 0 ? IMAGE_PLACEHOLDER : content),
        status: "completed",
        clientRequestId,
        createdAt: new Date().toISOString(),
        attachments: uploaded,
      };
      setOptimisticUser(optimistic);
      setDraft("");
      clearPendingImages();
    }

    try {
      if (params.mode === "send") {
        const payload: {
          content: string;
          clientRequestId: string;
          model?: string;
          attachmentIds?: string[];
        } = { content, clientRequestId };
        if (selectedModel.trim()) payload.model = selectedModel.trim();
        if (uploaded.length > 0) {
          payload.attachmentIds = uploaded.map((item) => item.id);
        }
        await api.sendChatMessage(activeId, payload, {
          signal: controller.signal,
        });
      } else {
        if (!params.messageId) return;
        const payload: { clientRequestId: string; model?: string } = {
          clientRequestId,
        };
        if (selectedModel.trim()) payload.model = selectedModel.trim();
        await api.retryChatMessage(activeId, params.messageId, payload, {
          signal: controller.signal,
        });
      }

      if (
        !mountedRef.current ||
        version !== requestVersionRef.current ||
        controller.signal.aborted
      ) {
        return;
      }

      const next = await api.getChatConversation(activeId);
      if (
        !mountedRef.current ||
        version !== requestVersionRef.current ||
        controller.signal.aborted
      ) {
        return;
      }
      detailVersionRef.current += 1;
      setLoadingDetail(false);
      setDetail(next);
      setOptimisticUser(null);
      setConversations((prev) =>
        sortConversations(
          prev.map((item) =>
            item.id === next.conversation.id ? next.conversation : item,
          ),
        ),
      );
    } catch (error) {
      if (
        !mountedRef.current ||
        version !== requestVersionRef.current ||
        controller.signal.aborted
      ) {
        return;
      }

      const aborted =
        (error instanceof DOMException && error.name === "AbortError") ||
        (error instanceof Error && error.name === "AbortError");
      if (aborted) return;

      if (
        error instanceof ApiClientError &&
        error.code === "CHAT_GENERATION_STOPPED"
      ) {
        try {
          const next = await api.getChatConversation(activeId);
          if (
            mountedRef.current &&
            version === requestVersionRef.current &&
            !controller.signal.aborted
          ) {
            setDetail(next);
            setOptimisticUser(null);
          }
        } catch {
          /* ignore reload failure after stop race */
        }
        return;
      }

      setErrorMessage(
        error instanceof Error ? error.message : "发送失败，请稍后重试。",
      );
      try {
        const next = await api.getChatConversation(activeId);
        if (
          mountedRef.current &&
          version === requestVersionRef.current &&
          !controller.signal.aborted
        ) {
          setDetail(next);
          const persisted = next.messages.some(
            (message) => message.clientRequestId === clientRequestId,
          );
          if (!persisted && params.mode === "send") {
            setDraft(content);
          }
          setOptimisticUser(null);
        }
      } catch {
        if (
          mountedRef.current &&
          version === requestVersionRef.current &&
          !controller.signal.aborted &&
          params.mode === "send"
        ) {
          setDraft(content);
        }
      }
    } finally {
      if (
        mountedRef.current &&
        version === requestVersionRef.current &&
        abortRef.current === controller
      ) {
        abortRef.current = null;
        activeClientRequestIdRef.current = null;
        setGenerating(false);
      }
    }
  };
  const handleSend = () => {
    if (mockBlocked || generating || uploading || !activeId) return;
    void runGeneration({ mode: "send", content: draft });
  };

  const handleRetry = (messageId: string) => {
    if (mockBlocked || generating || !activeId) return;
    void runGeneration({ mode: "retry", messageId });
  };

  const handlePickImages = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (chosen.length === 0) return;
    setPendingImages((prev) => {
      const room = Math.max(0, 4 - prev.length);
      const added = chosen.slice(0, room).map((file) => ({
        id: crypto.randomUUID(),
        file,
        previewUrl: URL.createObjectURL(file),
      }));
      return [...prev, ...added];
    });
  };

  const handleRemovePending = (id: string) => {
    setPendingImages((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  const handleStop = async () => {
    if (!activeId || !generating) return;
    const conversationId = activeId;
    const clientRequestId = activeClientRequestIdRef.current;
    const controller = abortRef.current;
    const version = ++requestVersionRef.current;

    try {
      if (clientRequestId) {
        await api.stopChatGeneration(conversationId, clientRequestId);
      }
    } catch {
      /* still abort local request and reload */
    }

    if (abortRef.current === controller) {
      controller?.abort();
      abortRef.current = null;
    }
    if (activeClientRequestIdRef.current === clientRequestId) {
      activeClientRequestIdRef.current = null;
    }

    if (!mountedRef.current || version !== requestVersionRef.current) return;

    setGenerating(false);

    await loadDetail(conversationId);
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setStatusMessage("已复制");
    } catch {
      setStatusMessage("复制失败，请手动复制");
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter") return;
    if (!isDesktopPointer()) return;
    if (event.shiftKey) return;
    event.preventDefault();
    handleSend();
  };

  const messages = detail?.messages ?? [];
  const showOptimistic =
    optimisticUser != null &&
    !messages.some(
      (message) =>
        message.role === "user" &&
        message.clientRequestId === optimisticUser.clientRequestId,
    );

  const inputDisabled =
    mockBlocked || generating || uploading || !activeId || loadingList || loadingDetail;
  const sessionControlsDisabled = generating || loadingList;
  const sendDisabled =
    inputDisabled || (draft.trim().length === 0 && pendingImages.length === 0);

  return (
    <main className="chat-page page-layout">
      <div className="chat-page__header">
        <div>
          <h1>对话</h1>
          <p>通用文本助手，不连接学生档案。</p>
        </div>
        <div className="chat-page__header-actions">
          <button
            type="button"
            className="secondary-button chat-page__sessions-toggle"
            onClick={() => setSessionPanelOpen(true)}
            disabled={sessionControlsDisabled}
          >
            会话
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => void handleCreateConversation()}
            disabled={sessionControlsDisabled}
          >
            新对话
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => void handleDeleteConversation()}
            disabled={sessionControlsDisabled || !activeId}
          >
            删除
          </button>
        </div>
      </div>

      {mockBlocked && (
        <div className="page-alert" role="alert">
          当前为模拟服务，正式对话已停用
        </div>
      )}
      {mockFeedback && (
        <div className="page-alert page-alert--notice" role="status">
          试用反馈模式：当前对话为模拟结果，仅供反馈。
        </div>
      )}
      {errorMessage && (
        <div className="page-alert" role="alert">
          {errorMessage}
        </div>
      )}
      {statusMessage && (
        <div className="chat-page__status" role="status">
          {statusMessage}
        </div>
      )}

      <div
        className={`chat-layout${sessionsCollapsed ? " chat-layout--sessions-collapsed" : ""}`}
      >
        <aside
          className={`chat-session-panel${sessionPanelOpen ? " chat-session-panel--open" : ""}`}
          id="chat-session-panel"
          aria-label="会话列表"
        >
          <div className="chat-session-panel__top">
            <strong className="chat-session-panel__title">会话</strong>
            <button
              type="button"
              className="text-button chat-session-panel__close"
              onClick={() => setSessionPanelOpen(false)}
            >
              关闭
            </button>
            <button
              type="button"
              className="text-button chat-session-panel__collapse"
              aria-expanded={!sessionsCollapsed}
              aria-controls="chat-session-panel"
              aria-label={sessionsCollapsed ? "展开会话列表" : "收起会话列表"}
              onClick={() => {
                setSessionsCollapsed((current) => {
                  const next = !current;
                  try {
                    window.localStorage.setItem(
                      CHAT_SESSIONS_COLLAPSED_KEY,
                      next ? "1" : "0",
                    );
                  } catch {
                    /* ignore quota / private mode */
                  }
                  return next;
                });
              }}
            >
              {sessionsCollapsed ? "»" : "«"}
            </button>
          </div>
          <div className="chat-session-list">
            {conversations.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`chat-session-item${item.id === activeId ? " chat-session-item--active" : ""}`}
                onClick={() => void handleSelectConversation(item.id)}
                disabled={sessionControlsDisabled}
              >
                <span className="chat-session-item__title">{item.title}</span>
                <span className="chat-session-item__time">
                  {item.updatedAt.replace("T", " ").slice(0, 16)}
                </span>
              </button>
            ))}
            {!loadingList && conversations.length === 0 && (
              <p className="chat-session-empty">暂无会话</p>
            )}
          </div>
        </aside>

        {sessionPanelOpen && (
          <button
            type="button"
            className="chat-session-backdrop"
            aria-label="关闭会话列表"
            onClick={() => setSessionPanelOpen(false)}
          />
        )}

        <section className="chat-main" aria-live="polite">
          <div className="chat-messages">
            {!loadingDetail && messages.length === 0 && !showOptimistic && (
              <p className="chat-empty">这是不连接学生档案的通用对话。</p>
            )}

            {messages.map((message) => (
              <article
                key={message.id}
                className={`chat-message chat-message--${message.role}`}
              >
                <div className="chat-message__meta">
                  <span>{message.role === "user" ? "我" : "助手"}</span>
                  {mockFeedback &&
                    message.role === "assistant" &&
                    message.status === "completed" && (
                      <span className="chat-message__badge">模拟</span>
                    )}
                </div>

                {message.role === "assistant" &&
                  message.status === "generating" && (
                    <p className="chat-message__hint">正在回复</p>
                  )}
                {message.role === "assistant" &&
                  message.status === "stopped" && (
                    <p className="chat-message__hint">已停止</p>
                  )}
                {message.role === "assistant" &&
                  message.status === "failed" && (
                    <div className="chat-message__failed">
                      <p className="chat-message__hint">
                        回复失败，请重试。
                      </p>
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => handleRetry(message.id)}
                        disabled={mockBlocked || generating || loadingDetail}
                      >
                        重试
                      </button>
                    </div>
                  )}
                {(message.attachments ?? []).map((item) => (
                  <img
                    key={item.id}
                    className="chat-message__image"
                    src={item.url}
                    alt=""
                  />
                ))}
                {message.content != null &&
                  message.content !== "" &&
                  !(
                    message.content === IMAGE_PLACEHOLDER &&
                    (message.attachments ?? []).length > 0
                  ) && (
                    <pre className="chat-message__content">{message.content}</pre>
                  )}
                {message.role === "assistant" &&
                  message.status === "completed" &&
                  message.content && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => void handleCopy(message.content ?? "")}
                    >
                      复制
                    </button>
                  )}
              </article>
            ))}

            {showOptimistic && optimisticUser && (
              <article className="chat-message chat-message--user">
                <div className="chat-message__meta">
                  <span>我</span>
                </div>
                {(optimisticUser.attachments ?? []).map((item) => (
                  <img
                    key={item.id}
                    className="chat-message__image"
                    src={item.url}
                    alt=""
                  />
                ))}
                {optimisticUser.content != null &&
                  optimisticUser.content !== "" &&
                  !(
                    optimisticUser.content === IMAGE_PLACEHOLDER &&
                    (optimisticUser.attachments ?? []).length > 0
                  ) && (
                    <pre className="chat-message__content">
                      {optimisticUser.content}
                    </pre>
                  )}
              </article>
            )}

            {generating && (
              <article className="chat-message chat-message--assistant">
                <div className="chat-message__meta">
                  <span>助手</span>
                </div>
                <p className="chat-message__hint">正在回复</p>
              </article>
            )}

            <div ref={messagesEndRef} />
          </div>

          <div className="chat-composer">
            {pendingImages.length > 0 && (
              <div className="chat-composer__thumbs">
                {pendingImages.map((item) => (
                  <div key={item.id} className="chat-composer__thumb">
                    <img src={item.previewUrl} alt="" />
                    <button
                      type="button"
                      className="chat-composer__thumb-remove"
                      aria-label="去掉图片"
                      onClick={() => handleRemovePending(item.id)}
                      disabled={inputDisabled}
                    >
                      去掉
                    </button>
                  </div>
                ))}
              </div>
            )}
            <textarea
              aria-label="输入对话内容"
              value={draft}
              rows={3}
              disabled={inputDisabled}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                mockBlocked
                  ? "当前为模拟服务，正式对话已停用"
                  : "输入对话内容"
              }
            />
            <div className="chat-composer__actions">
              <select
                aria-label="选择对话模型"
                aria-busy={loadingModels}
                value={selectedModel}
                disabled={
                  inputDisabled || generating || loadingModels || models.length === 0
                }
                onChange={(event) => {
                  const value = event.target.value;
                  setSelectedModel(value);
                  if (value) writeStoredChatModel(value);
                }}
              >
                {loadingModels ? (
                  <option value="">正在获取模型...</option>
                ) : (
                  models.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.id}
                    </option>
                  ))
                )}
              </select>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={handlePickImages}
              />
              <button
                type="button"
                className="secondary-button"
                aria-label="添加图片"
                disabled={
                  inputDisabled || pendingImages.length >= 4 || generating
                }
                onClick={() => fileInputRef.current?.click()}
              >
                图片
              </button>
              {generating ? (
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => void handleStop()}
                >
                  停止
                </button>
              ) : (
                <button
                  type="button"
                  className="primary-button"
                  onClick={handleSend}
                  disabled={sendDisabled}
                >
                  {uploading ? "上传中" : "发送"}
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
