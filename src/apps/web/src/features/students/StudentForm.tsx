import { useState, type FormEvent } from "react";
import type { Student } from "@bzr/shared";
import "./StudentForm.css";

export interface StudentDraft {
  name: string;
  gender: string;
  studentNo: string;
  aliases: string[];
  notes: string;
}

export function StudentForm({
  student,
  className,
  onClose,
  onSave,
}: {
  student: Student | null;
  className: string;
  onClose: () => void;
  onSave: (draft: StudentDraft) => Promise<void>;
}) {
  const [name, setName] = useState(student?.name ?? "");
  const [studentNo, setStudentNo] = useState(student?.studentNo ?? "");
  const [gender, setGender] = useState(student?.gender ?? "");
  const [aliases, setAliases] = useState(student?.aliases.join("、") ?? "");
  const [notes, setNotes] = useState(student?.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || saving) return;

    setSaving(true);
    setError("");
    try {
      await onSave({
        name: trimmedName,
        studentNo: studentNo.trim(),
        gender,
        aliases: aliases
          .split(/[、,，]/)
          .map((value) => value.trim())
          .filter(Boolean),
        notes: notes.trim(),
      });
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : "保存失败。",
      );
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="student-form-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="student-form-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="student-form-modal__header">
          <div>
            <p>{className}</p>
            <h2 id="student-form-title">{student ? "编辑学生" : "添加学生"}</h2>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </header>

        <form className="student-form" onSubmit={(event) => void handleSubmit(event)}>
          <div className="form-grid">
            <label className="field field--wide">
              <span>姓名 *</span>
              <input value={name} onChange={(event) => setName(event.target.value)} autoFocus required />
            </label>
            <label className="field">
              <span>学号</span>
              <input value={studentNo} onChange={(event) => setStudentNo(event.target.value)} />
            </label>
            <label className="field">
              <span>性别</span>
              <select value={gender} onChange={(event) => setGender(event.target.value)}>
                <option value="">未设置</option>
                <option value="男">男</option>
                <option value="女">女</option>
                <option value="其他">其他</option>
              </select>
            </label>
            <label className="field field--wide">
              <span>别名</span>
              <input
                value={aliases}
                onChange={(event) => setAliases(event.target.value)}
                placeholder="多个别名用逗号分隔"
              />
            </label>
            <label className="field field--wide">
              <span>备注</span>
              <textarea rows={4} value={notes} onChange={(event) => setNotes(event.target.value)} />
            </label>
          </div>

          {error && <div className="form-error">{error}</div>}

          <footer className="student-form__actions">
            <button className="secondary-button" type="button" onClick={onClose}>取消</button>
            <button className="primary-button" type="submit" disabled={!name.trim() || saving}>
              {saving ? "保存中..." : "保存"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
