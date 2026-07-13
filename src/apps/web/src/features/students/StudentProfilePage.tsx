import { useEffect, useState } from "react";
import type { Student } from "@bzr/shared";
import { api } from "../../lib/api";
import { RecordTimeline } from "../records/RecordTimeline";
import "./StudentProfilePage.css";

export function StudentProfilePage({
  student,
  onBack,
}: {
  student: Student;
  onBack: () => void;
}) {
  const [classmates, setClassmates] = useState<Student[]>([]);
  const [loadingClassmates, setLoadingClassmates] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoadingClassmates(true);
    api
      .getStudents(student.classId)
      .then((result) => {
        if (active) setClassmates(result);
      })
      .catch((requestError) => {
        if (active) {
          setError(
            requestError instanceof Error
              ? requestError.message
              : "加载同班学生失败。",
          );
        }
      })
      .finally(() => {
        if (active) setLoadingClassmates(false);
      });
    return () => {
      active = false;
    };
  }, [student.classId]);

  return (
    <main className="student-profile page-layout">
      <header className="page-header student-profile__header">
        <div>
          <button
            className="text-button student-profile__back"
            type="button"
            onClick={onBack}
          >
            ← 返回学生列表
          </button>
          <p className="page-eyebrow">学生档案</p>
          <h1>{student.name}</h1>
        </div>
      </header>

      {error && (
        <div className="page-alert" role="alert">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError("")}
            aria-label="关闭提示"
          >
            ×
          </button>
        </div>
      )}

      <section className="student-profile__card" aria-label="学生信息">
        <div className="student-profile__avatar" aria-hidden="true">
          {student.name.slice(0, 1)}
        </div>
        <dl className="student-profile__info">
          <div>
            <dt>学号</dt>
            <dd>{student.studentNo || "-"}</dd>
          </div>
          <div>
            <dt>性别</dt>
            <dd>{student.gender || "未设置"}</dd>
          </div>
          <div>
            <dt>别名</dt>
            <dd>{student.aliases.join("、") || "-"}</dd>
          </div>
          <div className="student-profile__notes">
            <dt>备注</dt>
            <dd>{student.notes || "-"}</dd>
          </div>
        </dl>
      </section>

      {loadingClassmates ? (
        <div className="empty-state">正在加载记录...</div>
      ) : (
        <RecordTimeline studentId={student.id} students={classmates} />
      )}
    </main>
  );
}
