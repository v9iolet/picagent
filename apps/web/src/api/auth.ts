import { getJson, postJson } from "./http.js";

export type { AuthUser as ApiAuthUser } from "@picagent/shared/auth";
import type { AuthUser as ApiAuthUser } from "@picagent/shared/auth";

export interface ApiAuthSession {
  authEnabled: boolean;
  authenticated: boolean;
  user: ApiAuthUser | null;
  expiresAt?: string;
}

export interface ApiCaptchaChallenge {
  captchaId: string;
  imageDataUrl: string;
  expiresAt: string;
  ttlSeconds: number;
}

export type ApiLoginInput = ({ username: string } | { identifier: string }) & {
  password: string;
  captchaId: string;
  captchaCode: string;
};

export interface ApiLoginResult {
  authenticated: true;
  user: ApiAuthUser;
  expiresAt: string;
}

export type EmailPurpose = "register" | "reset_password" | "change_password" | "bind_email";
export interface RegisterInput {
  email: string;
  emailCode: string;
  username: string;
  displayName?: string;
  password: string;
}

export const authApi = {
  getSession: () => getJson<ApiAuthSession>("/api/auth/session"),
  getCaptcha: () => getJson<ApiCaptchaChallenge>("/api/auth/captcha"),
  login: (input: ApiLoginInput) => postJson<ApiLoginResult>("/api/auth/login", input),
  sendEmailCode: (input: { purpose: EmailPurpose; email?: string; captchaId: string; captchaCode: string }) =>
    postJson<{ sent: boolean; cooldownSeconds: number }>("/api/auth/email/send-code", input),
  register: (input: RegisterInput) => postJson<ApiLoginResult>("/api/auth/register", input),
  resetPassword: (input: { email: string; emailCode: string; newPassword: string }) =>
    postJson<{ reset: boolean }>("/api/auth/password/reset", input),
  changePassword: (input: { currentPassword: string; newPassword: string; emailCode?: string }) =>
    postJson<{ changed: boolean }>("/api/auth/password/change", input),
  bindEmail: (input: { email: string; emailCode: string }) =>
    postJson<{ user: ApiAuthUser }>("/api/auth/email/bind", input),
  logout: () => postJson<{ ok: boolean }>("/api/auth/logout"),
};
