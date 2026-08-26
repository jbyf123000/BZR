import { useCallback, useEffect, useRef, useState } from "react";
import type { Class, ConfirmationDraft, Student } from "@bzr/shared";
import type { InputMode } from "../../lib/preferences";
import { api, ApiClientError } from "../../lib/api";
import {
  ConfirmationCard,
  type ConfirmationCardValues,
} from "../confirmation/ConfirmationCard";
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
  const preparationInFlightRef = useRef(new Set<string>());
  const knownVoiceSessionIdsRef = useRef(new Set<string>());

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

  const pending = pendingConfirmations[0] ?? null;

  const handleVoiceCompleted = useCallback(
    (rawTranscript: string, voiceSessionId: string, simulated = false) => {
      if (
        !rawTranscript.trim() ||
        !voiceSessionId ||
        knownVoiceSessionIdsRef.current.has(voiceSessionId)
      ) {
        return;
      }
      knownVoiceSessionIdsRef.current.add(voiceSessionId);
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
    [classesLoaded, selectedClassId],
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

  useEffect(() => {
    if (
      !classesLoaded ||
      !selectedClassId ||
      !pending ||
      pending.awaitingClassSelection ||
      pending.preparing ||
      pending.draft ||
      pending.prepareError ||
      preparationInFlightRef.current.has(pending.voiceSessionId)
    ) {
      return;
    }

    const { rawTranscript, voiceSessionId } = pending;
    if (textModelMock && !feedbackMode) {
      setPendingConfirmations((current) =>
        current.map((item) =>
          item.voiceSessionId === voiceSessionId
            ? {
                ...item,
                prepareError: "当前为模拟整理，仅试用反馈模式可用。请手动填写后保存。",
                preparing: false,
              }
            : item,
        ),
      );
      return;
    }

    preparationInFlightRef.current.add(voiceSessionId);
    setPendingConfirmations((current) => {
      const first = current[0];
      if (!first || first.voiceSessionId !== voiceSessionId || first.preparing) {
        return current;
      }
      return [{ ...first, preparing: true }, ...current.slice(1)];
    });

    void (async () => {
      try {
        const draft = await api.prepareConfirmation({
          classId: selectedClassId,
          voiceSessionId,
          finalTranscript: rawTranscript,
        });
        setPendingConfirmations((current) =>
          current.map((item) =>
            item.voiceSessionId === voiceSessionId
              ? { ...item, draft, prepareError: null, preparing: false }
              : item,
          ),
        );
      } catch (error) {
        const prepareError =
          error instanceof ApiClientError
            ? error.message
            : "整理失败，请手动填写后保存。";
        setPendingConfirmations((current) =>
          current.map((item) =>
            item.voiceSessionId === voiceSessionId
              ? { ...item, prepareError, preparing: false }
              : item,
          ),
        );
      } finally {
        preparationInFlightRef.current.delete(voiceSessionId);
      }
    })();
  }, [classesLoaded, feedbackMode, pending, selectedClassId, textModelMock]);

  const handleModeChange = (mode: InputMode) => {
    if (mode === inputMode) return;
    stream.cancel();
    recorder.cancel();
    setInputMode(mode);
  };

  const handleClassChange = (classId: string) => {
    if (
      pending &&
      (pending.preparing ||
        saving ||
        pending.draft ||
        (selectedClassId !== "" && pending.prepareError !== null))
    ) {
      return;
    }
    setSelectedClassId(classId);
  };

  const classSelectionLocked = Boolean(
    pending &&
      (pending.preparing ||
        saving ||
        pending.draft ||
        (selectedClassId !== "" && pending.prepareError !== null)),
  );

  const handleSave = async (values: ConfirmationCardValues) => {
    if (!pending) return;
    const savingConfirmation = pending;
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
    setPendingConfirmations((current) =>
      current.filter((item) => item.voiceSessionId !== pending.voiceSessionId),
    );
  };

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
          <p className="page-eyebrow">快速记录</p>
          <h1>今天想记下什么？</h1>
          <p>用语音或文字记下学生动态，稍后再整理归档。</p>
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
          尚未创建班级。可先录音，确认写入前请先建立班级和学生。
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
                    : "点击开始说话，再次点击结束；也可以按住说话、松开结束。"}
                </p>
              )}
              {state === "transcribing_done" && (
                <p className="voice-status__uploading">
                  {pending?.preparing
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
              disabled={voiceBlocked}
              onPressStart={() => {
                if (voiceBlocked) return;
                void stream.start();
              }}
              onPressEnd={stream.stop}
              onCancel={stream.cancel}
            />
          </div>
        ) : (
          <TextInputPanel onSubmit={(text) => addBubble(text, "text")} />
        )}
      </section>

      <UploadQueue
        refreshKey={uploadQueueVersion}
        onUploaded={(text, voiceSessionId, simulated) => {
          handleVoiceCompleted(text, voiceSessionId, simulated);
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

      {pending && (
        <ConfirmationCard
          key={`${pending.voiceSessionId}:${pending.draft ? "ready" : "prep"}:${pending.prepareError ?? ""}`}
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
