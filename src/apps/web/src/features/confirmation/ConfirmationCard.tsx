import { useMemo, useState, type FormEvent } from "react";
import type {
  Class,
  ConfirmationDraft,
  RecordType,
  Student,
} from "@bzr/shared";
import { RECORD_TYPES } from "@bzr/shared";
import "./ConfirmationCard.css";

export interface ConfirmationCardValues {
  studentId: string;
  type: RecordType;
  occurredAt: string;
  title: string;
  summary: string;
  details: string;
  involvedPeople: string[];
  teacherAction: string;
  followUp: string;
  normalizedText: string;
}

function toDatetimeLocal(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromDatetimeLocal(value: string): string {
  return new Date(value).toISOString();
}

function initialStudentId(draft: ConfirmationDraft | null): string {
  if (
    draft &&
    !draft.needsClarification &&
    draft.studentCandidates.length === 1
  ) {
    return draft.studentCandidates[0]?.studentId ?? "";
  }
  return "";
}

export function ConfirmationCard({
  classes,
  selectedClassId,
  students,
  draft,
  rawTranscript,
  prepareError,
  preparing,
  saving,
  simulated,
  onClassChange,
  onSave,
  onCancel,
}: {
  classes: Class[];
  selectedClassId: string;
  students: Student[];
  draft: ConfirmationDraft | null;
  rawTranscript: string;
  prepareError: string | null;
  preparing: boolean;
  saving: boolean;
  simulated?: boolean;
  onClassChange: (classId: string) => void;
  onSave: (values: ConfirmationCardValues) => Promise<void>;
  onCancel: () => void;
}) {
  const [studentId, setStudentId] = useState(() => initialStudentId(draft));
  const [type, setType] = useState<RecordType>(
    draft?.recordDraft?.type ?? "正向表现",
  );
  const [occurredAt, setOccurredAt] = useState(
    toDatetimeLocal(draft?.recordDraft?.occurredAt),
  );
  const [title, setTitle] = useState(draft?.recordDraft?.title ?? "");
  const [summary, setSummary] = useState(
    draft?.recordDraft?.summary ?? rawTranscript,
  );
  const [details, setDetails] = useState(draft?.recordDraft?.details ?? "");
  const [involvedPeople, setInvolvedPeople] = useState("");
  const [teacherAction, setTeacherAction] = useState(
    draft?.recordDraft?.teacherAction ?? "",
  );
  const [followUp, setFollowUp] = useState(draft?.recordDraft?.followUp ?? "");
  const [normalizedText, setNormalizedText] = useState(
    draft?.normalizedText ?? rawTranscript,
  );
  const [showRaw, setShowRaw] = useState(false);
  const [error, setError] = useState("");

  const classLocked = preparing || saving || Boolean(draft);

  const canSubmit = useMemo(
    () =>
      !preparing &&
      !saving &&
      studentId !== "" &&
      title.trim() !== "" &&
      summary.trim() !== "" &&
      occurredAt !== "",
    [preparing, saving, studentId, title, summary, occurredAt],
  );

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setError("");
    try {
      await onSave({
        studentId,
        type,
        occurredAt: fromDatetimeLocal(occurredAt),
        title: title.trim(),
        summary: summary.trim(),
        details: details.trim(),
        involvedPeople: involvedPeople
          .split(/[、,，]/)
          .map((item) => item.trim())
          .filter(Boolean),
        teacherAction: teacherAction.trim(),
        followUp: followUp.trim(),
        normalizedText: normalizedText.trim() || rawTranscript,
      });
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "保存失败。");
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onCancel}>
      <section
        className="confirmation-card-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirmation-card-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="confirmation-card-modal__header">
          <div>
            <p>语音确认</p>
            <h2 id="confirmation-card-title">确认后写入记录</h2>
          </div>
          <button
            className="icon-button"
            type="button"
            onClick={onCancel}
            aria-label="关闭"
          >
            ×
          </button>
        </header>

        <form
          className="confirmation-card-form"
          onSubmit={(event) => void handleSubmit(event)}
        >
          {classes.length > 1 && (
            <label className="field field--wide">
              <span>
                班级 <span className="field__required">*</span>
              </span>
              <select
                value={selectedClassId}
                onChange={(event) => onClassChange(event.target.value)}
                disabled={classLocked}
              >
                <option value="">请选择班级</option>
                {classes.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {preparing && (
            <div className="confirmation-card__status">正在准备确认...</div>
          )}

          {prepareError && (
            <div className="form-error" role="alert">
              {prepareError}
            </div>
          )}

          {simulated && (
            <div className="confirmation-card__hint" role="status">
              当前转写为模拟结果，仅供试用反馈，请勿当作真实识别写入正式记录。
            </div>
          )}

          {draft?.needsClarification && draft.clarifyingQuestion && (
            <div className="confirmation-card__hint" role="status">
              {draft.clarifyingQuestion}
            </div>
          )}

          <div className="form-grid">
            <label className="field field--wide">
              <span>
                学生 <span className="field__required">*</span>
              </span>
              <select
                value={studentId}
                onChange={(event) => setStudentId(event.target.value)}
                disabled={preparing || students.length === 0}
              >
                <option value="">请选择学生</option>
                {students.map((student) => (
                  <option key={student.id} value={student.id}>
                    {student.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span>
                类型 <span className="field__required">*</span>
              </span>
              <select
                value={type}
                onChange={(event) => setType(event.target.value as RecordType)}
                disabled={preparing}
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
                disabled={preparing}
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
                disabled={preparing}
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
                disabled={preparing}
                required
              />
            </label>

            <label className="field field--wide">
              <span>详情</span>
              <textarea
                rows={3}
                value={details}
                onChange={(event) => setDetails(event.target.value)}
                disabled={preparing}
              />
            </label>

            <label className="field field--wide">
              <span>涉及人员</span>
              <input
                value={involvedPeople}
                onChange={(event) => setInvolvedPeople(event.target.value)}
                disabled={preparing}
                placeholder="多人用逗号分隔"
              />
            </label>

            <label className="field">
              <span>教师行动</span>
              <input
                value={teacherAction}
                onChange={(event) => setTeacherAction(event.target.value)}
                disabled={preparing}
              />
            </label>

            <label className="field">
              <span>跟进</span>
              <input
                value={followUp}
                onChange={(event) => setFollowUp(event.target.value)}
                disabled={preparing}
              />
            </label>

            <label className="field field--wide">
              <span>整理后文本</span>
              <textarea
                rows={2}
                value={normalizedText}
                onChange={(event) => setNormalizedText(event.target.value)}
                disabled={preparing}
              />
            </label>
          </div>

          <div className="confirmation-card__raw">
            <button
              type="button"
              className="text-button"
              onClick={() => setShowRaw((value) => !value)}
            >
              {showRaw ? "收起原始转写" : "查看原始转写"}
            </button>
            {showRaw && <p className="confirmation-card__raw-text">{rawTranscript}</p>}
          </div>

          {error && <div className="form-error">{error}</div>}

          <footer className="confirmation-card__actions">
            <button
              className="secondary-button"
              type="button"
              onClick={onCancel}
              disabled={saving}
            >
              取消
            </button>
            <button
              className="primary-button"
              type="submit"
              disabled={!canSubmit}
            >
              {saving ? "保存中..." : "保存记录"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
