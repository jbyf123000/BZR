import { useState, type FormEvent } from "react";
import type { Student, StudentRecord, RecordType } from "@bzr/shared";
import { RECORD_TYPES } from "@bzr/shared";
import "./RecordForm.css";

export interface RecordDraft {
  studentIds: string[];
  type: RecordType;
  occurredAt: string;
  title: string;
  summary: string;
  details: string;
  involvedPeople: string[];
  teacherAction: string;
  followUp: string;
}

// ISO 时间字符串 -> datetime-local 输入值（本地时间）
function toDatetimeLocal(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// datetime-local 输入值 -> ISO 字符串
function fromDatetimeLocal(value: string): string {
  return new Date(value).toISOString();
}

export function RecordForm({
  students,
  record,
  defaultStudentId,
  onClose,
  onSave,
}: {
  students: Student[];
  record: StudentRecord | null;
  defaultStudentId: string | null;
  onClose: () => void;
  onSave: (draft: RecordDraft) => Promise<void>;
}) {
  const isEdit = record !== null;

  const [studentIds, setStudentIds] = useState<string[]>(() => {
    if (isEdit) return []; // 编辑模式不修改关联学生
    return defaultStudentId ? [defaultStudentId] : [];
  });
  const [type, setType] = useState<RecordType>(record?.type ?? "情绪观察");
  const [occurredAt, setOccurredAt] = useState(
    record ? toDatetimeLocal(record.occurredAt) : toDatetimeLocal(new Date().toISOString()),
  );
  const [title, setTitle] = useState(record?.title ?? "");
  const [summary, setSummary] = useState(record?.summary ?? "");
  const [details, setDetails] = useState(record?.details ?? "");
  const [involvedPeople, setInvolvedPeople] = useState(
    record?.involvedPeople.join("、") ?? "",
  );
  const [teacherAction, setTeacherAction] = useState(record?.teacherAction ?? "");
  const [followUp, setFollowUp] = useState(record?.followUp ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const toggleStudent = (id: string) => {
    setStudentIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedTitle = title.trim();
    const trimmedSummary = summary.trim();
    if (!trimmedTitle || !trimmedSummary || saving) return;
    if (!isEdit && studentIds.length === 0) {
      setError("请至少选择一名学生。");
      return;
    }
    if (!occurredAt) {
      setError("请选择发生时间。");
      return;
    }

    setSaving(true);
    setError("");
    try {
      await onSave({
        studentIds,
        type,
        occurredAt: fromDatetimeLocal(occurredAt),
        title: trimmedTitle,
        summary: trimmedSummary,
        details: details.trim(),
        involvedPeople: involvedPeople
          .split(/[、,，]/)
          .map((v) => v.trim())
          .filter(Boolean),
        teacherAction: teacherAction.trim(),
        followUp: followUp.trim(),
      });
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : "保存失败。",
      );
      setSaving(false);
    }
  };

  const canSubmit =
    !saving &&
    title.trim() !== "" &&
    summary.trim() !== "" &&
    occurredAt !== "" &&
    (isEdit || studentIds.length > 0);

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="record-form-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="record-form-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="record-form-modal__header">
          <div>
            <p>手动记录</p>
            <h2 id="record-form-title">{isEdit ? "编辑记录" : "新增记录"}</h2>
          </div>
          <button
            className="icon-button"
            type="button"
            onClick={onClose}
            aria-label="关闭"
          >
            ×
          </button>
        </header>

        <form
          className="record-form"
          onSubmit={(event) => void handleSubmit(event)}
        >
          <div className="form-grid">
            {!isEdit && (
              <fieldset className="record-form__students field--wide">
                <legend>
                  关联学生 <span className="field__required">*</span>
                </legend>
                {students.length === 0 ? (
                  <p className="record-form__hint">当前班级没有可选学生。</p>
                ) : (
                  <div className="record-form__student-grid">
                    {students.map((student) => (
                      <label
                        key={student.id}
                        className="record-form__student-chip"
                      >
                        <input
                          type="checkbox"
                          checked={studentIds.includes(student.id)}
                          onChange={() => toggleStudent(student.id)}
                        />
                        <span>{student.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>
            )}

            <label className="field">
              <span>
                类型 <span className="field__required">*</span>
              </span>
              <select
                value={type}
                onChange={(event) => setType(event.target.value as RecordType)}
                disabled={isEdit}
              >
                {RECORD_TYPES.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span>
                发生时间 <span className="field__required">*</span>
              </span>
              <input
                type="datetime-local"
                value={occurredAt}
                onChange={(event) => setOccurredAt(event.target.value)}
                disabled={isEdit}
                required
              />
            </label>

            <label className="field field--wide">
              <span>
                标题 <span className="field__required">*</span>
              </span>
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="一句话概括本次记录"
                autoFocus
                required
              />
            </label>

            <label className="field field--wide">
              <span>
                摘要 <span className="field__required">*</span>
              </span>
              <textarea
                rows={3}
                value={summary}
                onChange={(event) => setSummary(event.target.value)}
                placeholder="发生了什么、观察到什么"
                required
              />
            </label>

            <label className="field field--wide">
              <span>详情</span>
              <textarea
                rows={3}
                value={details}
                onChange={(event) => setDetails(event.target.value)}
                placeholder="补充说明（可选）"
              />
            </label>

            <label className="field field--wide">
              <span>涉及人员</span>
              <input
                value={involvedPeople}
                onChange={(event) => setInvolvedPeople(event.target.value)}
                placeholder="多人用逗号分隔"
              />
            </label>

            <label className="field">
              <span>教师行动</span>
              <input
                value={teacherAction}
                onChange={(event) => setTeacherAction(event.target.value)}
                placeholder="已采取的措施（可选）"
              />
            </label>

            <label className="field">
              <span>跟进</span>
              <input
                value={followUp}
                onChange={(event) => setFollowUp(event.target.value)}
                placeholder="后续计划（可选）"
              />
            </label>
          </div>

          {error && <div className="form-error">{error}</div>}

          <footer className="record-form__actions">
            <button
              className="secondary-button"
              type="button"
              onClick={onClose}
            >
              取消
            </button>
            <button
              className="primary-button"
              type="submit"
              disabled={!canSubmit}
            >
              {saving ? "保存中..." : "保存"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
