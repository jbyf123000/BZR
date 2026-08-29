import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Class,
  ConfirmationDraft,
  Student,
  StudentCandidate,
  StudentRecord,
  StudentSituationResult,
} from "@bzr/shared";
import type { InputMode } from "../../lib/preferences";
import { api } from "../../lib/api";
import {
  homeCaptureAction,
  matchStudentsFromTranscript,
  type CapturePurpose,
} from "../../lib/student-match";
import {
  ConfirmationCard,
  type ConfirmationCardValues,
} from "../confirmation/ConfirmationCard";
import {
  generationErrorMessage,
  SituationResultView,
} from "../query/QueryPanel";
import { LiveTranscript } from "./LiveTranscript";
import { TextInputPanel } from "./TextInputPanel";
import { UploadQueue } from "./UploadQueue";
import { useVoiceRecorder } from "./useVoiceRecorder";
import { useVoiceStream } from "./useVoiceStream";
import { retryPendingUploads } from "./upload";
import { VoiceButton } from "./VoiceButton";
import { Waveform } from "./Waveform";
import "./HomePage.css";

interface Bubble {
  id: number;
  text: string;
  time: string;
  source: InputMode;
}

interface PendingConfirmation {
  rawTranscript: string;
  voiceSessionId: string;
  draft: ConfirmationDraft | null;
  prepareError: string | null;
  preparing: boolean;
  awaitingClassSelection: boolean;
  simulated: boolean;
}

interface PendingQuery {
  transcript: string;
  source: InputMode;
  voiceSessionId: string | null;
  matches: StudentCandidate[];
  studentId: string;
  loading: boolean;
  error: string | null;
  result: StudentSituationResult | null;
  citationRecord: StudentRecord | null;
  citationNotice: string;
  citationLoading: boolean;
}

const prepareJobs = new Map<string, AbortController>();

function prepareJobKey(sessionId: string, classId: string): string {
  return `${sessionId}:${classId}`;
}

function abortPrepareJobs(sessionId: string): void {
  for (const [key, controller] of prepareJobs) {
    if (key.startsWith(`${sessionId}:`)) {
      controller.abort();
      prepareJobs.delete(key);
    }
  }
}

function startPrepareJob(
  sessionId: string,
  classId: string,
  transcript: string,
  onDraft: (draft: ConfirmationDraft) => void,
  onSettled: () => void,
): void {
  const key = prepareJobKey(sessionId, classId);
  if (prepareJobs.has(key)) return;
  const controller = new AbortController();
  prepareJobs.set(key, controller);
  void api
    .prepareConfirmation(
      {
        classId,
        voiceSessionId: sessionId,
        finalTranscript: transcript,
      },
      { signal: controller.signal },
    )
    .then((draft) => {
      if (controller.signal.aborted) return;
      onDraft(draft);
    })
    .catch((error: unknown) => {
      if (
        controller.signal.aborted ||
        (error instanceof Error && error.name === "AbortError")
      ) {
        return;
      }
    })
    .finally(() => {
      if (prepareJobs.get(key) === controller) prepareJobs.delete(key);
      if (!controller.signal.aborted) onSettled();
    });
}

const MAX_PREPARE_TRANSCRIPT_LENGTH = 4000;

function validatePrepareParams(input: {
  classId: string;
  transcript: string;
  voiceSessionId: string;
  classesLoaded: boolean;
  classCount: number;
}): string | null {
  if (!input.classesLoaded) return null;
  if (!input.classId) {
    return input.classCount === 0
      ? "请先创建班级后再确认写入。"
      : "请先选择班级后再确认写入。";
  }
  if (!input.voiceSessionId.trim()) return "语音会话无效。";
  const transcript = input.transcript.trim();
  if (!transcript) return "没有可用的转写文本。";
  if (transcript.length > MAX_PREPARE_TRANSCRIPT_LENGTH) {
    return "转写文本过长，请缩短后重试。";
  }
  return null;
}

function localConfirmationDraft(
  transcript: string,
  students: Student[],
): ConfirmationDraft {
  const candidates = matchStudentsFromTranscript(transcript, students);
  const compact = transcript.replace(/\s+/g, " ").trim();
  const title = !compact ? "学生动态" : compact.length <= 24 ? compact : compact.slice(0, 24);
  return {
    intent: candidates.length === 1 ? "create_record" : "clarify",
    confidence: candidates.length > 0 ? 0.8 : 0.5,
    normalizedText: transcript,
    studentCandidates: candidates,
    recordDraft: {
      type: "情绪观察",
      occurredAt: new Date().toISOString(),
      occurredAtText: null,
      title,
      summary: transcript,
      details: null,
      teacherAction: null,
      followUp: null,
    },
    reminderDrafts: [],
    needsClarification: candidates.length !== 1,
    clarifyingQuestion:
      candidates.length === 0
        ? "未能识别学生，请确认是哪个学生。"
        : candidates.length > 1
          ? "匹配到多名学生，请确认是哪一位。"
          : null,
  };
}


export function HomePage({
  defaultInputMode,
  feedbackMode,
  asrMock,
  textModelMock,
  onOpenStudents,
}: {
  defaultInputMode: InputMode;
  feedbackMode: boolean;
  asrMock: boolean;
  textModelMock: boolean;
  onOpenStudents: () => void;
}) {
  const [inputMode, setInputMode] = useState<InputMode>(defaultInputMode);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [selectedClassId, setSelectedClassId] = useState("");
  const [students, setStudents] = useState<Student[]>([]);
  const [classLoadError, setClassLoadError] = useState("");
  const [classesLoaded, setClassesLoaded] = useState(false);
  const [pendingConfirmations, setPendingConfirmations] = useState<
    PendingConfirmation[]
  >([]);
  const [saving, setSaving] = useState(false);
  const [uploadQueueVersion, setUploadQueueVersion] = useState(0);
  const knownVoiceSessionIdsRef = useRef(new Set<string>());
  const [capturePurpose, setCapturePurpose] = useState<CapturePurpose>("record");
  const [pendingQuery, setPendingQuery] = useState<PendingQuery | null>(null);
  const sessionPurposeRef = useRef<CapturePurpose>("record");
  const queryGenRef = useRef(0);

  const addBubble = useCallback((text: string, source: InputMode) => {
    setBubbles((previous) => [
      {
        id: Date.now(),
        text,
        source,
        time: new Date().toLocaleTimeString("zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
        }),
      },
      ...previous,
    ]);
  }, []);

  const runHomeQuery = useCallback(
    async (studentId: string, gen: number) => {
      if (textModelMock && !feedbackMode) {
        setPendingQuery((current) =>
          current
            ? {
                ...current,
                studentId,
                loading: false,
                error: "当前为模拟整理，仅试用反馈模式可用。",
              }
            : current,
        );
        return;
      }
      setPendingQuery((current) =>
        current
          ? { ...current, studentId, loading: true, error: null, result: null }
          : current,
      );
      try {
        const result = await api.queryStudent({
          studentId,
          timeRange: { preset: 30 },
        });
        if (gen !== queryGenRef.current) return;
        setPendingQuery((current) =>
          current ? { ...current, loading: false, result, error: null } : current,
        );
      } catch (requestError) {
        if (gen !== queryGenRef.current) return;
        setPendingQuery((current) =>
          current
            ? {
                ...current,
                loading: false,
                error: generationErrorMessage(requestError),
              }
            : current,
        );
      }
    },
    [feedbackMode, textModelMock],
  );

  const beginHomeQuery = useCallback(
    (transcript: string, source: InputMode, voiceSessionId: string | null) => {
      const gen = ++queryGenRef.current;
      const matches = matchStudentsFromTranscript(transcript, students);
      const uniqueId = matches.length === 1 ? matches[0]!.studentId : "";
      const classError = selectedClassId
        ? null
        : classes.length === 0
          ? "请先创建班级和学生后再查询。"
          : "请先选择班级后再查询。";
      setPendingQuery({
        transcript,
        source,
        voiceSessionId,
        matches,
        studentId: uniqueId,
        loading: false,
        error: classError,
        result: null,
        citationRecord: null,
        citationNotice: "",
        citationLoading: false,
      });
      addBubble(`查询：${transcript}`, source);
      if (uniqueId && selectedClassId) {
        void runHomeQuery(uniqueId, gen);
      }
    },
    [addBubble, classes.length, runHomeQuery, selectedClassId, students],
  );

  const pending = pendingConfirmations[0] ?? null;

  const handleVoiceCompleted = useCallback(
    (
      rawTranscript: string,
      voiceSessionId: string,
      simulated = false,
      purpose?: CapturePurpose,
    ) => {
      if (
        !rawTranscript.trim() ||
        !voiceSessionId ||
        knownVoiceSessionIdsRef.current.has(voiceSessionId)
      ) {
        return;
      }
      knownVoiceSessionIdsRef.current.add(voiceSessionId);
      const resolvedPurpose = purpose ?? sessionPurposeRef.current;
      if (homeCaptureAction(resolvedPurpose) === "query") {
        beginHomeQuery(rawTranscript, "voice", voiceSessionId);
        return;
      }
      setPendingConfirmations((current) => [
        ...current,
        {
          rawTranscript,
          voiceSessionId,
          draft: null,
          prepareError: null,
          preparing: false,
          awaitingClassSelection: !classesLoaded || !selectedClassId,
          simulated,
        },
      ]);
    },
    [beginHomeQuery, classesLoaded, selectedClassId],
  );

  const handleVoiceCompletedRef = useRef(handleVoiceCompleted);
  handleVoiceCompletedRef.current = handleVoiceCompleted;

  const recorder = useVoiceRecorder({
    onUploaded: (text, voiceSessionId, simulated) => {
      handleVoiceCompleted(text, voiceSessionId, simulated);
    },
  });

  const stream = useVoiceStream({
    onFinal: (text, simulated, sessionId) => {
      if (!sessionId) return;
      handleVoiceCompleted(text, sessionId, simulated);
    },
    onFallbackToUpload: (blob, mimeType, durationMs, clientSessionId) => {
      void recorder.fallbackSaveAndUpload(
        blob,
        mimeType,
        durationMs,
        clientSessionId,
      );
    },
  });

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const list = await api.getClasses();
        if (!active) return;
        setClasses(list);
        setClassLoadError("");
        if (list.length === 1) {
          setSelectedClassId(list[0]!.id);
        }
      } catch (error) {
        if (!active) return;
        setClassLoadError(
          error instanceof Error ? error.message : "班级加载失败。",
        );
      } finally {
        if (active) setClassesLoaded(true);
      }
    })();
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
    void (async () => {
      try {
        const list = await api.getStudents(selectedClassId);
        if (!active) return;
        setStudents(list);
      } catch {
        if (!active) return;
        setStudents([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [selectedClassId]);

  useEffect(() => {
    let active = true;
    void retryPendingUploads((transcript, voiceSessionId, simulated) => {
      if (!active) return;
      handleVoiceCompletedRef.current(transcript, voiceSessionId, simulated);
      setUploadQueueVersion((version) => version + 1);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!classesLoaded || !pending || !pending.awaitingClassSelection) return;
    if (!selectedClassId) {
      const prepareError =
        classes.length === 0
          ? "请先创建班级后再确认写入。"
          : "请先选择班级后再确认写入。";
      setPendingConfirmations((current) => {
        const first = current[0];
        if (
          !first ||
          first.voiceSessionId !== pending.voiceSessionId ||
          first.prepareError === prepareError
        ) {
          return current;
        }
        return [{ ...first, prepareError }, ...current.slice(1)];
      });
      return;
    }
    setPendingConfirmations((current) => {
      const first = current[0];
      if (
        !first ||
        first.voiceSessionId !== pending.voiceSessionId ||
        !first.awaitingClassSelection
      ) {
        return current;
      }
      return [
        { ...first, awaitingClassSelection: false, prepareError: null },
        ...current.slice(1),
      ];
    });
  }, [classes.length, classesLoaded, pending, selectedClassId]);

  const pendingSessionId = pending?.voiceSessionId ?? "";
  const pendingTranscript = pending?.rawTranscript ?? "";
  const awaitingClass = pending?.awaitingClassSelection ?? false;

  useEffect(() => {
    if (!classesLoaded || !pendingSessionId || awaitingClass) return;

    const paramError = validatePrepareParams({
      classId: selectedClassId,
      transcript: pendingTranscript,
      voiceSessionId: pendingSessionId,
      classesLoaded,
      classCount: classes.length,
    });
    if (paramError) {
      setPendingConfirmations((current) =>
        current.map((item) =>
          item.voiceSessionId === pendingSessionId
            ? { ...item, prepareError: paramError, preparing: false }
            : item,
        ),
      );
      return;
    }

    if (!pending?.draft) {
      const local = localConfirmationDraft(pendingTranscript, students);
      setPendingConfirmations((current) =>
        current.map((item) =>
          item.voiceSessionId === pendingSessionId && !item.draft
            ? {
                ...item,
                draft: local,
                prepareError: null,
                preparing: !(textModelMock && !feedbackMode),
              }
            : item,
        ),
      );
    }

    if (textModelMock && !feedbackMode) return;

    startPrepareJob(
      pendingSessionId,
      selectedClassId,
      pendingTranscript,
      (draft) => {
        setPendingConfirmations((current) =>
          current.map((item) =>
            item.voiceSessionId === pendingSessionId
              ? { ...item, draft, prepareError: null, preparing: false }
              : item,
          ),
        );
      },
      () => {
        setPendingConfirmations((current) =>
          current.map((item) =>
            item.voiceSessionId === pendingSessionId
              ? { ...item, preparing: false }
              : item,
          ),
        );
      },
    );
  }, [
    awaitingClass,
    classes.length,
    classesLoaded,
    feedbackMode,
    pending?.draft,
    pendingSessionId,
    pendingTranscript,
    selectedClassId,
    students,
    textModelMock,
  ]);

  useEffect(() => {
    return () => {
      if (pendingSessionId) abortPrepareJobs(pendingSessionId);
    };
  }, [pendingSessionId]);

  useEffect(() => {
    if (!pendingQuery || pendingQuery.loading || pendingQuery.result || pendingQuery.studentId) {
      return;
    }
    if (!selectedClassId) return;
    const matches = matchStudentsFromTranscript(pendingQuery.transcript, students);
    const uniqueId = matches.length === 1 ? matches[0]!.studentId : "";
    if (uniqueId) {
      const gen = ++queryGenRef.current;
      setPendingQuery((current) =>
        current && !current.studentId && !current.result
          ? { ...current, matches, studentId: uniqueId, error: null }
          : current,
      );
      void runHomeQuery(uniqueId, gen);
      return;
    }
    setPendingQuery((current) => {
      if (!current || current.studentId || current.result || current.loading) return current;
      const same =
        current.matches.length === matches.length &&
        current.matches.every((item, index) => item.studentId === matches[index]?.studentId);
      if (same && !current.error) return current;
      return { ...current, matches, error: null };
    });
  }, [pendingQuery, runHomeQuery, selectedClassId, students]);

  const handleModeChange = (mode: InputMode) => {
    if (mode === inputMode) return;
    stream.cancel();
    recorder.cancel();
    setInputMode(mode);
  };
  const handlePurposeChange = (purpose: CapturePurpose) => {
    if (purpose === capturePurpose) return;
    if (saving || pending) return;
    stream.cancel();
    recorder.cancel();
    queryGenRef.current += 1;
    setPendingQuery(null);
    setCapturePurpose(purpose);
  };
  const handleClassChange = (classId: string) => {
    if (saving) return;
    if (pending) abortPrepareJobs(pending.voiceSessionId);
    setSelectedClassId(classId);
    setPendingConfirmations((current) => {
      const first = current[0];
      if (!first) return current;
      return [
        {
          ...first,
          draft: null,
          prepareError: null,
          preparing: false,
        },
        ...current.slice(1),
      ];
    });
  };

  const classSelectionLocked = saving;

  const handleSave = async (values: ConfirmationCardValues) => {
    if (!pending) return;
    const savingConfirmation = pending;
    abortPrepareJobs(savingConfirmation.voiceSessionId);
    setSaving(true);
    try {
      await api.createRecord({
        studentIds: [values.studentId],
        type: values.type,
        occurredAt: values.occurredAt,
        title: values.title,
        summary: values.summary,
        details: values.details || undefined,
        involvedPeople: values.involvedPeople,
        teacherAction: values.teacherAction || undefined,
        followUp: values.followUp || undefined,
        source: "voice",
        rawTranscript: savingConfirmation.rawTranscript,
        normalizedText: values.normalizedText,
        aiStructuredJson: {
          intent: savingConfirmation.draft?.intent ?? "clarify",
          confidence: savingConfirmation.draft?.confidence ?? 0,
        },
        voiceSessionId: savingConfirmation.voiceSessionId,
      });
      addBubble(`已保存：${values.title}`, "voice");
      setPendingConfirmations((current) =>
        current.filter(
          (item) => item.voiceSessionId !== savingConfirmation.voiceSessionId,
        ),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    if (!pending || saving) return;
    abortPrepareJobs(pending.voiceSessionId);
    setPendingConfirmations((current) =>
      current.filter((item) => item.voiceSessionId !== pending.voiceSessionId),
    );
  };

  const openHomeQueryCitation = async (recordId: string) => {
    const studentId = pendingQuery?.studentId;
    if (!studentId) return;
    setPendingQuery((current) =>
      current
        ? {
            ...current,
            citationLoading: true,
            citationRecord: null,
            citationNotice: "",
          }
        : current,
    );
    try {
      const record = await api.getRecordById(recordId, studentId);
      setPendingQuery((current) =>
        current
          ? {
              ...current,
              citationLoading: false,
              citationRecord: record,
              citationNotice: "已加载引用记录详情。",
            }
          : current,
      );
    } catch {
      setPendingQuery((current) =>
        current
          ? {
              ...current,
              citationLoading: false,
              citationNotice:
                "引用记录已删除、越权或不属于当前学生，当前不可用。",
            }
          : current,
      );
    }
  };

  const purposeLocked = saving || Boolean(pending);
  const queryPickerStudents =
    pendingQuery && pendingQuery.matches.length > 1
      ? students.filter((item) =>
          pendingQuery.matches.some((match) => match.studentId === item.id),
        )
      : students;
  const isQuery = capturePurpose === "query";

  const { state } = stream;
  const displayTranscript =
    stream.partialTranscript ||
    stream.finalTranscript ||
    recorder.transcript;
  const voiceBlocked = asrMock && !feedbackMode;


  return (
    <main className="home-page page-layout">
      <header className="page-header home-header">
        <div>
          <p className="page-eyebrow">{isQuery ? "快速查询" : "快速记录"}</p>
          <h1>{isQuery ? "今天想查谁？" : "今天想记下什么？"}</h1>
          <p>
            {isQuery
              ? "说出学生姓名，查询近 30 天已确认记录。不会写入档案。"
              : "用语音或文字记下学生动态，稍后再整理归档。"}
          </p>
        </div>
        <div className="home-header-controls">
          <div className="purpose-switch" role="radiogroup" aria-label="语音用途">
            <button
              type="button"
              role="radio"
              aria-checked={!isQuery}
              disabled={purposeLocked}
              className={
                !isQuery
                  ? "purpose-switch__item purpose-switch__item--record purpose-switch__item--active"
                  : "purpose-switch__item purpose-switch__item--record"
              }
              onClick={() => handlePurposeChange("record")}
            >
              记录
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={isQuery}
              disabled={purposeLocked}
              className={
                isQuery
                  ? "purpose-switch__item purpose-switch__item--query purpose-switch__item--active"
                  : "purpose-switch__item purpose-switch__item--query"
              }
              onClick={() => handlePurposeChange("query")}
            >
              查询
            </button>
          </div>
          <div className="input-mode-switch" role="tablist" aria-label="输入方式">
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === "voice"}
              className={
                inputMode === "voice"
                  ? "input-mode-switch__item input-mode-switch__item--active"
                  : "input-mode-switch__item"
              }
              onClick={() => handleModeChange("voice")}
            >
              语音
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === "text"}
              className={
                inputMode === "text"
                  ? "input-mode-switch__item input-mode-switch__item--active"
                  : "input-mode-switch__item"
              }
              onClick={() => handleModeChange("text")}
            >
              文字
            </button>
          </div>
        </div>
      </header>

      {classes.length > 1 && (
        <section className="home-class-bar" aria-label="当前班级">
          <label>
            <span>班级</span>
            <select
              value={selectedClassId}
              onChange={(event) => handleClassChange(event.target.value)}
              disabled={classSelectionLocked}
            >
              <option value="">请选择班级</option>
              {classes.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        </section>
      )}

      {classLoadError && (
        <div className="page-alert" role="alert">
          {classLoadError}
        </div>
      )}

      {voiceBlocked && (
        <div className="page-alert" role="alert">
          当前语音识别为模拟服务。正式记录不可用，请在设置开启试用反馈模式，或接入真实识别。
        </div>
      )}

      {classes.length === 0 && !classLoadError && (
        <div className="page-alert" role="status">
          {isQuery
            ? "尚未创建班级。查询前请先建立班级和学生。"
            : "尚未创建班级。可先录音，确认写入前请先建立班级和学生。"}
        </div>
      )}

      <section
        className="capture-workspace"
        aria-label={inputMode === "voice" ? "语音输入" : "文字输入"}
      >
        {inputMode === "voice" ? (
          <div className="voice-capture-panel">
            <div className="voice-status">
              {(state === "recording" || state === "stopping") && (
                <>
                  <Waveform active={state === "recording"} />
                  <LiveTranscript text={displayTranscript} />
                </>
              )}
              {state === "connecting" && (
                <p>
                  {stream.reconnectAttempt > 0
                    ? `连接断开，正在重连（第 ${stream.reconnectAttempt} 次）...`
                    : "正在连接识别服务..."}
                </p>
              )}
              {state === "permission_denied" && (
                <p className="voice-error">
                  {displayTranscript ||
                    "无法使用麦克风，请检查浏览器权限后重试。"}
                </p>
              )}
              {state === "requesting_permission" && (
                <p>正在请求麦克风权限...</p>
              )}
              {state === "idle" && !displayTranscript && (
                <p>
                  {voiceBlocked
                    ? "模拟识别已停用。开启试用反馈模式后可继续用 mock。"
                    : isQuery
                      ? "先选查询，再点击或按住说话。转写后只查询、不写入。"
                      : "点击开始说话，再次点击结束；也可以按住说话、松开结束。"}
                </p>
              )}
              {state === "transcribing_done" && (
                <p className="voice-status__uploading">
                  {pendingQuery?.loading
                    ? "正在查询近况..."
                    : pending?.preparing
                      ? "正在准备确认..."
                      : displayTranscript}
                </p>
              )}
              {state === "pending_retry" && (
                <p className="voice-error">
                  {displayTranscript ||
                    "识别服务暂不可用，已保留录音，将通过备用通道上传。"}
                </p>
              )}
              {state === "asr_error" && (
                <p className="voice-error">识别失败，请再试一次。</p>
              )}
            </div>

            <VoiceButton
              state={state}
              purpose={capturePurpose}
              disabled={voiceBlocked}
              onPressStart={() => {
                if (voiceBlocked) return;
                sessionPurposeRef.current = capturePurpose;
                void stream.start();
              }}
              onPressEnd={stream.stop}
              onCancel={stream.cancel}
            />
          </div>
        ) : (
          <TextInputPanel
            purpose={capturePurpose}
            onSubmit={(text) => {
              if (homeCaptureAction(capturePurpose) === "query") {
                beginHomeQuery(text, "text", null);
                return;
              }
              addBubble(text, "text");
            }}
          />
        )}
      </section>

      <UploadQueue
        refreshKey={uploadQueueVersion}
        onUploaded={(text, voiceSessionId, simulated) => {
          handleVoiceCompleted(text, voiceSessionId, simulated, "record");
          setUploadQueueVersion((version) => version + 1);
        }}
      />

      <section className="recent-section" aria-labelledby="recent-title">
        <div className="recent-section__heading">
          <div>
            <h2 id="recent-title">本次记录</h2>
            <p>这里只展示当前页面中的临时内容。</p>
          </div>
          <button
            className="text-button"
            type="button"
            onClick={onOpenStudents}
          >
            管理学生
          </button>
        </div>

        {bubbles.length === 0 ? (
          <div className="home-empty-state">
            <strong>还没有记录</strong>
            <p>选择一种输入方式，开始记录今天的学生动态。</p>
          </div>
        ) : (
          <div className="bubble-list">
            {bubbles.map((bubble) => (
              <article key={bubble.id} className="bubble">
                <span className="bubble-source">
                  {bubble.source === "voice" ? "语音" : "文字"}
                </span>
                <p className="bubble-text">{bubble.text}</p>
                <time className="bubble-time">{bubble.time}</time>
              </article>
            ))}
          </div>
        )}
      </section>

      {pendingQuery && (
        <section className="home-query-panel" aria-labelledby="home-query-title">
          <header>
            <div>
              <p className="page-eyebrow">只读查询</p>
              <h2 id="home-query-title">近况查询</h2>
            </div>
            <button
              className="text-button"
              type="button"
              onClick={() => {
                queryGenRef.current += 1;
                setPendingQuery(null);
              }}
            >
              关闭
            </button>
          </header>
          <p className="home-query-panel__transcript">{pendingQuery.transcript}</p>
          <p className="home-query-panel__hint">查询近 30 天已确认记录，不会写入学生档案。</p>
          {pendingQuery.matches.length !== 1 && (
            <label className="home-query-panel__student">
              <span>学生</span>
              <select
                value={pendingQuery.studentId}
                disabled={pendingQuery.loading || !selectedClassId}
                onChange={(event) => {
                  const studentId = event.target.value;
                  if (!studentId) return;
                  const gen = ++queryGenRef.current;
                  void runHomeQuery(studentId, gen);
                }}
              >
                <option value="">请选择学生</option>
                {queryPickerStudents.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {pendingQuery.matches.length === 1 && (
            <p>学生：{pendingQuery.matches[0]?.name}</p>
          )}
          {pendingQuery.loading && (
            <p className="query-muted" role="status">
              正在查询近况...
            </p>
          )}
          {pendingQuery.error && (
            <div className="form-error" role="alert">
              {pendingQuery.error}
            </div>
          )}
          {pendingQuery.citationLoading && (
            <div className="query-muted" role="status">
              正在加载引用记录...
            </div>
          )}
          {pendingQuery.citationNotice && (
            <div className="form-error" role="alert">
              {pendingQuery.citationNotice}
            </div>
          )}
          {pendingQuery.citationRecord && (
            <div className="query-citation-detail">
              <strong>{pendingQuery.citationRecord.title}</strong>
              <p>{pendingQuery.citationRecord.summary}</p>
              <small>
                recordId：{pendingQuery.citationRecord.id} · {pendingQuery.citationRecord.type}
              </small>
            </div>
          )}
          {pendingQuery.result && (
            <SituationResultView
              result={pendingQuery.result}
              onOpen={(recordId) => {
                void openHomeQueryCitation(recordId);
              }}
            />
          )}
        </section>
      )}

      {pending && (
        <ConfirmationCard
          key={`${pending.voiceSessionId}:${selectedClassId}`}
          classes={classes}
          selectedClassId={selectedClassId}
          students={students}
          draft={pending.draft}
          rawTranscript={pending.rawTranscript}
          prepareError={pending.prepareError}
          preparing={pending.preparing}
          saving={saving}
          simulated={pending.simulated}
          onClassChange={handleClassChange}
          onSave={handleSave}
          onCancel={handleCancel}
        />
      )}
    </main>
  );
}
