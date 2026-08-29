import type { ReactNode } from "react";
import "./AppShell.css";

export type AppPage = "home" | "chat" | "admin" | "students" | "settings";

const navigation: Array<{
  id: AppPage;
  label: string;
  symbol: string;
}> = [
  { id: "home", label: "记录", symbol: "⌂" },
  { id: "chat", label: "对话", symbol: "聊" },
  { id: "students", label: "学生", symbol: "名" },
  { id: "settings", label: "设置", symbol: "⚙" },
];

export function AppShell({
  activePage,
  displayName,
  notice,
  children,
  onNavigate,
  onLogout,
}: {
  activePage: AppPage;
  displayName: string;
  notice?: { tone: "feedback" | "block"; text: string } | null;
  children: ReactNode;
  onNavigate: (page: AppPage) => void;
  onLogout: () => Promise<void>;
}) {
  return (
    <div className="app-shell">
      <aside className="app-sidebar">
        <div className="app-brand">
          <span className="app-brand__mark" aria-hidden="true">
            记
          </span>
          <span className="app-brand__name">班级记忆</span>
        </div>

        <Navigation activePage={activePage} onNavigate={onNavigate} />

        <div className="app-account">
          <div>
            <span className="app-account__label">当前用户</span>
            <strong>{displayName}</strong>
          </div>
          <button
            className="text-button"
            onClick={() => void onLogout()}
            type="button"
          >
            退出
          </button>
        </div>
      </aside>

      <div className="app-workspace">
        {notice && (
          <div
            className={`app-service-notice page-alert${notice.tone === "feedback" ? " page-alert--notice" : ""}`}
            role={notice.tone === "block" ? "alert" : "status"}
          >
            {notice.text}
          </div>
        )}
        {children}
      </div>

      <nav className="app-bottom-nav" aria-label="主要导航">
        <Navigation activePage={activePage} onNavigate={onNavigate} />
      </nav>
    </div>
  );
}

function Navigation({
  activePage,
  onNavigate,
}: {
  activePage: AppPage;
  onNavigate: (page: AppPage) => void;
}) {
  return (
    <div className="app-nav-list">
      {navigation.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`app-nav-item${activePage === item.id ? " app-nav-item--active" : ""}`}
          aria-current={activePage === item.id ? "page" : undefined}
          onClick={() => onNavigate(item.id)}
        >
          <span className="app-nav-item__symbol" aria-hidden="true">
            {item.symbol}
          </span>
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}
