import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { Class, Student, StudentImportDraft } from "@bzr/shared";
import { api } from "../../lib/api";
import { StudentForm, type StudentDraft } from "./StudentForm";
import "./StudentManagementPage.css";

export function StudentManagementPage({
  onOpenStudent,
}: {
  onOpenStudent?: (student: Student) => void;
}) {
  const [classes, setClasses] = useState<Class[]>([]);
  const [selectedClassId, setSelectedClassId] = useState("");
  const [students, setStudents] = useState<Student[]>([]);
  const [query, setQuery] = useState("");
  const [loadingClasses, setLoadingClasses] = useState(true);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [error, setError] = useState("");
  const [classFormOpen, setClassFormOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [formStudent, setFormStudent] = useState<Student | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    api.getClasses()
      .then((result) => {
        if (!active) return;
        setClasses(result);
        setSelectedClassId((current) => current || result[0]?.id || "");
        setClassFormOpen(result.length === 0);
      })
      .catch((requestError) => {
        if (active) setError(getErrorMessage(requestError));
      })
      .finally(() => {
        if (active) setLoadingClasses(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedClassId) {
      setStudents([]);
      return;
    }

    let active = true;
    setLoadingStudents(true);
    setError("");
    api.getStudents(selectedClassId)
      .then((result) => {
        if (active) setStudents(result);
      })
      .catch((requestError) => {
        if (active) setError(getErrorMessage(requestError));
      })
      .finally(() => {
        if (active) setLoadingStudents(false);
      });
    return () => {
      active = false;
    };
  }, [selectedClassId]);

  const selectedClass = classes.find((item) => item.id === selectedClassId);
  const filteredStudents = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("zh-CN");
    if (!normalized) return students;
    return students.filter((student) =>
      [student.name, student.studentNo ?? "", ...student.aliases]
        .join(" ")
        .toLocaleLowerCase("zh-CN")
        .includes(normalized),
    );
  }, [query, students]);

  const handleSaveStudent = async (draft: StudentDraft) => {
    if (!selectedClass) throw new Error("请先选择班级。");

    if (formStudent) {
      const updated = await api.updateStudent(formStudent.id, draft);
      setStudents((current) =>
        current.map((student) => (student.id === updated.id ? updated : student)),
      );
    } else {
      const created = await api.createStudent({
        classId: selectedClass.id,
        name: draft.name,
        gender: draft.gender || undefined,
        studentNo: draft.studentNo || undefined,
        aliases: draft.aliases,
        notes: draft.notes || undefined,
      });
      setStudents((current) => [...current, created].sort(compareStudents));
    }
    setFormStudent(undefined);
  };

  const handleDelete = async (student: Student) => {
    if (!window.confirm(`确认删除学生“${student.name}”吗？此操作无法撤销。`)) return;
    setError("");
    try {
      await api.deleteStudent(student.id);
      setStudents((current) => current.filter((item) => item.id !== student.id));
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    }
  };

  return (
    <main className="student-page page-layout">
      <header className="page-header student-page__header">
        <div>
          <p className="page-eyebrow">基础数据</p>
          <h1>学生管理</h1>
          <p>初始化班级和学生名单，供后续记录识别与检索使用。</p>
        </div>
        {classes.length > 0 && (
          <button className="secondary-button" type="button" onClick={() => setClassFormOpen(true)}>
            新建班级
          </button>
        )}
      </header>

      {error && (
        <div className="page-alert" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} aria-label="关闭提示">×</button>
        </div>
      )}

      {classFormOpen && (
        <ClassForm
          canCancel={classes.length > 0}
          onCancel={() => setClassFormOpen(false)}
          onCreated={(created) => {
            setClasses((current) => [created, ...current]);
            setSelectedClassId(created.id);
            setClassFormOpen(false);
          }}
        />
      )}

      {batchOpen && selectedClass && (
        <BatchImportForm
          classId={selectedClass.id}
          onCancel={() => setBatchOpen(false)}
          onImported={(created) => {
            setStudents((current) => [...current, ...created].sort(compareStudents));
            setBatchOpen(false);
          }}
        />
      )}

      {!loadingClasses && classes.length > 0 && (
        <>
          <section className="student-toolbar" aria-label="学生筛选">
            <label className="toolbar-field">
              <span>班级</span>
              <select value={selectedClassId} onChange={(event) => setSelectedClassId(event.target.value)}>
                {classes.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>
            <label className="toolbar-field toolbar-field--search">
              <span>搜索</span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="姓名、学号或别名"
              />
            </label>
            <button className="primary-button" type="button" onClick={() => setFormStudent(null)}>
              添加学生
            </button>
            <button
              className="secondary-button"
              type="button"
              onClick={() => setBatchOpen(true)}
              disabled={!selectedClassId}
            >
              批量添加
            </button>
          </section>

          <section className="student-list-section" aria-labelledby="student-list-title">
            <div className="student-list-section__heading">
              <div>
                <h2 id="student-list-title">{selectedClass?.name}</h2>
                <p>{students.length} 名学生</p>
              </div>
              {selectedClass && (
                <span>{[selectedClass.grade, selectedClass.schoolYear].filter(Boolean).join(" · ") || "班级信息未补充"}</span>
              )}
            </div>

            {loadingStudents ? (
              <div className="empty-state">正在加载学生...</div>
            ) : filteredStudents.length === 0 ? (
              <div className="empty-state">
                <strong>{query ? "没有匹配的学生" : "还没有学生"}</strong>
                <p>{query ? "请尝试其他关键词。" : "添加第一名学生，开始建立班级名单。"}</p>
              </div>
            ) : (
              <div className="student-table-wrap">
                <table className="student-table">
                  <thead>
                    <tr><th>学生</th><th>学号</th><th>别名</th><th>备注</th><th><span className="sr-only">操作</span></th></tr>
                  </thead>
                  <tbody>
                    {filteredStudents.map((student) => (
                      <tr key={student.id}>
                        <td>
                          <div className="student-name-cell">
                            <span className="student-avatar" aria-hidden="true">{student.name.slice(0, 1)}</span>
                            <span><strong>{student.name}</strong><small>{student.gender || "未设置性别"}</small></span>
                          </div>
                        </td>
                        <td>{student.studentNo || "-"}</td>
                        <td>{student.aliases.join("、") || "-"}</td>
                        <td className="student-notes-cell">{student.notes || "-"}</td>
                        <td>
                          <div className="row-actions">
                            {onOpenStudent && (
                              <button
                                type="button"
                                onClick={() => onOpenStudent(student)}
                              >
                                档案
                              </button>
                            )}
                            <button type="button" onClick={() => setFormStudent(student)}>编辑</button>
                            <button className="row-actions__danger" type="button" onClick={() => void handleDelete(student)}>删除</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {loadingClasses && <div className="empty-state">正在加载班级...</div>}

      {formStudent !== undefined && selectedClass && (
        <StudentForm
          key={formStudent?.id ?? "new"}
          student={formStudent}
          className={selectedClass.name}
          onClose={() => setFormStudent(undefined)}
          onSave={handleSaveStudent}
        />
      )}
    </main>
  );
}

function ClassForm({
  canCancel,
  onCancel,
  onCreated,
}: {
  canCancel: boolean;
  onCancel: () => void;
  onCreated: (created: Class) => void;
}) {
  const [name, setName] = useState("");
  const [grade, setGrade] = useState("");
  const [schoolYear, setSchoolYear] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      const created = await api.createClass({
        name: name.trim(),
        grade: grade.trim() || undefined,
        schoolYear: schoolYear.trim() || undefined,
      });
      onCreated(created);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
      setSaving(false);
    }
  };

  return (
    <section className="class-setup" aria-labelledby="class-setup-title">
      <div>
        <p className="page-eyebrow">{canCancel ? "新增班级" : "开始使用"}</p>
        <h2 id="class-setup-title">初始化班级</h2>
        <p>先建立班级，再导入或逐个添加学生。</p>
      </div>
      <form onSubmit={(event) => void handleSubmit(event)}>
        <label className="field"><span>班级名称 *</span><input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：高一（3）班" required /></label>
        <label className="field"><span>年级</span><input value={grade} onChange={(event) => setGrade(event.target.value)} placeholder="高一" /></label>
        <label className="field"><span>学年</span><input value={schoolYear} onChange={(event) => setSchoolYear(event.target.value)} placeholder="2026-2027" /></label>
        <div className="class-setup__actions">
          {canCancel && <button className="text-button" type="button" onClick={onCancel}>取消</button>}
          <button className="primary-button" type="submit" disabled={!name.trim() || saving}>{saving ? "创建中..." : "创建班级"}</button>
        </div>
      </form>
      {error && <div className="form-error">{error}</div>}
    </section>
  );
}

function BatchImportForm({
  classId,
  onCancel,
  onImported,
}: {
  classId: string;
  onCancel: () => void;
  onImported: (created: Student[]) => void;
}) {
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [drafts, setDrafts] = useState<StudentImportDraft[] | null>(null);
  const [selected, setSelected] = useState<boolean[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handlePreview = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!text.trim() && !file) {
      setError("请粘贴名单或添加图片。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api.previewStudentImport({
        classId,
        text: text.trim() || undefined,
        file: file ?? undefined,
      });
      setDrafts(result.drafts);
      setSelected(result.drafts.map((item) => !item.existing));
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!drafts || busy) return;
    const students = drafts
      .filter((item, index) => selected[index] && item.name.trim())
      .map((item) => ({
        name: item.name.trim(),
        gender: item.gender ?? undefined,
        studentNo: item.studentNo ?? undefined,
        aliases: item.aliases.length > 0 ? item.aliases : undefined,
      }));
    if (students.length === 0) {
      setError("请至少勾选一名学生。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api.createStudentsBatch({ classId, students });
      onImported(result.students);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
      setBusy(false);
    }
  };

  return (
    <section className="class-setup batch-import" aria-labelledby="batch-import-title">
      <div>
        <p className="page-eyebrow">批量添加</p>
        <h2 id="batch-import-title">从名单导入学生</h2>
        <p>粘贴文字或拍摄花名册，确认后再写入当前班级。</p>
      </div>
      {drafts === null ? (
        <form onSubmit={(event) => void handlePreview(event)}>
          <label className="field">
            <span>粘贴名单</span>
            <textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              rows={6}
              placeholder="空格、逗号、分号或换行都可以，例如：张三 李四，王五"
            />
          </label>
          <label className="field">
            <span>花名册照片</span>
            <input
              type="file"
              accept="image/*"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
          </label>
          <div className="class-setup__actions">
            <button className="text-button" type="button" onClick={onCancel}>
              取消
            </button>
            <button
              className="primary-button"
              type="submit"
              disabled={busy || (!text.trim() && !file)}
            >
              {busy ? "识别中..." : "识别名单"}
            </button>
          </div>
        </form>
      ) : (
        <div>
          <div className="student-table-wrap">
            <table className="student-table">
              <thead>
                <tr>
                  <th>导入</th>
                  <th>姓名</th>
                  <th>说明</th>
                </tr>
              </thead>
              <tbody>
                {drafts.map((item, index) => (
                  <tr key={`${item.name}-${index}`}>
                    <td>
                      <input
                        type="checkbox"
                        checked={Boolean(selected[index])}
                        onChange={(event) => {
                          setSelected((current) => {
                            const next = [...current];
                            next[index] = event.target.checked;
                            return next;
                          });
                        }}
                      />
                    </td>
                    <td>
                      <input
                        value={item.name}
                        onChange={(event) => {
                          const value = event.target.value;
                          setDrafts((current) =>
                            (current ?? []).map((draft, draftIndex) =>
                              draftIndex === index ? { ...draft, name: value } : draft,
                            ),
                          );
                        }}
                      />
                    </td>
                    <td>{item.existing ? "本班已有同名" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="class-setup__actions">
            <button className="text-button" type="button" onClick={() => setDrafts(null)}>
              返回
            </button>
            <button className="primary-button" type="button" onClick={() => void handleCommit()} disabled={busy}>
              {busy ? "写入中..." : "确认导入"}
            </button>
          </div>
        </div>
      )}
      {error && <div className="form-error">{error}</div>}
    </section>
  );
}

function compareStudents(a: Student, b: Student) {
  return a.name.localeCompare(b.name, "zh-CN");
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "请求失败，请稍后重试。";
}
