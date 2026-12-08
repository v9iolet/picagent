import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { authApi, type ApiAuthSession, type RegisterInput, type ApiLoginInput } from "../api/auth";
import { setUnauthorizedHandler } from "../api/http";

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

  useEffect(() => {
    let active = true;
    authApi.getSession().then(session => {
      if (typeof session?.authEnabled !== "boolean" || typeof session.authenticated !== "boolean") {
        throw new Error("登录状态响应无效");
      }
      if (active) setState({ ...session, status: "ready", notice: null });
    }).catch(() => {
      if (active) setState({ ...initialState, status: "error" });
    });
    return () => { active = false; };
  }, [attempt]);

  useLayoutEffect(() => {
    if (!state.authEnabled || !state.authenticated) return;
    setUnauthorizedHandler(() => {
      setUnauthorizedHandler(null);
      replaceLocation(authLink("/login", currentPath()));
      setState(current => ({ ...current, ...signedOut, notice: "登录状态已失效，请重新登录" }));
    });
    return () => setUnauthorizedHandler(null);
  }, [state.authEnabled, state.authenticated]);

  function retry() {
    setState(initialState);
    setAttempt(value => value + 1);
  }

  async function login(input: ApiLoginInput) {
    const result = await authApi.login(input);
    setState({ ...result, authEnabled: true, status: "ready", notice: null });
  }

  async function register(input: RegisterInput) {
    const result = await authApi.register(input);
    setState({ ...result, authEnabled: true, status: "ready", notice: null });
  }

  async function bindEmail(input: Parameters<typeof authApi.bindEmail>[0]) {
    const { user } = await authApi.bindEmail(input);
    setState(current => current.user?.id === user.id ? { ...current, user } : current);
  }

  async function logout() {
    await authApi.logout();
    if (!isPreviewPath(currentPath())) replaceLocation("/");
    setState(current => ({ ...current, ...signedOut, notice: null }));
  }

  return <AuthContext.Provider value={{ ...state, retry, login, logout, register, bindEmail,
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
