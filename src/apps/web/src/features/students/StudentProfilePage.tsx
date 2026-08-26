import { useEffect, useState } from "react";
import type { RecordTimeRange, Student, StudentRecord } from "@bzr/shared";
import { api } from "../../lib/api";
import { RecordTimeline } from "../records/RecordTimeline";
import { QueryPanel } from "../query/QueryPanel";
import { ReminderPanel } from "../reminders/ReminderPanel";
import "./StudentProfilePage.css";

export function StudentProfilePage({
  student,
  feedbackMode,
  textModelMock,
  onBack,
}: {
  student: Student;
  feedbackMode: boolean;
  textModelMock: boolean;
  onBack: () => void;
}) {
  const [classmates, setClassmates] = useState<Student[]>([student]);
  const [classmatesError, setClassmatesError] = useState("");
  const [timelineRecords, setTimelineRecords] = useState<StudentRecord[]>([]);
  const [selectedRecordIds, setSelectedRecordIds] = useState<string[]>([]);
  const [timelineRange, setTimelineRange] = useState<RecordTimeRange>({ preset: 30 });
  const [retryCount, setRetryCount] = useState(0);

  // 加载同班学生供 RecordForm 选择；失败时回退为仅当前学生，保证时间线和新增记录仍可用
  useEffect(() => {
    let active = true;
    setClassmatesError("");
    api
      .getStudents(student.classId)
      .then((result) => {
        if (!active) return;
        setClassmates(result.length > 0 ? result : [student]);
      })
      .catch((requestError) => {
        if (!active) return;
        setClassmates([student]);
        setClassmatesError(
          requestError instanceof Error
            ? requestError.message
            : "加载同班学生失败，新增记录时仅可选择当前学生。",
        );
      });
    return () => {
      active = false;
    };
  }, [student, retryCount]);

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
              onClick={() => setRetryCount((count) => count + 1)}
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
      <RecordTimeline studentId={student.id} students={classmates} onRecordsChange={setTimelineRecords} onSelectionChange={setSelectedRecordIds} onRangeChange={setTimelineRange} />
      <QueryPanel studentId={student.id} records={timelineRecords} selectedRecordIds={selectedRecordIds} timeRange={timelineRange} feedbackMode={feedbackMode} textModelMock={textModelMock} />
      <ReminderPanel studentId={student.id} recordId={selectedRecordIds.length === 1 ? selectedRecordIds[0] : undefined} />
    </main>
  );
}
