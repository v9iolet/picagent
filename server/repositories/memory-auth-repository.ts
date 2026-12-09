import { randomUUID } from "node:crypto";
import type { UserListQuery, ReadMemoryUsage, AuthRepository, AuthSession, Account, EmailCode, EmailPurpose, CaptchaConsumeResult, NewSession } from "../auth/types.js";

import { publicUser } from "../auth/types.js";
import { AuthError } from "../errors/auth.js";

export class MemoryAuthRepository implements AuthRepository {
  private users = new Map<string, Account>();
  private codes = new Map<string, EmailCode & { attempts: number }>();
  private pending = Promise.resolve();
  private readonly captchas = new Map<string, { codeHash: string; expiresAt: Date; usedAt: Date | null }>();
  private sessions = new Map<string, AuthSession & { revokedAt: Date | null }>();

  async upsertAdminUser(username: string, passwordHash: string, options: { updateExistingPassword?: boolean } = {}) {
    await this.pending;
    const user = this.users.get(username.toLowerCase());
    if (!user) this.users.set(username.toLowerCase(), { id: randomUUID(), createdAt: new Date(), username, role: "admin", passwordHash, displayName: null, email: null, emailVerified: false, status: "active", deletedAt: null, lastLoginAt: null });
    else if (options.updateExistingPassword && user.role === "admin" && !user.deletedAt && user.status === "active") user.passwordHash = passwordHash;
  }

  async findUserByUsername(username: string) {
    const user = this.users.get(username.toLowerCase());
    return user ? { ...user } : null;
  }

  transaction<T>(work: (repo: AuthRepository) => Promise<T>): Promise<T> {
    const result = this.pending.then(async () => {
      const draft = new MemoryAuthRepository();
      draft.users = structuredClone(this.users);
      draft.codes = structuredClone(this.codes);
      draft.sessions = structuredClone(this.sessions);
      const value = await work(draft);
      this.users = draft.users;
      this.codes = draft.codes;
      this.sessions = draft.sessions;
      return value;
    });
    this.pending = result.then(() => {}, () => {});
    return result;
  }

  async hasActiveAdminSession(id: string, sessionId: string, now: Date) {
    const user = await this.lockUser(id);
    return user?.role === "admin" && user.status === "active" && !user.deletedAt &&
      [...this.sessions.values()].some(s => s.id === sessionId && s.user.id === id && !s.revokedAt && s.expiresAt > now);
  }

  async lockUser(id: string) { return [...this.users.values()].find(user => user.id === id) ?? null; }
  async lockActiveAdmins() {
    return [...this.users.values()].filter(u => u.role === "admin" && !u.deletedAt && u.status === "active").map(u => u.id);
  }
  async changeStatus(id: string, status: Account["status"]) { this.account(id).status = status; }
  async softDeleteUser(id: string, now: Date) { this.account(id).deletedAt = now; }

  async listAdminUsers(q: UserListQuery, now: Date, usage: ReadMemoryUsage) {
    const users = [...this.users.values()];
    const live = users.filter(u => !u.deletedAt);
    const summary = {
      totalActive: live.filter(u => u.status === "active").length,
      totalDisabled: live.filter(u => u.status === "disabled").length,
      totalAdmins: live.filter(u => u.role === "admin").length,
    };
    const keyword = q.query.toLowerCase();
    const filtered = users.filter(u =>
      (!q.id || q.id === u.id) && (q.role === "all" || q.role === u.role) &&
      (q.status === "all" || (u.deletedAt ? q.status === "deleted" : q.status === "regular" || q.status === u.status)) &&
      [u.username, u.displayName, u.email].some(s => s?.toLowerCase().includes(keyword))
    ).sort((a,b) => +b.createdAt - +a.createdAt || a.id.localeCompare(b.id));
    const items = filtered.slice((q.page - 1) * q.pageSize, q.page * q.pageSize).map(u => {
      const sessions = [...this.sessions.values()].filter(s => s.user.id === u.id);
      const latest = sessions.reduce<Date | null>((last, s) => !last || s.lastSeenAt > last ? s.lastSeenAt : last, null);
      return {
        ...publicUser(u), status: u.status, createdAt: u.createdAt.toISOString(), deletedAt: u.deletedAt?.toISOString() ?? null,
        lastLoginAt: u.lastLoginAt?.toISOString() ?? null, lastSeenAt: latest?.toISOString() ?? null,
        activeSessionCount: sessions.filter(s => !s.revokedAt && s.expiresAt > now).length, stats: usage(u.id),
      };
    });
    return { items, summary, total: filtered.length, page: q.page, pageSize: q.pageSize };
  }

  async lockEmail() { /* Memory transactions execute serially. */ }

  async countCodesSince(email: string, since: Date) {
    return [...this.codes.values()].filter(code => code.email === email && code.createdAt > since).length;
  }

  async latestCode(email: string, purpose: EmailPurpose) {
    return [...this.codes.values()].reverse().find(c => c.email === email && c.purpose === purpose) ?? null;
  }

  async issueCode(code: EmailCode) {
    for (const old of this.codes.values()) {
      if (old.email === code.email && old.purpose === code.purpose && !old.consumedAt) old.consumedAt = code.createdAt;
    }
    this.codes.set(code.id, { ...code, attempts: 0 });
  }

  async recordAttempt(id: string, matched: boolean, now: Date) {
    const code = this.codes.get(id)!;
    if (matched || ++code.attempts >= 5) code.consumedAt = now;
  }

  async pruneCodes(before: Date) {
    await this.pending;
    for (const [id, code] of this.codes) if (code.expiresAt < before) this.codes.delete(id);
  }

  async findUserByEmail(email: string) {
    const user = [...this.users.values()].find(u => u.email?.toLowerCase() === email.toLowerCase());
    return user ? { ...user } : null;
  }

  async createUser(username: string, displayName: string | null, email: string | null, passwordHash: string, now: Date, adminCreatedRole?: Account["role"]) {
    if (this.users.has(username.toLowerCase())) throw new AuthError("USERNAME_ALREADY_IN_USE", 409);
    if (email && await this.findUserByEmail(email)) throw new AuthError("EMAIL_ALREADY_IN_USE", 409);
    const user: Account = { id: randomUUID(), username, displayName, email, emailVerified: !!email, createdAt: now,
      passwordHash, status: "active", deletedAt: null, lastLoginAt: adminCreatedRole ? null : now, role: adminCreatedRole ?? "user" };
    this.users.set(username.toLowerCase(), user);
    return user;
  }

  private account(id: string) {
    const user = [...this.users.values()].find(u => u.id === id);
    if (!user) throw new Error("Unknown user");
    return user;
  }

  async setPassword(id: string, hash: string) { this.account(id).passwordHash = hash; }
  async recordLogin(id: string, now: Date) { this.account(id).lastLoginAt = now; }
  async bindEmail(id: string, email: string) {
    if (await this.findUserByEmail(email)) throw new AuthError("EMAIL_ALREADY_IN_USE", 409);
    Object.assign(this.account(id), { email, emailVerified: true });
  }

  async revokeAllUserSessions(id: string, now: Date, options?: { exceptSessionId?: string }) {
    let count = 0;
    for (const session of this.sessions.values()) {
      if (session.user.id === id && !session.revokedAt && session.expiresAt > now && session.id !== options?.exceptSessionId) {
        session.revokedAt = now;
        count++;
      }
    }
    return count;
  }

  async createCaptcha(id: string, codeHash: string, expiresAt: Date) {
    if (this.captchas.has(id)) throw new Error("Duplicate captcha");
    this.captchas.set(id, { codeHash, expiresAt, usedAt: null });
  }

  async consumeCaptcha(captchaId: string, now: Date): Promise<CaptchaConsumeResult> {
    const captcha = this.captchas.get(captchaId);
    if (!captcha || captcha.usedAt) return { status: "missing_or_used" };
    if (captcha.expiresAt <= now) return { status: "expired" };
    captcha.usedAt = now;
    return { status: "ok", codeHash: captcha.codeHash };
  }

  async pruneExpiredCaptchas(before: Date) {
    for (const [id, captcha] of this.captchas) {
      if (captcha.expiresAt <= before) this.captchas.delete(id);
    }
  }

  async createSession({ userId, tokenHash, expiresAt, now }: NewSession) {
    const user = [...this.users.values()].find(({ id }) => id === userId);
    if (!user) throw new Error("Unknown session user");
    if (this.sessions.has(tokenHash)) throw new Error("Duplicate session token");
    this.sessions.set(tokenHash, {
      id: randomUUID(), user: publicUser(user),
      expiresAt, lastSeenAt: now, revokedAt: null,
    });
  }

  async findActiveSessionByTokenHash(tokenHash: string, now: Date) {
    const session = this.sessions.get(tokenHash);
    if (!session || session.revokedAt || session.expiresAt <= now) return null;
    const user = this.account(session.user.id);
    if (user.status !== "active" || user.deletedAt) return null;
    return { id: session.id, user: publicUser(user), expiresAt: session.expiresAt, lastSeenAt: session.lastSeenAt };
  }

  async revokeSessionByTokenHash(tokenHash: string, now: Date) {
    await this.pending;
    const session = this.sessions.get(tokenHash);
    if (session && !session.revokedAt) session.revokedAt = now;
  }

  async touchSession(sessionId: string, now: Date) {
    await this.pending;
    for (const session of this.sessions.values()) {
      if (session.id === sessionId && session.lastSeenAt < now) session.lastSeenAt = now;
    }
  }
}
