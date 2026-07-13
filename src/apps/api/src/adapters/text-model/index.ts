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
    return JSON.stringify({
      intent: "create_record",
      confidence: 0.8,
      normalizedText: input.userMessage,
      studentCandidates: [],
      recordDraft: null,
      reminderDrafts: [],
      needsClarification: true,
      clarifyingQuestion: "（模拟 AI）无法确定具体信息，请补充。",
    });
  }
}

export function createTextModelAdapter(): TextModelAdapter {
  return new MockTextModelAdapter();
}
