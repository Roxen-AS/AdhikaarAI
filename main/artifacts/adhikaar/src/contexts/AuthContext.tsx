import { createContext, useContext, useState, useEffect, useRef, ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: "citizen" | "lawyer";
  isPlatformAdmin?: boolean;
  emailVerified?: boolean;
}

interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  sessionUnavailable: boolean;
  retrySession: () => void;
  login: (user: AuthUser) => void;
  logout: () => Promise<boolean>;
  clearUser: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);
const SESSION_CHANGE_KEY = "adhikaar-session-change";

function announceSessionChange(action: "signin" | "signout") {
  try {
    // Share an event only. Account data and session credentials stay out of storage.
    localStorage.setItem(SESSION_CHANGE_KEY, `${action}:${crypto.randomUUID()}`);
  } catch {
    // Storage may be disabled in a browser or WebView.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionUnavailable, setSessionUnavailable] = useState(false);
  const [sessionRetry, setSessionRetry] = useState(0);
  const sessionCheck = useRef<AbortController | null>(null);
  const currentUser = useRef<AuthUser | null>(null);

  useEffect(() => {
    const applySession = (nextUser: AuthUser | null) => {
      if (currentUser.current?.id !== nextUser?.id
        || currentUser.current?.role !== nextUser?.role
        || currentUser.current?.isPlatformAdmin !== nextUser?.isPlatformAdmin) {
        queryClient.clear();
      }
      currentUser.current = nextUser;
      setUser(nextUser);
    };

    const loadSession = async (blocking: boolean) => {
      if (!blocking && sessionCheck.current) return;
      sessionCheck.current?.abort();
      const controller = new AbortController();
      sessionCheck.current = controller;
      // A blocking check can be the first request to a sleeping pilot API.
      const timeout = window.setTimeout(() => controller.abort(), blocking ? 120_000 : 10_000);
      if (blocking) setLoading(true);
      try {
        const response = await fetch("/api/auth/me", {
          credentials: "include",
          signal: controller.signal,
        });
        if (response.ok) {
          const nextUser: AuthUser = await response.json();
          if (!controller.signal.aborted) applySession(nextUser);
          if (!controller.signal.aborted) setSessionUnavailable(false);
        } else if (!controller.signal.aborted && (response.status === 401 || response.status === 403 || response.status === 428)) {
          applySession(null);
          setSessionUnavailable(false);
        } else if (blocking && sessionCheck.current === controller) {
          setSessionUnavailable(true);
        }
      } catch {
        if (blocking && sessionCheck.current === controller) setSessionUnavailable(true);
      } finally {
        window.clearTimeout(timeout);
        if (sessionCheck.current === controller) {
          sessionCheck.current = null;
          setLoading(false);
        }
      }
    };

    const onSessionChange = (event: StorageEvent) => {
      if (event.key !== SESSION_CHANGE_KEY) return;
      const action = event.newValue?.split(":")[0];
      if (action !== "signin" && action !== "signout") return;
      sessionCheck.current?.abort();
      sessionCheck.current = null;
      queryClient.clear();
      currentUser.current = null;
      setUser(null);
      setSessionUnavailable(false);
      if (action === "signin") void loadSession(true);
      else setLoading(false);
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") void loadSession(false);
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void loadSession(true);
    };
    const onOnline = () => { if (document.visibilityState === "visible") void loadSession(false); };
    window.addEventListener("storage", onSessionChange);
    window.addEventListener("online", onOnline);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisible);
    void loadSession(true);
    return () => {
      window.removeEventListener("storage", onSessionChange);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisible);
      sessionCheck.current?.abort();
      sessionCheck.current = null;
    };
  }, [queryClient, sessionRetry]);

  const login = (u: AuthUser) => {
    sessionCheck.current?.abort();
    sessionCheck.current = null;
    queryClient.clear();
    currentUser.current = u;
    setUser(u);
    setSessionUnavailable(false);
    setLoading(false);
    announceSessionChange("signin");
  };

  const clearUser = () => {
    sessionCheck.current?.abort();
    sessionCheck.current = null;
    queryClient.clear();
    currentUser.current = null;
    setUser(null);
    setSessionUnavailable(false);
    setLoading(false);
    announceSessionChange("signout");
  };

  const logout = async () => {
    try {
      const response = await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
      if (!response.ok) return false;
      clearUser();
      return true;
    } catch {
      return false;
    }
  };
  return (
    <AuthContext.Provider value={{ user, loading, sessionUnavailable, retrySession: () => setSessionRetry(attempt => attempt + 1), login, logout, clearUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
