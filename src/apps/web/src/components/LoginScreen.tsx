import { useState, type FormEvent } from "react";
import { api } from "../lib/api";
import "./LoginScreen.css";

export function LoginScreen({
  onSignedIn,
  reason,
}: {
  onSignedIn: (displayName: string) => void;
  reason?: "expired";
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password || submitting) return;

    setSubmitting(true);
    setError("");
    try {
      const result = await api.login(password);
      onSignedIn(result.user.displayName);
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : "登录失败。",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const isExpired = reason === "expired";

  return (
    <main className="login-screen">
      <section className="login-panel" aria-labelledby="login-title">
        <div className="login-brand">
          <span className="login-brand__mark" aria-hidden="true">记</span>
          <span>班级记忆</span>
        </div>
        <h1 id="login-title">{isExpired ? "会话已过期" : "登录工作台"}</h1>
        <p>
          {isExpired
            ? "请重新登录以继续，未提交的内容会保留。"
            : "使用本机配置的管理密码继续。"}
        </p>

        <form onSubmit={(event) => void handleSubmit(event)}>
          <label htmlFor="login-password">管理密码</label>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoFocus
          />
          {error && <div className="form-error">{error}</div>}
          <button
            className="primary-button login-submit"
            type="submit"
            disabled={!password || submitting}
          >
            {submitting ? "正在登录..." : "重新登录"}
          </button>
        </form>
      </section>
    </main>
  );
}
