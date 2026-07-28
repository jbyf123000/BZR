export interface TextModelAdapter {
  complete(input: {
    systemPrompt: string;
    userMessage: string;
    temperature?: number;
    maxTokens?: number;
  }): Promise<string>;
}

export class MockTextModelAdapter implements TextModelAdapter {
  async complete(input: {
    systemPrompt: string;
    userMessage: string;
    temperature?: number;
    maxTokens?: number;
  }): Promise<string> {
    const message = input.userMessage;
    const isRepair = message.includes("请仅返回修复后的合法 JSON");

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
export function createTextModelAdapter(): TextModelAdapter {
  return new MockTextModelAdapter();
}
