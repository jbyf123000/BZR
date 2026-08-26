import { useEffect, useState, type FormEvent } from "react";
import type { Class } from "@bzr/shared";
import { api } from "../../lib/api";
import "./AdminPage.css";

export function AdminPage({ onOpenStudents }: { onOpenStudents: () => void }) {
  const [classes, setClasses] = useState<Class[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const loadClasses = () => {
    setLoading(true);
    setError("");
    void api.getClasses()
      .then(setClasses)
      .catch((requestError) => setError(getErrorMessage(requestError)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadClasses();
  }, []);

  const handleDelete = async (item: Class) => {
    if (!window.confirm(`确认删除班级“${item.name}”吗？仅空班级可以删除。`)) return;
    setDeletingId(item.id);
    setError("");
    try {
      await api.deleteClass(item.id);
      setClasses((current) => current.filter((entry) => entry.id !== item.id));
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <main className="admin-page page-layout">
      <header className="page-header admin-page__header">
        <div>
          <p className="page-eyebrow">系统管理</p>
          <h1>后台管理</h1>
          <p>管理班级基础信息。学生和记录请进入对应班级处理。</p>
        </div>
        <button className="primary-button" type="button" onClick={() => setFormOpen(true)}>
          新建班级
        </button>
      </header>

      {error && <div className="page-alert" role="alert"><span>{error}</span><button type="button" onClick={() => setError("")} aria-label="关闭提示">×</button></div>}

      {formOpen && <ClassForm onCancel={() => setFormOpen(false)} onCreated={(created) => { setClasses((current) => [created, ...current]); setFormOpen(false); }} />}

      {loading ? (
        <div className="empty-state">正在加载班级...</div>
      ) : classes.length === 0 ? (
        <section className="admin-empty">
          <strong>还没有班级</strong>
          <p>创建班级后，再到学生页面维护名单。</p>
          <button className="secondary-button" type="button" onClick={() => setFormOpen(true)}>创建第一个班级</button>
        </section>
      ) : (
        <section className="admin-class-list" aria-labelledby="admin-class-list-title">
          <div className="admin-class-list__heading">
            <div><h2 id="admin-class-list-title">班级列表</h2><p>{classes.length} 个班级</p></div>
            <button className="text-button" type="button" onClick={onOpenStudents}>管理学生</button>
          </div>
          <div className="admin-class-table-wrap">
            <table className="admin-class-table">
              <thead><tr><th>班级</th><th>年级</th><th>学年</th><th>创建时间</th><th><span className="sr-only">操作</span></th></tr></thead>
              <tbody>
                {classes.map((item) => (
                  <tr key={item.id}>
                    <td><strong>{item.name}</strong></td>
                    <td>{item.grade || "-"}</td>
                    <td>{item.schoolYear || "-"}</td>
                    <td>{formatDate(item.createdAt)}</td>
                    <td><button className="admin-danger-button" type="button" disabled={deletingId === item.id} onClick={() => void handleDelete(item)}>{deletingId === item.id ? "删除中..." : "删除"}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}

function ClassForm({ onCancel, onCreated }: { onCancel: () => void; onCreated: (created: Class) => void }) {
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
      const created = await api.createClass({ name: name.trim(), grade: grade.trim() || undefined, schoolYear: schoolYear.trim() || undefined });
      onCreated(created);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
      setSaving(false);
    }
  };

  return (
    <section className="admin-class-form" aria-labelledby="admin-class-form-title">
      <div><p className="page-eyebrow">基础数据</p><h2 id="admin-class-form-title">新建班级</h2></div>
      <form onSubmit={(event) => void handleSubmit(event)}>
        <label className="field"><span>班级名称 *</span><input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：高一（3）班" required /></label>
        <label className="field"><span>年级</span><input value={grade} onChange={(event) => setGrade(event.target.value)} placeholder="高一" /></label>
        <label className="field"><span>学年</span><input value={schoolYear} onChange={(event) => setSchoolYear(event.target.value)} placeholder="2026-2027" /></label>
        {error && <div className="form-error">{error}</div>}
        <div className="admin-class-form__actions"><button className="text-button" type="button" onClick={onCancel}>取消</button><button className="primary-button" type="submit" disabled={!name.trim() || saving}>{saving ? "创建中..." : "创建班级"}</button></div>
      </form>
    </section>
  );
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("zh-CN");
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "请求失败，请稍后重试。";
}
