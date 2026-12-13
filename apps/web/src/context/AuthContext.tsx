import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { authApi, type ApiAuthSession, type RegisterInput, type ApiLoginInput } from "../api/auth";
import { setUnauthorizedHandler } from "../api/http";
import { useQueryClient } from "@tanstack/react-query";
import { draftScope } from "../lib/draft-scope";
import { switchQueryScope } from "../lib/query";

import { authLink, currentPath, isPreviewPath } from "./auth-navigation";
export { sanitizeNextPath } from "./auth-navigation";

function replaceLocation(path: string) {
  window.history.replaceState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
const signedOut = { authenticated: false, user: null, expiresAt: undefined } as const;
interface AuthState extends ApiAuthSession {
  status: "loading" | "ready" | "error";
  notice: string | null;
}

interface AuthValue extends AuthState {
  clearNotice: () => void;
  retry: () => void;
  login: (input: ApiLoginInput) => Promise<void>;
  sendEmailCode: typeof authApi.sendEmailCode;
  resetPassword: typeof authApi.resetPassword;
  changePassword: typeof authApi.changePassword;
  register: (input: RegisterInput) => Promise<void>;
  bindEmail: (input: Parameters<typeof authApi.bindEmail>[0]) => Promise<void>;
  logout: () => Promise<void>;
}

const initialState: AuthState = { ...signedOut, authEnabled: true, status: "loading", notice: null };
const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(initialState);
  const [attempt, setAttempt] = useState(0);
  const client = useQueryClient();
  const currentScope = useRef(draftScope(initialState));
  // Clear before rendering the next workspace, so its observers are never
  // detached by a late clear in a parent effect.
  const setSession = useCallback((session: ApiAuthSession, notice: string | null = null) => {
    const next = draftScope(session);
    switchQueryScope(client, currentScope.current, next);
    currentScope.current = next;
    setState({ ...session, status: "ready", notice });
  }, [client]);

  const loggingOut = useRef(false);
  const clearNotice = useCallback(() => setState(current => ({ ...current, notice: null })), []);

  useEffect(() => {
    let active = true;
    authApi.getSession().then(session => {
      if (typeof session?.authEnabled !== "boolean" || typeof session.authenticated !== "boolean") {
        throw new Error("登录状态响应无效");
      }
      if (active) setSession(session);
    }).catch(() => {
      if (active) setState({ ...initialState, status: "error" });
    });
    return () => { active = false; };
  }, [attempt, setSession]);

  useLayoutEffect(() => {
    if (!state.authEnabled || !state.authenticated) return;
    loggingOut.current = false;
    setUnauthorizedHandler(() => {
      if (loggingOut.current) return;
      setUnauthorizedHandler(null);
      replaceLocation(authLink("/login", currentPath()));
      setSession({ ...signedOut, authEnabled: true }, "登录状态已失效，请重新登录");
    });
    return () => setUnauthorizedHandler(null);
  }, [state.authEnabled, state.authenticated, state.user?.id, setSession]);

  function retry() {
    setState(initialState);
    setAttempt(value => value + 1);
  }

  async function login(input: ApiLoginInput) {
    const result = await authApi.login(input);
    setSession({ ...result, authEnabled: true });
  }

  async function register(input: RegisterInput) {
    const result = await authApi.register(input);
    setSession({ ...result, authEnabled: true });
  }

  async function bindEmail(input: Parameters<typeof authApi.bindEmail>[0]) {
    const { user } = await authApi.bindEmail(input);
    setState(current => current.user?.id === user.id ? { ...current, user } : current);
  }

  async function logout() {
    loggingOut.current = true;
    try {
      await authApi.logout();
    } catch (error) {
      loggingOut.current = false;
      throw error;
    }
    if (!isPreviewPath(currentPath())) replaceLocation("/");
    setSession({ ...signedOut, authEnabled: state.authEnabled });
  }

  return <AuthContext.Provider value={{ ...state, clearNotice, retry, login, logout, register, bindEmail,
    sendEmailCode: authApi.sendEmailCode, resetPassword: authApi.resetPassword, changePassword: authApi.changePassword }}>{children}</AuthContext.Provider>;
}

export function useOptionalAuth() {
  return useContext(AuthContext);
}

export function useAuth() {
  const auth = useOptionalAuth();
  if (!auth) throw new Error("useAuth requires AuthProvider");
  return auth;
}
