import { useCallback, useEffect, useRef, useState } from "react";
import type { InputMode } from "../../lib/preferences";
import { LiveTranscript } from "./LiveTranscript";
import { TextInputPanel } from "./TextInputPanel";
import type { VoiceRecorderState } from "./types";
import { VoiceButton } from "./VoiceButton";
import { Waveform } from "./Waveform";
import "./HomePage.css";

interface Bubble {
  id: number;
  text: string;
  time: string;
  source: InputMode;
}

export function HomePage({
  defaultInputMode,
  onOpenStudents,
}: {
  defaultInputMode: InputMode;
  onOpenStudents: () => void;
}) {
  const [inputMode, setInputMode] = useState<InputMode>(defaultInputMode);
  const [state, setState] = useState<VoiceRecorderState>("idle");
  const [transcript, setTranscript] = useState("");
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const cancelledRef = useRef(false);
  const releaseRequestedRef = useRef(false);

  useEffect(() => {
    return () => {
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.onstop = null;
        recorder.stop();
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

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

  const handlePressStart = useCallback(async () => {
    if (state !== "idle" && state !== "permission_denied") return;

    setState("requesting_permission");
    cancelledRef.current = false;
    releaseRequestedRef.current = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (cancelledRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        setState("idle");
        return;
      }
      const mediaRecorder = new MediaRecorder(stream);
      streamRef.current = stream;
      mediaRecorderRef.current = mediaRecorder;
      chunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };

      mediaRecorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        mediaRecorderRef.current = null;

        if (cancelledRef.current) {
          chunksRef.current = [];
          setTranscript("");
          setState("idle");
          return;
        }

        const text = "（模拟转写）老师刚才说的话会在这里显示。";
        setTranscript(text);
        addBubble(text, "voice");
        setState("transcribing_done");
      };

      mediaRecorder.start(100);
      if (releaseRequestedRef.current) {
        setState("stopping");
        mediaRecorder.stop();
      } else {
        setState("recording");
      }
    } catch {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setState("permission_denied");
    }
  }, [addBubble, state]);

  const handlePressEnd = useCallback(() => {
    if (state === "requesting_permission") {
      releaseRequestedRef.current = true;
      return;
    }
    if (state !== "recording") return;
    setState("stopping");
    mediaRecorderRef.current?.stop();
  }, [state]);

  const handleCancel = useCallback(() => {
    cancelledRef.current = true;
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    chunksRef.current = [];
    setTranscript("");
    setState("idle");
  }, []);

  const handleModeChange = (mode: InputMode) => {
    if (mode === inputMode) return;
    handleCancel();
    setInputMode(mode);
  };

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
            className={inputMode === "voice" ? "input-mode-switch__item input-mode-switch__item--active" : "input-mode-switch__item"}
            onClick={() => handleModeChange("voice")}
          >
            语音
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={inputMode === "text"}
            className={inputMode === "text" ? "input-mode-switch__item input-mode-switch__item--active" : "input-mode-switch__item"}
            onClick={() => handleModeChange("text")}
          >
            文字
          </button>
        </div>
      </header>

      <section className="capture-workspace" aria-label={inputMode === "voice" ? "语音输入" : "文字输入"}>
        {inputMode === "voice" ? (
          <div className="voice-capture-panel">
            <div className="voice-status">
              {(state === "recording" || state === "stopping") && (
                <>
                  <Waveform active={state === "recording"} />
                  <LiveTranscript text={transcript} />
                </>
              )}
              {state === "permission_denied" && (
                <p className="voice-error">无法使用麦克风，请检查浏览器权限后重试。</p>
              )}
              {state === "requesting_permission" && <p>正在请求麦克风权限...</p>}
              {state === "idle" && <p>按住按钮开始说话，松开后完成本次记录。</p>}
            </div>

            <VoiceButton
              state={state}
              onPressStart={handlePressStart}
              onPressEnd={handlePressEnd}
              onCancel={handleCancel}
            />

            {state === "transcribing_done" && (
              <div className="voice-result">
                <span>已识别</span>
                <p>{transcript}</p>
                <button className="text-button" type="button" onClick={() => { setState("idle"); setTranscript(""); }}>
                  完成
                </button>
              </div>
            )}
          </div>
        ) : (
          <TextInputPanel onSubmit={(text) => addBubble(text, "text")} />
        )}
      </section>

      <section className="recent-section" aria-labelledby="recent-title">
        <div className="recent-section__heading">
          <div>
            <h2 id="recent-title">本次记录</h2>
            <p>这里只展示当前页面中的临时内容。</p>
          </div>
          <button className="text-button" type="button" onClick={onOpenStudents}>管理学生</button>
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
                <span className="bubble-source">{bubble.source === "voice" ? "语音" : "文字"}</span>
                <p className="bubble-text">{bubble.text}</p>
                <time className="bubble-time">{bubble.time}</time>
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
