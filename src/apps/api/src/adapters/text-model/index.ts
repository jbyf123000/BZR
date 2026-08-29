export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export type ChatModelContent = string | ChatContentPart[];

export interface TextModelAdapter {
  complete(input: {
    systemPrompt: string;
    userMessage: string;
    temperature?: number;
    maxTokens?: number;
    task?: string;
    signal?: AbortSignal;
    images?: Array<{ contentType: string; dataBase64: string }>;
  }): Promise<string>;
  chat(input: {
    messages: Array<{ role: "system" | "user" | "assistant"; content: ChatModelContent }>;
    temperature?: number;
    maxTokens?: number;
    model?: string;
    signal?: AbortSignal;
  }): Promise<string>;
  listModels(): Promise<Array<{ id: string }>>;
}
export class MockTextModelAdapter implements TextModelAdapter {
  async complete(input: {
    systemPrompt: string;
    userMessage: string;
    temperature?: number;
    maxTokens?: number;
    task?: string;
    signal?: AbortSignal;
    images?: Array<{ contentType: string; dataBase64: string }>;
  }): Promise<string> {
    if (input.signal?.aborted) {
      throw input.signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
    }
    const message = input.userMessage;
    const isRepair = message.includes("请仅返回修复后的合法 JSON");
    const task = input.task ?? message.match(/PHASE5_TASK:([a-z_]+)/)?.[1];
    if (task && task !== "confirmation") {
      return this.buildPhase5(task, message);
    }

    if (message.includes("__FORCE_INVALID_JSON__")) {
      if (isRepair) {
        return "still-not-json";
      }
      return "not-json";
    }

    if (message.includes("__FORCE_INVALID_SCHEMA__")) {
      return JSON.stringify({
        intent: "create_record",
        confidence: 0.8,
        normalizedText: "x",
        recordDraft: {
          type: "未知类型",
          occurredAt: null,
          occurredAtText: null,
          title: "标题",
          summary: "摘要",
          details: null,
          teacherAction: null,
          followUp: null,
        },
        needsClarification: false,
        clarifyingQuestion: null,
      });
    }

    if (message.includes("__FORCE_REPAIRABLE_JSON__")) {
      if (isRepair) {
        return this.buildCreateRecord(message);
      }
      return '{"intent":"create_record","confidence":0.8';
    }

    if (
      message.includes("无法确定学生") ||
      message.includes("__FORCE_CLARIFY__")
    ) {
      return JSON.stringify({
        intent: "clarify",
        confidence: 0.4,
        normalizedText: extractTranscript(message),
        recordDraft: {
          type: "正向表现",
          occurredAt: null,
          occurredAtText: null,
          title: "需确认学生",
          summary: extractTranscript(message),
          details: null,
          teacherAction: null,
          followUp: null,
        },
        needsClarification: true,
        clarifyingQuestion: "请选择对应学生。",
      });
    }

    return this.buildCreateRecord(message);
  }

  async chat(input: {
    messages: Array<{ role: "system" | "user" | "assistant"; content: ChatModelContent }>;
    temperature?: number;
    maxTokens?: number;
    model?: string;
    signal?: AbortSignal;
  }): Promise<string> {
    if (input.signal?.aborted) {
      throw input.signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
    }
    let lastUser: string | undefined;
    for (let i = input.messages.length - 1; i >= 0; i -= 1) {
      const message = input.messages[i];
      if (message?.role === "user") {
        lastUser = chatContentText(message.content);
        break;
      }
    }
    if (lastUser === undefined) {
      return "模拟回复：已收到。";
    }
    return `模拟回复：已收到“${lastUser.slice(0, 40)}”。`;
  }

  async listModels(): Promise<Array<{ id: string }>> {
    return [{ id: "mock" }];
  }

  private buildCreateRecord(message: string): string {
    const transcript = extractTranscript(message);
    return JSON.stringify({
      intent: "create_record",
      confidence: 0.88,
      normalizedText: transcript,
      recordDraft: {
        type: "正向表现",
        occurredAt: null,
        occurredAtText: null,
        title: "课堂主动完成任务",
        summary: transcript,
        details: null,
        teacherAction: null,
        followUp: null,
      },
      needsClarification: false,
      clarifyingQuestion: null,
    });
  }
  private buildPhase5(task: string, message: string): string {
    const context = parsePhase5Context(message);
    if (message.includes("__FORCE_INVALID_JSON__")) return "not-json";
    if (message.includes("__FORCE_INVALID_SCHEMA__")) return JSON.stringify({ studentId: context.studentId });
    const sourceText = (record: Phase5MockRecord) => record.summary.trim() ? record.summary : record.title;
    const citation = (record: Phase5MockRecord) => ({
      recordId: record.id,
      occurredAt: record.occurredAt,
      type: record.type,
      sourceText: sourceText(record),
    });
    const cited = (record: Phase5MockRecord) => ({
      text: sourceText(record),
      citations: [citation(record)],
    });
    const citedRecords = (records: Phase5MockRecord[]) => [...new Map(
      records.map((record) => {
        const value = citation(record);
        return [JSON.stringify(value), value];
      }),
    ).values()];
    if (task === "student_situation") {
      return JSON.stringify({
        studentId: context.studentId,
        facts: context.records.map(cited),
        possibleClues: [],
        pendingConfirmations: [],
        reviewPrompt: "内容仅供老师复核，不替代事实记录或专业判断。",
      });
    }
    if (task === "talk_card") {
      return JSON.stringify({
        studentId: context.studentId,
        recentFacts: context.records.map(cited),
        actionsTaken: [],
        pendingConfirmations: [],
        suggestedQuestions: ["这段时间最希望老师先了解哪件事？"],
        citations: citedRecords(context.records),
        reviewPrompt: "内容仅供老师复核，不替代事实记录或专业判断。",
      });
    }
    if (task === "parent_message") {
      const record = context.records[0];
      return JSON.stringify({
        studentId: context.studentId,
        draft: `家长您好，今天老师记录到：“${sourceText(record)}”。想与您同步这一情况；如方便，请告知孩子近期感受。谢谢。`,
        citations: [citation(record)],
        reviewPrompt: "发送前请老师复核",
      });
    }
    throw new Error("unsupported mock task");
  }
}

interface Phase5MockRecord {
  id: string;
  occurredAt: string;
  type: string;
  title: string;
  summary: string;
  teacherAction: string | null;
}

function parsePhase5Context(message: string): { studentId: string; records: Phase5MockRecord[] } {
  const start = message.indexOf("PHASE5_CONTEXT_JSON\n");
  const end = message.indexOf("\nPHASE5_CONTEXT_END", start);
  if (start < 0 || end < 0) throw new Error("missing Phase 5 context");
  return JSON.parse(message.slice(start + "PHASE5_CONTEXT_JSON\n".length, end)) as {
    studentId: string;
    records: Phase5MockRecord[];
  };
}

function chatContentText(content: ChatModelContent): string {
  if (typeof content === "string") return content;
  return content
    .filter((part): part is { type: "text"; text: string } => part.type === "text")
    .map((part) => part.text)
    .join("");
}

function extractTranscript(message: string): string {
  const fixed = "测试学生甲今天课堂上主动完成了任务";
  if (message.includes(fixed)) {
    return fixed;
  }

  const marker = "转写文本：";
  let searchFrom = 0;
  while (true) {
    const index = message.indexOf(marker, searchFrom);
    if (index < 0) break;
    const after = message.slice(index + marker.length);
    const end = after.search(/\n/);
    const line = (end >= 0 ? after.slice(0, end) : after).trim();
    if (line && !line.startsWith("__FORCE_")) {
      return line;
    }
    searchFrom = index + marker.length;
  }

  return message
    .replace(/__FORCE_[A-Z_]+__/g, "")
    .replace(/转写文本：/g, "")
    .trim();
}
export const DEFAULT_DOUBAO_CHAT_URL = "https://ark.cn-beijing.volces.com/api/v3/chat/completions";

export function resolveChatCompletionsUrl(endpoint: string): string {
  const trimmed = endpoint.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  return `${trimmed}/chat/completions`;
}

export const DEFAULT_DOUBAO_MODELS_URL = "https://ark.cn-beijing.volces.com/api/v3/models";

export function resolveModelsUrl(endpoint: string): string {
  const trimmed = endpoint.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_DOUBAO_MODELS_URL;
  if (trimmed.endsWith("/chat/completions")) {
    return `${trimmed.slice(0, -"/chat/completions".length)}/models`;
  }
  if (trimmed.endsWith("/models")) return trimmed;
  return `${trimmed}/models`;
}

export function stripModelFence(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
  return trimmed;
}

export function hasTextModelCredentials(): boolean {
  const apiKey = (process.env.TEXT_MODEL_API_KEY ?? "").trim();
  const model = (process.env.TEXT_MODEL_NAME ?? "").trim();
  return apiKey.length > 0 && model.length > 0;
}

export function textModelMode(): "mock" | "doubao" {
  if (process.env.npm_lifecycle_event === "test") return "mock";
  return hasTextModelCredentials() ? "doubao" : "mock";
}

export class DoubaoTextModelAdapter implements TextModelAdapter {
  constructor(
    private readonly deps: {
      apiKey: string;
      endpoint: string;
      model: string;
      fetchImpl?: typeof fetch;
    },
  ) {}

  async complete(input: {
    systemPrompt: string;
    userMessage: string;
    temperature?: number;
    maxTokens?: number;
    task?: string;
    signal?: AbortSignal;
    images?: Array<{ contentType: string; dataBase64: string }>;
  }): Promise<string> {
    const fetchImpl = this.deps.fetchImpl ?? fetch;
    const userContent: ChatModelContent =
      input.images && input.images.length > 0
        ? [
            { type: "text", text: input.userMessage },
            ...input.images.map((image) => ({
              type: "image_url" as const,
              image_url: {
                url: `data:${image.contentType};base64,${image.dataBase64}`,
              },
            })),
          ]
        : input.userMessage;
    const response = await fetchImpl(resolveChatCompletionsUrl(this.deps.endpoint), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.deps.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: this.deps.model,
        messages: [
          { role: "system", content: input.systemPrompt },
          { role: "user", content: userContent },
        ],
        temperature: input.temperature ?? 0.2,
        response_format: { type: "json_object" },
      }),
      signal: input.signal,
    });
    if (!response.ok) {
      throw new Error("文本模型请求失败。");
    }
    const payload: unknown = await response.json();
    if (typeof payload !== "object" || payload === null || !("choices" in payload) || !Array.isArray(payload.choices)) {
      throw new Error("文本模型返回格式无效。");
    }
    const first = payload.choices[0];
    if (typeof first !== "object" || first === null || !("message" in first) || typeof first.message !== "object" || first.message === null || !("content" in first.message) || typeof first.message.content !== "string") {
      throw new Error("文本模型返回为空。");
    }
    const content = stripModelFence(first.message.content);
    if (!content) throw new Error("文本模型返回为空。");
    return content;
  }

  async chat(input: {
    messages: Array<{ role: "system" | "user" | "assistant"; content: ChatModelContent }>;
    temperature?: number;
    maxTokens?: number;
    model?: string;
    signal?: AbortSignal;
  }): Promise<string> {
    const fetchImpl = this.deps.fetchImpl ?? fetch;
    const body: {
      model: string;
      messages: Array<{ role: "system" | "user" | "assistant"; content: ChatModelContent }>;
      temperature: number;
      max_tokens?: number;
    } = {
      model: input.model ?? this.deps.model,
      messages: input.messages,
      temperature: input.temperature ?? 0.4,
    };
    if (input.maxTokens !== undefined) {
      body.max_tokens = input.maxTokens;
    }
    const response = await fetchImpl(resolveChatCompletionsUrl(this.deps.endpoint), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.deps.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: input.signal,
    });
    if (!response.ok) {
      throw new Error("文本模型请求失败。");
    }
    const payload: unknown = await response.json();
    if (typeof payload !== "object" || payload === null || !("choices" in payload) || !Array.isArray(payload.choices)) {
      throw new Error("文本模型返回格式无效。");
    }
    const first = payload.choices[0];
    if (typeof first !== "object" || first === null || !("message" in first) || typeof first.message !== "object" || first.message === null || !("content" in first.message) || typeof first.message.content !== "string") {
      throw new Error("文本模型返回为空。");
    }
    const content = first.message.content.trim();
    if (!content) throw new Error("文本模型返回为空。");
    return content;
  }

  async listModels(): Promise<Array<{ id: string }>> {
    const fetchImpl = this.deps.fetchImpl ?? fetch;
    let response: Response;
    try {
      response = await fetchImpl(resolveModelsUrl(this.deps.endpoint), {
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.deps.apiKey}`,
          Accept: "application/json",
        },
      });
    } catch {
      throw new Error("文本模型请求失败。");
    }
    if (!response.ok) {
      throw new Error("文本模型请求失败。");
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new Error("文本模型请求失败。");
    }
    if (typeof payload !== "object" || payload === null || !("data" in payload) || !Array.isArray(payload.data)) {
      throw new Error("文本模型请求失败。");
    }
    const models: Array<{ id: string }> = [];
    const seen = new Set<string>();
    for (const item of payload.data) {
      if (typeof item !== "object" || item === null || !("id" in item) || typeof item.id !== "string") {
        continue;
      }
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      models.push({ id: item.id });
    }
    const defaultModel = this.deps.model.trim();
    if (defaultModel && !seen.has(defaultModel)) {
      models.unshift({ id: defaultModel });
    }
    return models;
  }
}

export function createTextModelAdapter(): TextModelAdapter {
  if (textModelMode() === "mock") return new MockTextModelAdapter();
  const apiKey = (process.env.TEXT_MODEL_API_KEY ?? "").trim();
  const model = (process.env.TEXT_MODEL_NAME ?? "").trim();
  const endpoint = (process.env.TEXT_MODEL_ENDPOINT ?? "").trim() || DEFAULT_DOUBAO_CHAT_URL;
  return new DoubaoTextModelAdapter({ apiKey, endpoint, model });
}
