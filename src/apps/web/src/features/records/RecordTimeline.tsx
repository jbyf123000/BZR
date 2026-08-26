import { useCallback, useEffect, useState } from "react";
import type { Student, StudentRecord, RecordType, RecordTimeRange } from "@bzr/shared";
import { RECORD_TYPES } from "@bzr/shared";
import { api } from "../../lib/api";
import { RecordForm, type RecordDraft } from "./RecordForm";
import "./RecordTimeline.css";

const ALL_TYPES = "全部";
type Preset = 0 | 7 | 30 | 90;

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("zh-CN", { hour12: false });
}

function localDateToUtc(value: string, end = false): string {
  const date = new Date(`${value}T00:00:00`);
  if (end) date.setDate(date.getDate() + 1);
  return date.toISOString();
}

export function RecordTimeline({
  studentId,
  students,
  onRecordsChange,
  onSelectionChange,
  onRangeChange,
}: {
  studentId: string;
  students: Student[];
  onRecordsChange?: (records: StudentRecord[]) => void;
  onSelectionChange?: (recordIds: string[]) => void;
  onRangeChange?: (range: RecordTimeRange) => void;
}) {
  const [records, setRecords] = useState<StudentRecord[]>([]);
  const [preset, setPreset] = useState<Preset>(30);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>(ALL_TYPES);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [rangeError, setRangeError] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [formRecord, setFormRecord] = useState<StudentRecord | null | undefined>(undefined);
  const [actionError, setActionError] = useState("");

  const buildFilter = useCallback(() => {
    if (preset === 0) {
      if (!fromDate || !toDate) throw new Error("请选择完整的自定义日期范围。");
      const from = localDateToUtc(fromDate);
      const to = localDateToUtc(toDate, true);
      const span = Date.parse(to) - Date.parse(from);
      if (Date.parse(from) >= Date.parse(to)) throw new Error("开始日期必须早于结束日期。");
      if (span > 365 * 24 * 60 * 60 * 1000) throw new Error("自定义范围不能超过 365 天。");
      return { from, to };
    }
    return { preset };
  }, [fromDate, preset, toDate]);

  const reload = useCallback(async () => {
    if (preset === 0 && (!fromDate || !toDate)) {
      setRangeError("");
      return;
    }
    setLoading(true);
    setError("");
    setRangeError("");
    try {
      const filter = buildFilter();
      onRangeChange?.(filter);
      const result = await api.getRecordTimeline({
        studentId,
        ...filter,
        type: typeFilter === ALL_TYPES ? undefined : typeFilter as RecordType,
        limit: 20,
      });
      setRecords(result.items);
      setCursor(result.nextCursor);
      setSelectedIds([]);
      onRecordsChange?.(result.items);
      onSelectionChange?.([]);
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : "加载记录失败。";
      if (message.includes("自定义") || message.includes("日期")) setRangeError(message);
      else setError(message);
    } finally {
      setLoading(false);
    }
  }, [buildFilter, fromDate, onRangeChange, onRecordsChange, onSelectionChange, preset, studentId, toDate, typeFilter]);

  useEffect(() => { void reload(); }, [reload]);

  const applyFilters = async () => {
    if (preset === 0 && (!fromDate || !toDate)) {
      setRangeError("请选择完整的自定义日期范围。");
      return;
    }
    await reload();
  };

  const loadMore = async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const filter = buildFilter();
      const result = await api.getRecordTimeline({
        studentId,
        ...filter,
        type: typeFilter === ALL_TYPES ? undefined : typeFilter as RecordType,
        limit: 20,
        cursor,
      });
      setRecords((current) => {
        const next = [...current, ...result.items];
        onRecordsChange?.(next);
        return next;
      });
      setCursor(result.nextCursor);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "加载更多失败。");
    } finally {
      setLoadingMore(false);
    }
  };

  const toggleSelection = (id: string) => {
    setSelectedIds((current) => {
      const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
      onSelectionChange?.(next);
      return next;
    });
  };

  const handleSave = async (draft: RecordDraft) => {
    setActionError("");
    try {
      if (formRecord) {
        const updated = await api.updateRecord(formRecord.id, {
          title: draft.title,
          summary: draft.summary,
          details: draft.details,
          involvedPeople: draft.involvedPeople,
          teacherAction: draft.teacherAction,
          followUp: draft.followUp,
        });
        setRecords((current) => current.map((item) => item.id === updated.id ? updated : item));
      } else {
        await api.createRecord({ ...draft, source: "manual" });
        await reload();
      }
      setFormRecord(undefined);
    } catch (requestError) {
      setActionError(requestError instanceof Error ? requestError.message : "保存失败。");
    }
  };

  const handleDelete = async (record: StudentRecord) => {
    if (!window.confirm(`确认删除记录“${record.title}”吗？此操作无法撤销。`)) return;
    setActionError("");
    try {
      await api.deleteRecord(record.id);
      setRecords((current) => {
        const next = current.filter((item) => item.id !== record.id);
        onRecordsChange?.(next);
        return next;
      });
      setSelectedIds((current) => current.filter((id) => id !== record.id));
    } catch (requestError) {
      setActionError(requestError instanceof Error ? requestError.message : "删除失败。");
    }
  };

  return (
    <section className="record-timeline" aria-labelledby="timeline-title">
      <header className="record-timeline__header">
        <div><h2 id="timeline-title">记录时间线</h2><p className="record-timeline__hint">只读查询按发生时间倒序，已确认状态会明确标注。</p></div>
        <button className="primary-button" type="button" onClick={() => setFormRecord(null)}>新增记录</button>
      </header>
      <div className="record-timeline__controls" role="group" aria-label="时间线筛选">
        <label>时间范围<select value={preset === 0 ? "custom" : String(preset)} onChange={(event) => setPreset(event.target.value === "custom" ? 0 : Number(event.target.value) as Preset)}><option value="7">近 7 天</option><option value="30">近 30 天</option><option value="90">近 90 天</option><option value="custom">自定义</option></select></label>
        {preset === 0 && <><label>开始日期<input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label><label>结束日期<input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} /></label></>}
        <label>记录类型<select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}><option value={ALL_TYPES}>全部类型</option>{RECORD_TYPES.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        <button className="secondary-button" type="button" onClick={() => void applyFilters()}>应用筛选</button>
      </div>
      {rangeError && <div className="form-error" role="alert">{rangeError}</div>}
      {actionError && <div className="page-alert" role="alert">{actionError}</div>}
      {error ? <div className="empty-state"><strong>记录加载失败</strong><p>{error}</p><button className="secondary-button" type="button" onClick={() => void reload()}>重新加载</button></div> : loading ? <div className="empty-state">正在加载记录...</div> : records.length === 0 ? <div className="empty-state"><strong>当前范围暂无记录</strong><p>当前记录不足，可切换时间范围或新增一条已确认记录。</p></div> : <>
        <ul className="timeline-list">{records.map((record) => <li key={record.id} className="timeline-item" id={`record-${record.id}`}>
          <div className="timeline-item__meta"><label><input type="checkbox" checked={selectedIds.includes(record.id)} disabled={!record.confirmedByTeacher} onChange={() => toggleSelection(record.id)} aria-label={`选择记录 ${record.title}`} /> 选择</label><span className="timeline-item__type">{record.type}</span><time dateTime={record.occurredAt}>{formatDateTime(record.occurredAt)}</time><span className={`timeline-item__confirmed${record.confirmedByTeacher ? "" : " timeline-item__confirmed--no"}`}>{record.confirmedByTeacher ? "已确认" : "待确认"}</span></div>
          <h3 className="timeline-item__title">{record.title}</h3><p className="timeline-item__summary">{record.summary}</p>
          <button className="text-button" type="button" onClick={() => setExpanded(expanded === record.id ? null : record.id)}>{expanded === record.id ? "收起来源详情" : "查看来源详情"}</button>
          {expanded === record.id && <div className="timeline-item__source"><p><strong>老师确认内容：</strong>{record.summary || "无"}</p><p><strong>详情：</strong>{record.details || "无"}</p><p><strong>教师行动：</strong>{record.teacherAction || "无"}</p><p><strong>跟进：</strong>{record.followUp || "无"}</p><p><strong>raw transcript：</strong>{record.rawTranscript || "无"}</p><p><strong>normalized text：</strong>{record.normalizedText || "无"}</p><p><strong>recordId：</strong>{record.id}</p></div>}
          <div className="row-actions"><button type="button" onClick={() => setFormRecord(record)}>编辑</button><button className="row-actions__danger" type="button" onClick={() => void handleDelete(record)}>删除</button></div>
        </li>)}</ul>
        {cursor && <button className="secondary-button timeline-load-more" type="button" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "正在加载..." : "加载更多"}</button>}
      </>}
      {formRecord !== undefined && <RecordForm key={formRecord?.id ?? "new"} students={students} record={formRecord} defaultStudentId={studentId} onClose={() => setFormRecord(undefined)} onSave={handleSave} />}
    </section>
  );
}
