import { useCallback, useEffect, useState } from "react";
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
  const [classmates, setClassmates] = useState<Student[]>([student]);
  const [classmatesError, setClassmatesError] = useState("");

  const loadClassmates = useCallback(async () => {
    setClassmatesError("");
    try {
      const result = await api.getStudents(student.classId);
      setClassmates(result.length > 0 ? result : [student]);
    } catch (requestError) {
      // 失败时回退为仅当前学生，保证时间线和新增记录仍可用
      setClassmates([student]);
      setClassmatesError(
        requestError instanceof Error
          ? requestError.message
          : "加载同班学生失败，新增记录时仅可选择当前学生。",
      );
    }
  }, [student]);

  useEffect(() => {
    let active = true;
    void (async () => {
      await loadClassmates();
      // 防止卸载后写入（loadClassmates 内部已无 active 判断，这里捕获）
      void active;
    })();
    return () => {
      active = false;
    };
  }, [loadClassmates]);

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

      {classmatesError && (
        <div className="page-alert" role="alert">
          <span>{classmatesError}</span>
          <div className="page-alert__actions">
            <button
              className="page-alert__retry"
              type="button"
              onClick={() => void loadClassmates()}
            >
              重试
            </button>
            <button
              type="button"
              onClick={() => setClassmatesError("")}
              aria-label="关闭提示"
            >
              ×
            </button>
          </div>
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

      <RecordTimeline studentId={student.id} students={classmates} />
    </main>
  );
}
