import { useState, type ReactNode } from "react";
import { useColorTheme } from "../lib/theme";
import "./AppShell.css";

export type AppPage = "home" | "chat" | "admin" | "students" | "settings";

const SIDEBAR_COLLAPSED_KEY = "bzr.sidebar.collapsed";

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
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [colorTheme, setColorTheme] = useColorTheme();

  return (
    <div
      className={`app-shell${sidebarCollapsed ? " app-shell--sidebar-collapsed" : ""}`}
    >
      <aside className="app-sidebar" id="app-sidebar">
        <div className="app-brand">
          <span className="app-brand__mark" aria-hidden="true">
            记
          </span>
          <span className="app-brand__name">班级记忆</span>
        </div>

        <Navigation activePage={activePage} onNavigate={onNavigate} />

        <div className="app-sidebar__footer">
          <button
            type="button"
            className="app-sidebar__toggle"
            aria-pressed={colorTheme === "dark"}
            aria-label={colorTheme === "dark" ? "切换浅色模式" : "切换深色模式"}
            onClick={() =>
              setColorTheme(colorTheme === "dark" ? "light" : "dark")
            }
          >
            <span className="app-nav-item__symbol" aria-hidden="true">
              {colorTheme === "dark" ? "☀" : "☾"}
            </span>
            <span className="app-nav-item__label">
              {colorTheme === "dark" ? "浅色模式" : "深色模式"}
            </span>
          </button>
          <button
            type="button"
            className="app-sidebar__toggle"
            aria-expanded={!sidebarCollapsed}
            aria-controls="app-sidebar"
            aria-label={sidebarCollapsed ? "展开导航" : "收起导航"}
            onClick={() => {
              setSidebarCollapsed((current) => {
                const next = !current;
                try {
                  window.localStorage.setItem(
                    SIDEBAR_COLLAPSED_KEY,
                    next ? "1" : "0",
                  );
                } catch {
                  /* ignore quota / private mode */
                }
                return next;
              });
            }}
          >
            <span className="app-nav-item__symbol" aria-hidden="true">
              {sidebarCollapsed ? "»" : "«"}
            </span>
            <span className="app-nav-item__label">收起</span>
          </button>
        </div>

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
          <span className="app-nav-item__label">{item.label}</span>
        </button>
      ))}
    </div>
  );
}
