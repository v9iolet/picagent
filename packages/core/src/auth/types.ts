import type { AdminUserList, UserUsage } from "@picagent/shared/admin-users";
import type { AuthUser } from "@picagent/shared/auth";
export type { AuthUser } from "@picagent/shared/auth";

export interface AuthSession {
  id: string;
  user: AuthUser;
  expiresAt: Date;
  lastSeenAt: Date;
}

export type AuthSessionSnapshot =
  | { authenticated: false; user: null }
  | { authenticated: true; user: AuthUser; expiresAt: string; sessionId: string };

export interface CaptchaChallenge {
  captchaId: string;
  imageDataUrl: string;
  expiresAt: string;
  ttlSeconds: number;
}

export type CaptchaConsumeResult =
  | { status: "ok"; codeHash: string }
  | { status: "expired" }
  | { status: "missing_or_used" };

export interface NewSession {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  now: Date;
  userAgent?: string;
  ipAddress?: string;
}

export type EmailPurpose = "register" | "reset_password" | "bind_email" | "change_password";
export interface Account extends AuthUser {
  createdAt: Date;
  passwordHash: string;
  status: "active" | "disabled";
  deletedAt: Date | null;
  lastLoginAt: Date | null;
}

export function publicUser({ id, username, role, displayName, email, emailVerified }: AuthUser): AuthUser {
  return { id, username, role, displayName, email, emailVerified };
}

export interface EmailCode {
  id: string;
  email: string;
  purpose: EmailPurpose;
  userId: string | null;
  codeHash: string;
  createdAt: Date;
  expiresAt: Date;
  consumedAt: Date | null;
  ipAddress: string;
}

export interface UserListQuery {
  query: string;
  role: "all" | Account["role"];
  status: "regular" | "all" | "deleted" | Account["status"];
  page: number;
  pageSize: number;
  id?: string;
}

export type ReadMemoryUsage = (id: string) => UserUsage;
export interface AuthRepository {
  listAdminUsers(query: UserListQuery, now: Date, memoryUsage: ReadMemoryUsage): Promise<AdminUserList>;
  lockActiveAdmins(): Promise<string[]>;
  hasActiveAdminSession(id: string, sessionId: string, now: Date): Promise<boolean>;
  lockUser(id: string): Promise<Account | null>;
  changeStatus(id: string, status: Account["status"], now: Date): Promise<void>;
  softDeleteUser(id: string, now: Date): Promise<void>;
  transaction<T>(work: (repo: AuthRepository) => Promise<T>): Promise<T>;
  lockEmail(email: string): Promise<void>;
  countCodesSince(email: string, since: Date): Promise<number>;
  latestCode(email: string, purpose: EmailPurpose): Promise<EmailCode | null>;
  issueCode(code: EmailCode): Promise<void>;
  recordAttempt(id: string, matched: boolean, now: Date): Promise<void>;
  pruneCodes(before: Date): Promise<void>;
  findUserByEmail(email: string, options?: { forUpdate: boolean }): Promise<Account | null>;
  createUser(username: string, displayName: string | null, email: string | null, passwordHash: string, now: Date, adminCreatedRole?: Account["role"]): Promise<Account>;
  setPassword(id: string, hash: string, now: Date): Promise<void>;
  bindEmail(id: string, email: string, now: Date): Promise<void>;
  recordLogin(id: string, now: Date): Promise<void>;
  revokeAllUserSessions(id: string, now: Date, options?: { exceptSessionId?: string }): Promise<number>;
  upsertAdminUser(username: string, passwordHash: string, options?: { updateExistingPassword?: boolean }): Promise<void>;
  findUserByUsername(username: string, options?: { forUpdate: boolean }): Promise<Account | null>;
  createCaptcha(id: string, codeHash: string, expiresAt: Date): Promise<void>;
  consumeCaptcha(captchaId: string, now: Date): Promise<CaptchaConsumeResult>;
  pruneExpiredCaptchas(before: Date): Promise<void>;
  createSession(session: NewSession): Promise<void>;
  findActiveSessionByTokenHash(tokenHash: string, now: Date): Promise<AuthSession | null>;
  revokeSessionByTokenHash(tokenHash: string, now: Date): Promise<void>;
  touchSession(sessionId: string, now: Date): Promise<void>;
}
