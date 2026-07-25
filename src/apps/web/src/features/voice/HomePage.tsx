import { useCallback, useEffect, useState } from "react";
import type { InputMode } from "../../lib/preferences";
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

export function HomePage({
  defaultInputMode,
  onOpenStudents,
}: {
  defaultInputMode: InputMode;
  onOpenStudents: () => void;
}) {
  const [inputMode, setInputMode] = useState<InputMode>(defaultInputMode);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);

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

  // Phase 2 降级路径：保留原 useVoiceRecorder，提供 fallbackSaveAndUpload
  const recorder = useVoiceRecorder({
    onUploaded: (text) => addBubble(text, "voice"),
  });

  // Phase 3 流式优先：final 直接产生气泡；失败时回退到 Phase 2 上传路径
  const stream = useVoiceStream({
    onFinal: (text) => {
      addBubble(text, "voice");
    },
    onFallbackToUpload: (blob, mimeType, durationMs, clientSessionId) => {
      void recorder.fallbackSaveAndUpload(blob, mimeType, durationMs, clientSessionId);
    },
  });

  // 应用启动时静默恢复待上传项（不加气泡）
  useEffect(() => {
    void retryPendingUploads();
  }, []);

  const handleModeChange = (mode: InputMode) => {
    if (mode === inputMode) return;
    stream.cancel();
    recorder.cancel();
    setInputMode(mode);
  };

  const { state } = stream;
  // 流式未启动但降级触发时，recorder 的 transcript 也需要展示
  const displayTranscript =
    stream.partialTranscript ||
    stream.finalTranscript ||
    recorder.transcript;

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
                  {displayTranscript || "无法使用麦克风，请检查浏览器权限后重试。"}
                </p>
              )}
              {state === "requesting_permission" && <p>正在请求麦克风权限...</p>}
              {state === "idle" && !displayTranscript && (
                <p>按住按钮开始说话，松开后完成本次记录。</p>
              )}
              {state === "transcribing_done" && (
                <p className="voice-status__uploading">{displayTranscript}</p>
              )}
              {state === "pending_retry" && (
                <p className="voice-error">
                  {displayTranscript || "识别服务暂不可用，已保留录音，将通过备用通道上传。"}
                </p>
              )}
            </div>

            <VoiceButton
              state={state}
              onPressStart={() => void stream.start()}
              onPressEnd={stream.stop}
              onCancel={stream.cancel}
            />
          </div>
        ) : (
          <TextInputPanel onSubmit={(text) => addBubble(text, "text")} />
        )}
      </section>

      <UploadQueue onUploaded={(text) => addBubble(text, "voice")} />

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
