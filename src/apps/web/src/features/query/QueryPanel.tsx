import { useEffect, useState } from "react";
import type { AiContextMeta, CitedText, ParentMessageResult, RecordTimeRange, RecordCitation, StudentRecord, StudentSituationResult, TalkCardResult } from "@bzr/shared";
import { api, ApiClientError } from "../../lib/api";
import "./QueryPanel.css";

function detailsCategory(details: unknown): string | undefined {
  if (typeof details !== "object" || details === null || !("category" in details)) return undefined;
  return typeof details.category === "string" ? details.category : undefined;
}

export function generationErrorMessage(error: unknown): string {
  if (!(error instanceof ApiClientError)) {
    return error instanceof Error ? error.message : "请求失败，请稍后重试。";
  }
  const category = detailsCategory(error.details);
  if (error.code === "CONTEXT_VALIDATION_FAILED") return "所选记录不可用。";
  if (error.code === "AI_GENERATION_TIMEOUT" || category === "generation_timeout") return "生成超时，请稍后重试。";
  if (error.code === "AI_GENERATION_FAILED") return "服务请求失败，请稍后重试。";
  if (error.code === "AI_INVALID_CITATION" || category === "invalid_citation" || category === "invalid_source_text") {
    return "引用无效，请检查所选记录后重试。";
  }
  if (error.code === "AI_OUTPUT_INVALID" && category === "missing_field") return "生成结果缺少字段，可以安全重试。";
  if (
    error.code === "AI_INVALID_JSON"
    || error.code === "AI_OUTPUT_INVALID"
    || category === "invalid_json"
    || category === "invalid_type"
    || category === "invalid_value"
    || category === "unknown_field"
  ) {
    return "生成结果格式错误，可以安全重试。";
  }
  return error.message || "请求失败，请稍后重试。";
}

function ContextNotice({ context }: { context: AiContextMeta }) {
  const parts: string[] = [];
  if (context.recordsTruncated) {
    parts.push(`仅使用前 ${context.usedRecordCount}/${context.matchedRecordCount} 条记录`);
  }
  if (context.textFieldsTruncated) {
    parts.push("部分记录字段已截断，结论可能不完整");
  }
  if (parts.length === 0) return null;
  return <p className="query-truncate" role="status">{parts.join("；")}。</p>;
}

function CitationList({ citations, onOpen }: { citations: RecordCitation[]; onOpen: (id: string) => void }) {
  return <span className="query-citations">来源：{citations.map((citation) => (
    <button key={citation.recordId} type="button" onClick={() => onOpen(citation.recordId)}>
      {citation.type} · {new Date(citation.occurredAt).toLocaleDateString("zh-CN")} · {citation.recordId}
      {citation.sourceText ? <span className="query-source-text"> · {citation.sourceText}</span> : null}
    </button>
  ))}</span>;
}

function CitedSection({ title, items, onOpen }: { title: string; items: CitedText[]; onOpen: (id: string) => void }) {
  return <section className="query-result__section"><h4>{title}</h4>{items.length === 0 ? <p className="query-muted">暂无内容。</p> : <ul>{items.map((item, index) => <li key={`${title}-${index}`}><span>{item.text}</span><CitationList citations={item.citations} onOpen={onOpen} /></li>)}</ul>}</section>;
}

export function SituationResultView({
  result,
  onOpen,
}: {
  result: StudentSituationResult;
  onOpen: (id: string) => void;
}) {
  return (
    <div className="query-result">
      <h3>近况查询结果</h3>
      <ContextNotice context={result.context} />
      {result.insufficientData ? (
        <p className="query-empty">当前记录不足，未生成趋势或推测。</p>
      ) : (
        <>
          <CitedSection title="近期事实" items={result.facts} onOpen={onOpen} />
          <CitedSection title="可能相关线索（不是事实）" items={result.possibleClues} onOpen={onOpen} />
          <CitedSection title="待确认事项" items={result.pendingConfirmations} onOpen={onOpen} />
        </>
      )}
      <p className="query-review">{result.reviewPrompt}</p>
    </div>
  );
}

export function QueryPanel({ studentId, records, selectedRecordIds, timeRange, feedbackMode, textModelMock }: {
  studentId: string;
  records: StudentRecord[];
  selectedRecordIds: string[];
  timeRange: RecordTimeRange;
  feedbackMode: boolean;
  textModelMock: boolean;
}) {
  const [queryResult, setQueryResult] = useState<StudentSituationResult | null>(null);
  const [talkCard, setTalkCard] = useState<TalkCardResult | null>(null);
  const [parentMessage, setParentMessage] = useState<ParentMessageResult | null>(null);
  const [loading, setLoading] = useState("");
  const [error, setError] = useState("");
  const [copyState, setCopyState] = useState("");
  const [citationRecord, setCitationRecord] = useState<StudentRecord | null>(null);
  const [citationNotice, setCitationNotice] = useState("");
  const [citationLoading, setCitationLoading] = useState(false);

  useEffect(() => {
    setQueryResult(null);
    setTalkCard(null);
    setParentMessage(null);
    setCitationRecord(null);
    setCitationNotice("");
    setCopyState("");
    setError("");
  }, [studentId, timeRange.preset, timeRange.from, timeRange.to]);

  const openCitation = async (recordId: string) => {
    const element = document.getElementById(`record-${recordId}`);
    if (element) { element.scrollIntoView({ behavior: "smooth", block: "center" }); setCitationNotice(""); return; }
    setCitationLoading(true); setCitationRecord(null); setCitationNotice("");
    try {
      const record = await api.getRecordById(recordId, studentId);
      setCitationRecord(record);
      setCitationNotice("已加载引用记录详情。");
    } catch {
      setCitationNotice("引用记录已删除、越权或不属于当前学生，当前不可用。");
    } finally { setCitationLoading(false); }
  };
  const mockBlocked = textModelMock && !feedbackMode;
  const run = async (kind: string, action: () => Promise<void>) => {
    if (mockBlocked) {
      setError("当前为模拟整理，仅试用反馈模式可用。");
      return;
    }
    setLoading(kind);
    setError("");
    try { await action(); } catch (requestError) { setError(generationErrorMessage(requestError)); } finally { setLoading(""); }
  };
  const copyDraft = async () => { if (!parentMessage) return; try { await navigator.clipboard.writeText(parentMessage.draft); setCopyState("已复制"); } catch { setCopyState("复制失败，请手动复制"); } };
  const selectedRecords = records.filter((record) => selectedRecordIds.includes(record.id));
  return <section className="query-panel" aria-labelledby="query-panel-title">
    <header><div><p className="page-eyebrow">受控查询与生成</p><h2 id="query-panel-title">近况与谈话准备</h2></div><p className="query-panel__notice">仅使用当前时间线范围内已确认记录；结果不会写回事实记录，也不会自动发送。</p></header>
    {textModelMock && <p className="query-panel__notice" role="status">{feedbackMode ? "试用反馈模式：当前整理为模拟结果，仅供反馈。" : "当前整理为模拟服务，正式查询和生成已停用。"}</p>}
    <div className="query-panel__actions">
      <button className="primary-button" type="button" disabled={Boolean(loading) || mockBlocked} onClick={() => void run("query", async () => setQueryResult(await api.queryStudent({ studentId, timeRange })))}>{loading === "query" ? "查询中..." : "查询近况"}</button>
      <button className="secondary-button" type="button" disabled={Boolean(loading) || mockBlocked || selectedRecordIds.length === 0} onClick={() => void run("talk", async () => setTalkCard(await api.generateTalkCard({ studentId, timeRange, recordIds: selectedRecordIds })))}>{loading === "talk" ? "生成中..." : `生成谈话前卡片（${selectedRecordIds.length}）`}</button>
    </div>
    {error && <div className="form-error" role="alert">{error}</div>}
    {citationLoading && <div className="query-muted" role="status">正在加载引用记录...</div>}
    {citationNotice && <div className="form-error" role="alert">{citationNotice}</div>}
    {citationRecord && <div className="query-citation-detail"><strong>{citationRecord.title}</strong><p>{citationRecord.summary}</p><p><strong>raw transcript：</strong>{citationRecord.rawTranscript || "无"}</p><p><strong>normalized text：</strong>{citationRecord.normalizedText || "无"}</p><small>recordId：{citationRecord.id} · {citationRecord.type} · {citationRecord.confirmedByTeacher ? "已确认" : "待确认"}</small></div>}
    {queryResult && <SituationResultView result={queryResult} onOpen={openCitation} />}
    {talkCard && <div className="query-result"><h3>谈话前卡片</h3><ContextNotice context={talkCard.context} /><CitedSection title="近期事实" items={talkCard.recentFacts} onOpen={openCitation} /><CitedSection title="已采取行动" items={talkCard.actionsTaken} onOpen={openCitation} /><CitedSection title="待确认事项" items={talkCard.pendingConfirmations} onOpen={openCitation} /><section className="query-result__section"><h4>建议提问（不是事实）</h4><ul>{talkCard.suggestedQuestions.map((question) => <li key={question}>{question}</li>)}</ul></section><p className="query-review">{talkCard.reviewPrompt}</p></div>}
    <div className="query-result query-result--draft">
      <header><h3>家校沟通草稿</h3><span>不含发送动作</span></header>
      <p className="query-muted">请先在时间线选择一条已确认记录。</p>
      {selectedRecords.map((record) => <button key={record.id} className="secondary-button query-draft-button" type="button" disabled={Boolean(loading) || mockBlocked} onClick={() => void run(`parent-${record.id}`, async () => setParentMessage(await api.generateParentMessage({ studentId, timeRange, recordId: record.id })))}>从“{record.title}”生成草稿</button>)}
      {parentMessage && <>
        <ContextNotice context={parentMessage.context} />
        <textarea aria-label="家校沟通草稿，可编辑" value={parentMessage.draft} onChange={(event) => setParentMessage({ ...parentMessage, draft: event.target.value })} rows={5} />
        <CitationList citations={parentMessage.citations} onOpen={openCitation} />
        <p className="query-review">{parentMessage.reviewPrompt}</p>
        <button className="secondary-button" type="button" onClick={() => void copyDraft()}>复制草稿</button>
        {copyState && <span className="query-copy-status">{copyState}</span>}
      </>}
    </div>
  </section>;
}
