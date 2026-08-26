import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { Reminder } from "@bzr/shared";
import { api } from "../../lib/api";
import "./ReminderPanel.css";

function toIso(value: string): string { return new Date(value).toISOString(); }
function formatDate(value: string): string { return new Date(value).toLocaleString("zh-CN", { hour12: false }); }

export function ReminderPanel({ studentId, recordId }: { studentId: string; recordId?: string }) {
  const [status, setStatus] = useState<"pending" | "completed">("pending");
  const [items, setItems] = useState<Reminder[]>([]);
  const [dueAt, setDueAt] = useState("");
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => { setLoading(true); setError(""); try { setItems(await api.getReminders(status, studentId)); } catch (requestError) { setError(requestError instanceof Error ? requestError.message : "提醒加载失败。"); } finally { setLoading(false); } }, [status, studentId]);
  useEffect(() => { void load(); }, [load]);
  const create = async (event: FormEvent) => { event.preventDefault(); setSaving(true); setError(""); try { await api.createReminder({ studentId, recordId, dueAt: toIso(dueAt), content }); setContent(""); setDueAt(""); await load(); } catch (requestError) { setError(requestError instanceof Error ? requestError.message : "提醒创建失败。"); } finally { setSaving(false); } };
  const complete = async (item: Reminder) => { setError(""); try { await api.completeReminder(item.id); await load(); } catch (requestError) { setError(requestError instanceof Error ? requestError.message : "提醒完成失败。"); } };
  return <section className="reminder-panel" aria-labelledby="reminder-panel-title"><header><div><p className="page-eyebrow">站内提醒</p><h2 id="reminder-panel-title">提醒与跟进</h2></div><div className="reminder-tabs" role="tablist"><button type="button" className={status === "pending" ? "active" : ""} onClick={() => setStatus("pending")}>待办</button><button type="button" className={status === "completed" ? "active" : ""} onClick={() => setStatus("completed")}>已完成</button></div></header><p className="reminder-association">{recordId ? "将关联当前选中的一条记录。" : "未选中单条记录，仅关联当前学生。"}</p><form className="reminder-form" onSubmit={(event) => void create(event)}><label>计划时间<input required type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} /></label><label>提醒内容<textarea required maxLength={5000} value={content} onChange={(event) => setContent(event.target.value)} rows={2} /></label><button className="primary-button" disabled={saving} type="submit">{saving ? "保存中..." : "创建提醒"}</button></form>{error && <div className="form-error" role="alert">{error}</div>}{loading ? <p className="query-muted">正在加载提醒...</p> : items.length === 0 ? <p className="query-muted">暂无{status === "pending" ? "待办" : "已完成"}提醒。</p> : <ul className="reminder-list">{items.map((item) => <li key={item.id}><div><strong>{item.content}</strong><time>{formatDate(item.dueAt)}</time>{item.recordId && <small>关联记录：{item.recordId}</small>}{item.associationUnavailable && <small className="reminder-unavailable">关联资源不可用，提醒历史仍保留</small>}</div>{item.status === "pending" && <button className="secondary-button" type="button" onClick={() => void complete(item)}>完成</button>}{item.status === "completed" && <span className="reminder-completed">完成于 {item.completedAt ? formatDate(item.completedAt) : "—"}</span>}</li>)}</ul>}</section>;
}
