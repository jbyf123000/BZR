import type { InputMode } from "../../lib/preferences";
import "./SettingsPage.css";

export function SettingsPage({
  defaultInputMode,
  onDefaultInputModeChange,
}: {
  defaultInputMode: InputMode;
  onDefaultInputModeChange: (mode: InputMode) => void;
}) {
  return (
    <main className="settings-page page-layout">
      <header className="page-header">
        <div>
          <p className="page-eyebrow">个人偏好</p>
          <h1>设置</h1>
          <p>调整首页的默认记录方式。</p>
        </div>
      </header>

      <section className="settings-section" aria-labelledby="input-setting-title">
        <div className="settings-section__heading">
          <div>
            <h2 id="input-setting-title">默认输入方式</h2>
            <p>进入记录页时优先打开所选面板，仍可随时切换。</p>
          </div>
          <span className="setting-status">自动保存</span>
        </div>

        <div className="setting-options" role="radiogroup" aria-label="默认输入方式">
          <label className={defaultInputMode === "voice" ? "setting-option setting-option--selected" : "setting-option"}>
            <input
              type="radio"
              name="default-input-mode"
              value="voice"
              checked={defaultInputMode === "voice"}
              onChange={() => onDefaultInputModeChange("voice")}
            />
            <span className="setting-option__symbol" aria-hidden="true">声</span>
            <span>
              <strong>语音输入</strong>
              <small>进入首页后显示按住说话按钮</small>
            </span>
          </label>

          <label className={defaultInputMode === "text" ? "setting-option setting-option--selected" : "setting-option"}>
            <input
              type="radio"
              name="default-input-mode"
              value="text"
              checked={defaultInputMode === "text"}
              onChange={() => onDefaultInputModeChange("text")}
            />
            <span className="setting-option__symbol" aria-hidden="true">文</span>
            <span>
              <strong>文字输入</strong>
              <small>进入首页后直接聚焦文字记录框</small>
            </span>
          </label>
        </div>
      </section>

      <section className="settings-note">
        <h2>隐私说明</h2>
        <p>输入偏好只保存在当前浏览器，不包含密码、学生资料或录音内容。</p>
      </section>
    </main>
  );
}
