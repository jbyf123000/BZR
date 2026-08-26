import { useEffect, useMemo, useState, type FormEvent } from "react";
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

const PLACEHOLDER_TITLES: Record<string, true> = {
  自动生成: true,
  语音记录: true,
  标题: true,
};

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

function titleFromText(text: string): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (!compact) return "学生动态";
  return compact.length <= 24 ? compact : compact.slice(0, 24);
}

function resolveTitle(draft: ConfirmationDraft | null, summary: string): string {
  const drafted = draft?.recordDraft?.title?.trim() ?? "";
  if (drafted && PLACEHOLDER_TITLES[drafted] !== true) return drafted;
  return titleFromText(summary);
}

function initialStudentId(
  draft: ConfirmationDraft | null,
  students: Student[],
): string {
  if (
    draft &&
    !draft.needsClarification &&
    draft.studentCandidates.length === 1
  ) {
    return draft.studentCandidates[0]?.studentId ?? "";
  }
  if (students.length === 1) return students[0]?.id ?? "";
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
  const [studentId, setStudentId] = useState(() =>
    initialStudentId(draft, students),
  );
  const [type, setType] = useState<RecordType>(
    draft?.recordDraft?.type ?? "情绪观察",
  );
  const [summary, setSummary] = useState(
    draft?.recordDraft?.summary ?? rawTranscript,
  );
  const [studentTouched, setStudentTouched] = useState(false);
  const [typeTouched, setTypeTouched] = useState(false);
  const [summaryTouched, setSummaryTouched] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!draft) return;
    if (!studentTouched) {
      const next = initialStudentId(draft, students);
      if (next) setStudentId(next);
    }
    if (!typeTouched && draft.recordDraft?.type) setType(draft.recordDraft.type);
    if (!summaryTouched && draft.recordDraft?.summary) {
      setSummary(draft.recordDraft.summary);
    }
  }, [draft, studentTouched, students, summaryTouched, typeTouched]);

  useEffect(() => {
    if (studentTouched || studentId || students.length !== 1) return;
    setStudentId(students[0]!.id);
  }, [studentId, studentTouched, students]);

  const classLocked = saving;
  const autoTitle = resolveTitle(draft, summary);
  const showAutoTitle =
    Boolean(draft?.recordDraft?.title) &&
    PLACEHOLDER_TITLES[draft?.recordDraft?.title?.trim() ?? ""] !== true;

  const canSubmit = useMemo(
    () => !saving && studentId !== "" && summary.trim() !== "",
    [saving, studentId, summary],
  );

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setError("");
    const occurredAt =
      toDatetimeLocal(draft?.recordDraft?.occurredAt) ||
      toDatetimeLocal(new Date().toISOString());
    try {
      await onSave({
        studentId,
        type,
        occurredAt: fromDatetimeLocal(occurredAt),
        title: autoTitle,
        summary: summary.trim(),
        details: draft?.recordDraft?.details?.trim() ?? "",
        involvedPeople: [],
        teacherAction: draft?.recordDraft?.teacherAction?.trim() ?? "",
        followUp: draft?.recordDraft?.followUp?.trim() ?? "",
        normalizedText:
          draft?.normalizedText?.trim() || summary.trim() || rawTranscript,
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
                onChange={(event) => {
                  setStudentTouched(true);
                  setStudentId(event.target.value);
                }}
                disabled={saving || students.length === 0}
              >
                <option value="">请选择学生</option>
                {students.map((student) => (
                  <option key={student.id} value={student.id}>
                    {student.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="field field--wide">
              <span>
                类型 <span className="field__required">*</span>
              </span>
              <select
                value={type}
                onChange={(event) => {
                  setTypeTouched(true);
                  setType(event.target.value as RecordType);
                }}
                disabled={saving}
              >
                {RECORD_TYPES.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            {(preparing || showAutoTitle) && (
              <p className="confirmation-card__auto-title">
                {showAutoTitle
                  ? `标题将保存为「${autoTitle}」`
                  : "标题整理中"}
              </p>
            )}

            <label className="field field--wide">
              <span>
                摘要 <span className="field__required">*</span>
              </span>
              <textarea
                rows={4}
                value={summary}
                onChange={(event) => {
                  setSummaryTouched(true);
                  setSummary(event.target.value);
                }}
                disabled={saving}
                required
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
