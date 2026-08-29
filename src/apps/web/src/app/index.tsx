import { useCallback, useEffect, useState } from "react";
import type { Student } from "@bzr/shared";
import { AppShell, type AppPage } from "../components/AppShell";
import { AdminPage } from "../features/admin/AdminPage";
import { LoginScreen } from "../components/LoginScreen";
import { ChatPage } from "../features/chat/ChatPage";
import { SettingsPage } from "../features/settings/SettingsPage";
import { StudentManagementPage } from "../features/students/StudentManagementPage";
import { StudentProfilePage } from "../features/students/StudentProfilePage";
import { HomePage } from "../features/voice/HomePage";
import { api, ApiClientError, setAuthExpiredHandler } from "../lib/api";
import {
  getDefaultInputMode,
  getFeedbackMode,
  mockPageNotice,
  saveDefaultInputMode,
  saveFeedbackMode,
  type InputMode,
  type ServiceHealth,
} from "../lib/preferences";
import "./App.css";

type AuthState =
  | { status: "checking" }
  | { status: "signedOut" }
  | { status: "expired"; displayName: string }
  | { status: "unavailable"; message: string }
  | { status: "signedIn"; displayName: string };

export function App() {
  const [auth, setAuth] = useState<AuthState>({ status: "checking" });
  const [page, setPage] = useState<AppPage>(() => pageFromPath(window.location.pathname));
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [defaultInputMode, setDefaultInputMode] = useState<InputMode>(() =>
    getDefaultInputMode(),
  );
  const [feedbackMode, setFeedbackMode] = useState(() => getFeedbackMode());
  const [health, setHealth] = useState<ServiceHealth | null>(null);


  const checkSession = useCallback(async () => {
    setAuth({ status: "checking" });
    try {
      const result = await api.getMe();
      setAuth({ status: "signedIn", displayName: result.user.displayName });
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        setAuth({ status: "signedOut" });
        return;
      }
      setAuth({
        status: "unavailable",
        message: error instanceof Error ? error.message : "无法连接服务。",
      });
    }
  }, []);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  useEffect(() => {
    const handlePopState = () => setPage(pageFromPath(window.location.pathname));
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // 已登录状态下业务请求 401（会话过期）→ 切到 expired（保留 AppShell 挂载，覆盖登录层）
  useEffect(() => {
    if (auth.status === "signedIn") {
      setAuthExpiredHandler(() =>
        setAuth((prev) =>
          prev.status === "signedIn"
            ? { status: "expired", displayName: prev.displayName }
            : prev,
        ),
      );
    } else {
      setAuthExpiredHandler(null);
    }
    return () => setAuthExpiredHandler(null);
  }, [auth.status]);

  useEffect(() => {
    let active = true;
    void api
      .getHealth()
      .then((result) => {
        if (active) setHealth(result);
      })
      .catch(() => {
        if (active) setHealth(null);
      });
    return () => {
      active = false;
    };
  }, [auth.status]);

  const handleFeedbackModeChange = (enabled: boolean) => {
    setFeedbackMode(enabled);
    saveFeedbackMode(enabled);
  };

  const notice = health ? mockPageNotice(health, feedbackMode) : null;


  const handleModeChange = (mode: InputMode) => {
    setDefaultInputMode(mode);
    saveDefaultInputMode(mode);
  };

  if (auth.status === "checking") {
    return <StatusScreen title="正在连接" detail="正在确认登录状态..." />;
  }

  if (auth.status === "unavailable") {
    return (
      <StatusScreen
        title="服务暂时不可用"
        detail={auth.message}
        actionLabel="重新连接"
        onAction={() => void checkSession()}
      />
    );
  }

  if (auth.status === "signedOut") {
    return (
      <LoginScreen
        onSignedIn={(displayName) =>
          setAuth({ status: "signedIn", displayName })
        }
      />
    );
  }

  return (
    <>
      <AppShell
        activePage={page}
        displayName={auth.displayName}
        notice={notice}
        onNavigate={(next) => {
          setPage(next);
          setSelectedStudent(null);
          const nextPath = pathFromPage(next);
          if (window.location.pathname !== nextPath) {
            window.history.pushState({}, "", nextPath);
          }
        }}
        onLogout={async () => {
          try {
            await api.logout();
          } finally {
            setPage("home");
            if (window.location.pathname !== "/") {
              window.history.pushState({}, "", "/");
            }
            setAuth({ status: "signedOut" });
          }
        }}
      >
        {page === "admin" && (
          <AdminPage
            onOpenStudents={() => navigateTo("students", setPage, setSelectedStudent)}
          />
        )}
        {page === "home" && (
          <HomePage
            defaultInputMode={defaultInputMode}
            feedbackMode={feedbackMode}
            asrMock={health?.asr === "mock"}
            textModelMock={health?.textModel === "mock"}
            onOpenStudents={() => navigateTo("students", setPage, setSelectedStudent)}
          />
        )}
        {page === "chat" && (
          <ChatPage
            feedbackMode={feedbackMode}
            textModelMock={health?.textModel !== "doubao"}
          />
        )}
        {page === "students" &&
          (selectedStudent ? (
            <StudentProfilePage
              student={selectedStudent}
              feedbackMode={feedbackMode}
              textModelMock={health?.textModel === "mock"}
              onBack={() => setSelectedStudent(null)}
            />
          ) : (
            <StudentManagementPage
              onOpenStudent={(student) => setSelectedStudent(student)}
            />
          ))}
        {page === "settings" && (
          <SettingsPage
            defaultInputMode={defaultInputMode}
            onDefaultInputModeChange={handleModeChange}
            feedbackMode={feedbackMode}
            onFeedbackModeChange={handleFeedbackModeChange}
            health={health}
          />
        )}
      </AppShell>

      {auth.status === "expired" && (
        <div className="auth-expired-overlay" role="dialog" aria-modal="true">
          <LoginScreen
            reason="expired"
            onSignedIn={(displayName) =>
              setAuth({ status: "signedIn", displayName })
            }
          />
        </div>
      )}
    </>
  );
}

function pageFromPath(pathname: string): AppPage {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/admin") return "admin";
  if (path === "/chat") return "chat";
  if (path === "/students") return "students";
  if (path === "/settings") return "settings";
  return "home";
}

function pathFromPage(page: AppPage): string {
  if (page === "admin") return "/admin";
  if (page === "chat") return "/chat";
  if (page === "students") return "/students";
  if (page === "settings") return "/settings";
  return "/";
}

function navigateTo(
  next: AppPage,
  setPage: (page: AppPage) => void,
  setSelectedStudent: (student: Student | null) => void,
) {
  setPage(next);
  setSelectedStudent(null);
  const nextPath = pathFromPage(next);
  if (window.location.pathname !== nextPath) {
    window.history.pushState({}, "", nextPath);
  }
}

function StatusScreen({
  title,
  detail,
  actionLabel,
  onAction,
}: {
  title: string;
  detail: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <main className="status-screen">
      <div className="status-screen__mark" aria-hidden="true">
        记
      </div>
      <h1>{title}</h1>
      <p>{detail}</p>
      {actionLabel && onAction && (
        <button className="primary-button" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </main>
  );
}
