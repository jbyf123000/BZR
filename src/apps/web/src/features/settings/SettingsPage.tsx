import { useEffect, useState } from "react";
import type { BackupStatus, DiagnosticSummary } from "@bzr/shared";
import type { InputMode, ServiceHealth } from "../../lib/preferences";
import { useColorTheme } from "../../lib/theme";
import { api } from "../../lib/api";
import "./SettingsPage.css";

export function SettingsPage({
  defaultInputMode,
  onDefaultInputModeChange,
  feedbackMode,
  onFeedbackModeChange,
  health,
}: {
  defaultInputMode: InputMode;
  onDefaultInputModeChange: (mode: InputMode) => void;
  feedbackMode: boolean;
  onFeedbackModeChange: (enabled: boolean) => void;
  health: ServiceHealth | null;
}) {
  const [colorTheme, setColorTheme] = useColorTheme();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [exportMeta, setExportMeta] = useState("");
  const [backup, setBackup] = useState<BackupStatus | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [backupError, setBackupError] = useState("");
  const [diagnostics, setDiagnostics] = useState<DiagnosticSummary | null>(null);

  const loadBackup = async () => {
    try {
      setBackup(await api.getBackupStatus());
      setBackupError("");
    } catch (requestError) {
      setBackupError(requestError instanceof Error ? requestError.message : "备份状态加载失败。");
    }
    try {
      setDiagnostics(await api.getDiagnosticSummary());
    } catch {
      setDiagnostics(null);
    }
  };

  useEffect(() => {
    void loadBackup();
  }, []);

  const downloadExport = async () => {
    setExporting(true);
    setExportError("");
    setExportMeta("");
    try {
      const payload = await api.exportAll();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `bzr-export-${payload.generatedAt.slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setExportMeta(`已下载 schemaVersion ${payload.schemaVersion} · ${payload.generatedAt}。JSON 不含音频文件。`);
    } catch (requestError) {
      setExportError(requestError instanceof Error ? requestError.message : "导出失败。");
    } finally {
      setExporting(false);
    }
  };

  const runBackup = async () => {
    setBackingUp(true);
    setBackupError("");
    try {
      await api.createBackup();
      await loadBackup();
    } catch (requestError) {
      setBackupError(requestError instanceof Error ? requestError.message : "备份失败。");
    } finally {
      setBackingUp(false);
    }
  };

  return (
    <main className="settings-page page-layout">
      <header className="page-header">
        <div>
          <p className="page-eyebrow">个人偏好</p>
          <h1>设置</h1>
          <p>调整首页的默认记录方式。</p>
        </div>
      </header>

      <section className="settings-section" aria-labelledby="theme-setting-title">
        <div className="settings-section__heading">
          <div>
            <h2 id="theme-setting-title">外观</h2>
            <p>只改界面颜色，不影响记录、对话和模型设置。</p>
          </div>
          <span className="setting-status">自动保存</span>
        </div>
        <div className="setting-options" role="radiogroup" aria-label="外观">
          <label
            className={
              colorTheme === "light"
                ? "setting-option setting-option--selected"
                : "setting-option"
            }
          >
            <input
              type="radio"
              name="color-theme"
              value="light"
              checked={colorTheme === "light"}
              onChange={() => setColorTheme("light")}
            />
            <span className="setting-option__symbol" aria-hidden="true">
              ☀
            </span>
            <span>
              <strong>浅色模式</strong>
              <small>浅底深字，适合白天使用</small>
            </span>
          </label>
          <label
            className={
              colorTheme === "dark"
                ? "setting-option setting-option--selected"
                : "setting-option"
            }
          >
            <input
              type="radio"
              name="color-theme"
              value="dark"
              checked={colorTheme === "dark"}
              onChange={() => setColorTheme("dark")}
            />
            <span className="setting-option__symbol" aria-hidden="true">
              ☾
            </span>
            <span>
              <strong>深色模式</strong>
              <small>深底浅字，适合弱光环境</small>
            </span>
          </label>
        </div>
      </section>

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

      <section className="settings-section" aria-labelledby="feedback-setting-title">
        <div className="settings-section__heading">
          <div>
            <h2 id="feedback-setting-title">试用反馈模式</h2>
            <p>仅此模式允许模拟识别和模拟整理，页面会持续提示。正式记录请关闭并使用真实服务。</p>
          </div>
          <span className="setting-status">
            {health
              ? `识别 ${health.asr === "volcano" ? "真实" : "模拟"} · 整理 ${health.textModel === "doubao" ? "真实" : "模拟"}`
              : "服务状态未知"}
          </span>
        </div>
        <div className="setting-options" role="radiogroup" aria-label="试用反馈模式">
          <label className={feedbackMode ? "setting-option setting-option--selected" : "setting-option"}>
            <input
              type="radio"
              name="feedback-mode"
              value="on"
              checked={feedbackMode}
              onChange={() => onFeedbackModeChange(true)}
            />
            <span className="setting-option__symbol" aria-hidden="true">试</span>
            <span>
              <strong>开启</strong>
              <small>允许 mock，页面提示当前为模拟结果</small>
            </span>
          </label>
          <label className={!feedbackMode ? "setting-option setting-option--selected" : "setting-option"}>
            <input
              type="radio"
              name="feedback-mode"
              value="off"
              checked={!feedbackMode}
              onChange={() => onFeedbackModeChange(false)}
            />
            <span className="setting-option__symbol" aria-hidden="true">正</span>
            <span>
              <strong>关闭</strong>
              <small>正式记录，模拟识别和模拟整理不可用</small>
            </span>
          </label>
        </div>
      </section>

      <section className="settings-section settings-section--export" aria-labelledby="export-setting-title">
        <div className="settings-section__heading">
          <div>
            <h2 id="export-setting-title">数据导出</h2>
            <p>下载当前账号下的业务 JSON。不含音频文件，也不会改写在线数据。</p>
          </div>
        </div>
        <button className="primary-button" type="button" disabled={exporting} onClick={() => void downloadExport()}>
          {exporting ? "导出中..." : "导出全部数据"}
        </button>
        {exportError && <div className="form-error" role="alert">{exportError}</div>}
        {exportMeta && <p className="settings-export-meta">{exportMeta}</p>}
      </section>

      <section className="settings-section settings-section--export" aria-labelledby="backup-setting-title">
        <div className="settings-section__heading">
          <div>
            <h2 id="backup-setting-title">数据备份</h2>
            <p>一致性备份写入私有目录，不含把备份暴露为网址。恢复只能在隔离目录演练。</p>
          </div>
          <span className="setting-status">{backup?.stale === false ? "备份较新" : "需要备份"}</span>
        </div>
        <p className="settings-export-meta">
          {backup?.lastBackupAt
            ? `最近备份 ${backup.lastBackupId} · ${backup.lastBackupAt}（共 ${backup.backupCount} 份）`
            : "尚无备份。"}
        </p>
        <button className="primary-button" type="button" disabled={backingUp} onClick={() => void runBackup()}>
          {backingUp ? "备份中..." : "立即备份"}
        </button>
        {backupError && <div className="form-error" role="alert">{backupError}</div>}
      </section>

      <section className="settings-section settings-section--export" aria-labelledby="diag-setting-title">
        <div className="settings-section__heading">
          <div>
            <h2 id="diag-setting-title">最近问题</h2>
            <p>只显示错误码和阶段，不含转写、Cookie 或密钥。可用 <code>npm run query-logs --workspace apps/api -- --code CODE</code> 过滤日志。</p>
          </div>
        </div>
        <p className="settings-export-meta">
          {diagnostics
            ? `失败 ${diagnostics.errorCount} 次。${diagnostics.byCode.slice(0, 5).map((item) => `${item.code}×${item.count}`).join("，") || "暂无事件。"}`
            : "诊断摘要暂不可用。"}
        </p>
      </section>

      <section className="settings-note">
        <h2>隐私说明</h2>
        <p>输入偏好只保存在当前浏览器，不包含密码、学生资料或录音内容。导出和备份文件请保存在私有位置。</p>
      </section>
    </main>
  );
}
