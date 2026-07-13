import { useCallback, useEffect, useState } from "react";
import type { Student, StudentRecord, RecordType } from "@bzr/shared";
import { RECORD_TYPES } from "@bzr/shared";
import { api } from "../../lib/api";
import { RecordForm, type RecordDraft } from "./RecordForm";
import "./RecordTimeline.css";

const ALL_TYPES = "全部";

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function RecordTimeline({
  studentId,
  students,
}: {
  studentId: string;
  students: Student[];
}) {
  const [records, setRecords] = useState<StudentRecord[]>([]);
  const [typeFilter, setTypeFilter] = useState<string>(ALL_TYPES);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [formRecord, setFormRecord] = useState<StudentRecord | null | undefined>(
    undefined,
  );
  const [actionError, setActionError] = useState("");

  const reload = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api.getRecords({
        studentId,
        type: typeFilter === ALL_TYPES ? undefined : typeFilter,
      });
      setRecords(result);
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : "加载记录失败。",
      );
    } finally {
      setLoading(false);
    }
  }, [studentId, typeFilter]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const handleSave = async (draft: RecordDraft) => {
    setActionError("");
    if (formRecord) {
      const updated = await api.updateRecord(formRecord.id, {
        title: draft.title,
        summary: draft.summary,
        details: draft.details,
        involvedPeople: draft.involvedPeople,
        teacherAction: draft.teacherAction,
        followUp: draft.followUp,
      });
      setRecords((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
    } else {
      await api.createRecord({
        studentIds: draft.studentIds,
        type: draft.type,
        occurredAt: draft.occurredAt,
        title: draft.title,
        summary: draft.summary,
        details: draft.details,
        involvedPeople: draft.involvedPeople,
        teacherAction: draft.teacherAction,
        followUp: draft.followUp,
        source: "manual",
      });
      // 新增可能关联当前学生，重新加载保证时间线和筛选正确
      await reload();
    }
    setFormRecord(undefined);
  };

  const handleDelete = async (record: StudentRecord) => {
    if (!window.confirm(`确认删除记录“${record.title}”吗？此操作无法撤销。`))
      return;
    setActionError("");
    try {
      await api.deleteRecord(record.id);
      setRecords((current) =>
        current.filter((item) => item.id !== record.id),
      );
    } catch (requestError) {
      setActionError(
        requestError instanceof Error ? requestError.message : "删除失败。",
      );
    }
  };

  return (
    <section className="record-timeline" aria-labelledby="timeline-title">
      <header className="record-timeline__header">
        <h2 id="timeline-title">记录时间线</h2>
        <div className="record-timeline__controls">
          <label className="record-timeline__filter">
            <span className="sr-only">按类型筛选</span>
            <select
              value={typeFilter}
              onChange={(event) => setTypeFilter(event.target.value)}
            >
              <option value={ALL_TYPES}>全部类型</option>
              {RECORD_TYPES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <button
            className="primary-button"
            type="button"
            onClick={() => setFormRecord(null)}
          >
            新增记录
          </button>
        </div>
      </header>

      {actionError && (
        <div className="page-alert" role="alert">
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError("")}
            aria-label="关闭提示"
          >
            ×
          </button>
        </div>
      )}

      {error ? (
        <div className="empty-state">
          <strong>记录加载失败</strong>
          <p>{error}</p>
          <button
            className="secondary-button"
            type="button"
            onClick={() => void reload()}
          >
            重新加载
          </button>
        </div>
      ) : loading ? (
        <div className="empty-state">正在加载记录...</div>
      ) : records.length === 0 ? (
        <div className="empty-state">
          <strong>
            {typeFilter !== ALL_TYPES ? "该类型暂无记录" : "还没有记录"}
          </strong>
          <p>
            {typeFilter !== ALL_TYPES
              ? "尝试切换其他类型或新增一条记录。"
              : "新增第一条记录，开始建立学生档案。"}
          </p>
        </div>
      ) : (
        <ul className="timeline-list">
          {records.map((record) => (
            <li key={record.id} className="timeline-item">
              <div className="timeline-item__meta">
                <span className="timeline-item__type">{record.type}</span>
                <time dateTime={record.occurredAt}>
                  {formatDateTime(record.occurredAt)}
                </time>
              </div>
              <h3 className="timeline-item__title">{record.title}</h3>
              <p className="timeline-item__summary">{record.summary}</p>
              {record.details && (
                <p className="timeline-item__detail">{record.details}</p>
              )}
              {record.teacherAction && (
                <p className="timeline-item__extra">
                  <span>教师行动</span>
                  {record.teacherAction}
                </p>
              )}
              {record.followUp && (
                <p className="timeline-item__extra">
                  <span>跟进</span>
                  {record.followUp}
                </p>
              )}
              <div className="row-actions">
                <button
                  type="button"
                  onClick={() => setFormRecord(record)}
                >
                  编辑
                </button>
                <button
                  className="row-actions__danger"
                  type="button"
                  onClick={() => void handleDelete(record)}
                >
                  删除
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {formRecord !== undefined && (
        <RecordForm
          key={formRecord?.id ?? "new"}
          students={students}
          record={formRecord}
          defaultStudentId={studentId}
          onClose={() => setFormRecord(undefined)}
          onSave={handleSave}
        />
      )}
    </section>
  );
}
