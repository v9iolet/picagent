import { accountNames } from "./account-input.js";
import { AdminUsersService } from "./admin-users.js";
import { createEmailSender, type EmailSender } from "./email-sender.js";
import { consumeEmailCode, newEmailCode, normalizedEmail, requireEmailCode, validPassword, withCodeTransaction } from "./email-code.js";
import { publicUser } from "./types.js";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { AuthError, type authErrorMessages } from "../errors/auth.js";
import { generateCaptchaCode, hashCaptchaCode, renderCaptchaSvg } from "./captcha.js";
import { hashPassword, verifyPassword } from "./password.js";
import { forwardedHttps as isSecureRequest, header } from "./request-meta.js";
export { isSecureRequest };
import type { AuthRepository, AuthSessionSnapshot, AuthUser, CaptchaChallenge } from "./types.js";

const minute = 60_000;
const dummyPasswordHash = hashPassword(randomBytes(32).toString("hex"));
type Headers = Record<string, string | undefined>;

export interface AuthServiceOptions {
  adminUsername: string;
  adminPassword: string;
  syncAdminPassword: boolean;
  captchaTtlSeconds: number;
  sessionTtlHours: number;
  cookieName: string;
  cookieSecure: "auto" | boolean;
  maxLoginFailures: number;
  rateLimitWindowMs: number;
  emailSender?: EmailSender;
  emailCodeDailyLimit: number;
  emailCodeTtlSeconds: number;
  emailCodeCooldownSeconds: number;
  now?: () => Date;
  generateCaptchaCode?: () => string;
}

function positiveInteger(raw: string | undefined, fallback: number) {
  const value = Number(raw?.trim());
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

export function loadAuthServiceOptionsFromEnv(env = process.env): AuthServiceOptions {
  const password = env.AUTH_ADMIN_PASSWORD?.trim();
  const secure = env.AUTH_COOKIE_SECURE?.trim().toLowerCase();
  return {
    emailCodeDailyLimit: positiveInteger(env.AUTH_EMAIL_CODE_DAILY_LIMIT, 10),
    emailCodeTtlSeconds: positiveInteger(env.AUTH_EMAIL_CODE_TTL_SECONDS, 300),
    emailCodeCooldownSeconds: positiveInteger(env.AUTH_EMAIL_CODE_COOLDOWN_SECONDS, 90),
    adminUsername: env.AUTH_ADMIN_USERNAME?.trim() || "admin",
    adminPassword: password || "woshisheng_666",
    syncAdminPassword: Boolean(password),
    captchaTtlSeconds: positiveInteger(env.AUTH_CAPTCHA_TTL_SECONDS, 180),
    sessionTtlHours: positiveInteger(env.AUTH_SESSION_TTL_HOURS, 168),
    cookieName: "picagent_session",
    cookieSecure: secure === "true" ? true : secure === "false" ? false : "auto",
    maxLoginFailures: 10,
    rateLimitWindowMs: 5 * minute,
  };
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export interface LoginInput {
  identifier?: string;
  username?: string;
  password?: string;
  captchaId?: string;
  captchaCode?: string;
  ipAddress?: string;
  userAgent?: string;
  isSecureRequest?: boolean;
}

export type LoginResult =
  | { ok: false; code: keyof typeof authErrorMessages; status: 400 | 401 | 403 | 429 }
  | { ok: true; user: AuthUser; expiresAt: string; token: string; setCookie: string };

export class AuthService {
  readonly adminUsers: AdminUsersService;
  private readonly options: AuthServiceOptions;
  private readonly now: () => Date;
  private readonly failures = new Map<string, number[]>();
  private readonly sender: EmailSender;
  private readonly sendRequests = new Map<string, number[]>();
  private nextSendCleanup = 0;
  private nextFailureCleanup = 0;

  constructor(private readonly repository: AuthRepository, options: Partial<AuthServiceOptions> = {}) {
    this.adminUsers = new AdminUsersService(repository, options.now ?? (() => new Date()));
    this.options = { ...loadAuthServiceOptionsFromEnv(), ...options };
    this.sender = options.emailSender ?? createEmailSender();
    this.now = options.now ?? (() => new Date());
  }

  async ensureDefaultAdmin(): Promise<string | null> {
    const { adminUsername, adminPassword, syncAdminPassword } = this.options;
    await this.repository.upsertAdminUser(adminUsername, hashPassword(adminPassword), {
      updateExistingPassword: syncAdminPassword,
    });
    const admin = await this.repository.findUserByUsername(adminUsername);
    if (admin?.role !== "admin") throw new Error("默认管理员用户名未对应管理员账号");
    if (admin.deletedAt || admin.status !== "active") {
      const activeAdmins = await this.repository.lockActiveAdmins();
      if (!activeAdmins.some(id => id !== admin.id)) throw new Error("默认管理员已禁用或删除，且没有其他可用管理员");
      console.warn(`默认管理员${admin.deletedAt ? "已删除" : "已禁用"}，仍有其他可用管理员，跳过历史数据回填`);
      return null;
    }
    return admin.id;
  }

  async createCaptcha(): Promise<CaptchaChallenge> {
    const now = this.now();
    await this.repository.pruneExpiredCaptchas(new Date(now.getTime() - 10 * minute));
    const captchaId = randomUUID();
    const code = (this.options.generateCaptchaCode ?? generateCaptchaCode)();
    const imageDataUrl = renderCaptchaSvg(code);
    const ttlSeconds = this.options.captchaTtlSeconds;
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    await this.repository.createCaptcha(captchaId, hashCaptchaCode(captchaId, code), expiresAt);
    return { captchaId, imageDataUrl, expiresAt: expiresAt.toISOString(), ttlSeconds };
  }

  private recentFailures(ip: string, now: number) {
    const cutoff = now - this.options.rateLimitWindowMs;
    if (now >= this.nextFailureCleanup) {
      for (const [key, entries] of this.failures) {
        if (entries.every((time) => time <= cutoff)) this.failures.delete(key);
      }
      this.nextFailureCleanup = now + this.options.rateLimitWindowMs;
    }
    return this.failures.get(ip)?.filter((time) => time > cutoff) ?? [];
  }

  async login(input: LoginInput): Promise<LoginResult> {
    const username = (input.identifier ?? input.username)?.trim() ?? "";
    const password = input.password;
    if (!username || typeof password !== "string" || !password) {
      return { ok: false, code: "AUTH_FIELDS_REQUIRED", status: 400 };
    }
    const captchaId = typeof input.captchaId === "string" ? input.captchaId.trim() : "";
    if (!captchaId ||
        typeof input.captchaCode !== "string" || !input.captchaCode.trim()) {
      return { ok: false, code: "CAPTCHA_REQUIRED", status: 400 };
    }
    const ip = input.ipAddress || "unknown";
    const now = this.now();
    if (this.recentFailures(ip, now.getTime()).length >= this.options.maxLoginFailures) {
      return { ok: false, code: "TOO_MANY_LOGIN_ATTEMPTS", status: 429 };
    }

    const captchaError = await this.checkCaptcha(captchaId, input.captchaCode, now);
    if (captchaError) return { ok: false, code: captchaError, status: 400 };
    return this.repository.transaction(async repo => {
      const account = await (username.includes("@") ? repo.findUserByEmail(username, { forUpdate: true }) : repo.findUserByUsername(username, { forUpdate: true }));
      // A parallel login may have recorded a failure while this request was waiting on storage.
      const checkedAt = this.now();
      const failures = this.recentFailures(ip, checkedAt.getTime());
      if (failures.length >= this.options.maxLoginFailures) {
        return { ok: false, code: "TOO_MANY_LOGIN_ATTEMPTS", status: 429 };
      }
      const validPassword = verifyPassword(password, account?.passwordHash ?? dummyPasswordHash);
      if (!validPassword || !account || account.deletedAt) {
        this.failures.set(ip, [...failures, checkedAt.getTime()]);
        return { ok: false, code: "INVALID_CREDENTIALS", status: 401 };
      }
      if (account.status === "disabled") return { ok: false, code: "ACCOUNT_DISABLED", status: 403 };
      await repo.recordLogin(account.id, checkedAt);
      const signedIn = await this.signIn(repo, account, input, checkedAt);
      this.failures.delete(ip);
      return signedIn;
    });
  }

  private async checkCaptcha(rawId: unknown, rawCode: unknown, now: Date) {
    const captchaId = typeof rawId === "string" ? rawId.trim() : "";
    const captchaCode = typeof rawCode === "string" ? rawCode.trim() : "";
    if (!captchaId || !captchaCode) return "CAPTCHA_REQUIRED";
    const challenge = await this.repository.consumeCaptcha(captchaId, now);
    if (challenge.status === "expired") return "CAPTCHA_EXPIRED";
    const expected = Buffer.from(hashCaptchaCode(captchaId, captchaCode), "hex");
    const stored = challenge.status === "ok" ? Buffer.from(challenge.codeHash, "hex") : null;
    if (!stored || stored.length !== expected.length || !timingSafeEqual(expected, stored)) {
      return "INVALID_CAPTCHA";
    }

    return null;
  }

  private async signIn(repo: AuthRepository, account: AuthUser, input: LoginInput, checkedAt: Date) {
    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date(checkedAt.getTime() + this.options.sessionTtlHours * 60 * minute);
    await repo.createSession({
      userId: account.id, tokenHash: hashToken(token), expiresAt, now: checkedAt,
      ipAddress: input.ipAddress, userAgent: input.userAgent,
    });
    return {
      ok: true as const,
      user: publicUser(account),
      expiresAt: expiresAt.toISOString(),
      token,
      setCookie: this.buildSessionCookie(token, input.isSecureRequest ?? false),
    };
  }

  private limitEmailRequests(ip: string, now: number) {
    const cutoff = now - 10 * minute;
    if (now >= this.nextSendCleanup) {
      for (const [key, entries] of this.sendRequests) if (entries.every(t => t <= cutoff)) this.sendRequests.delete(key);
      this.nextSendCleanup = now + 10 * minute;
    }
    const recent = this.sendRequests.get(ip)?.filter(t => t > cutoff) ?? [];
    if (recent.length >= 10) throw new AuthError("TOO_MANY_EMAIL_CODE_REQUESTS", 429);
    this.sendRequests.set(ip, [...recent, now]);
  }

  private async currentAccount(tx: AuthRepository, headers: Headers, now: Date) {
    const token = this.parseSessionCookie(header(headers, "cookie"));
    if (!token) throw new AuthError("UNAUTHORIZED", 401);
    const hash = hashToken(token);
    const session = await tx.findActiveSessionByTokenHash(hash, now);
    if (!session) throw new AuthError("UNAUTHORIZED", 401);
    // Recheck the session after acquiring the user row lock (reset and change hold the same lock).
    const account = await tx.findUserByUsername(session.user.username, { forUpdate: true });
    if (!account || !(await tx.findActiveSessionByTokenHash(hash, now))) throw new AuthError("UNAUTHORIZED", 401);
    return { account, session };
  }

  async sendCode(body: Record<string, unknown>, headers: Headers, ip = "unknown") {
    const now = this.now();
    const captcha = await this.checkCaptcha(body.captchaId, body.captchaCode, now);
    if (captcha) throw new AuthError(captcha);
    this.limitEmailRequests(ip, now.getTime());
    const { purpose } = body;
    if (purpose !== "register" && purpose !== "bind_email" && purpose !== "change_password" && purpose !== "reset_password") {
      throw new AuthError("INVALID_AUTH_INPUT");
    }
    const { emailCodeCooldownSeconds: cooldownSeconds, emailCodeTtlSeconds: ttl } = this.options;
    return this.repository.transaction(async tx => {
      // Retain expired rows long enough to distinguish expiry and enforce configured cooldowns.
      await tx.pruneCodes(new Date(now.getTime() - Math.max(cooldownSeconds, 86400) * 1000));
      const actor = purpose === "bind_email" || purpose === "change_password" ? (await this.currentAccount(tx, headers, now)).account : null;
      if (purpose === "change_password" && (!actor?.email || !actor.emailVerified)) throw new AuthError("USER_EMAIL_NOT_BOUND");
      const email = normalizedEmail(purpose === "change_password" ? actor?.email : body.email);
      const owner = await tx.findUserByEmail(email);
      await tx.lockEmail(email);
      const dayStart = new Date(now.getTime() - 24 * 60 * minute);
      if (await tx.countCodesSince(email, dayStart) >= this.options.emailCodeDailyLimit) {
        throw new AuthError("TOO_MANY_EMAIL_CODES_TODAY", 429);
      }
      const latest = await tx.latestCode(email, purpose);
      if (latest) {
        const retryAfterSeconds = Math.ceil((latest.createdAt.getTime() + cooldownSeconds * 1000 - now.getTime()) / 1000);
        if (retryAfterSeconds > 0) throw new AuthError("EMAIL_CODE_COOLDOWN", 429, { retryAfterSeconds });
      }
      if ((purpose === "register" || purpose === "bind_email") && owner) throw new AuthError("EMAIL_ALREADY_IN_USE", 409);
      if (purpose === "bind_email" && actor?.email) throw new AuthError("USER_EMAIL_ALREADY_BOUND");
      this.sender.checkConfiguration?.();
      const recipient = purpose === "reset_password" ? owner : actor;
      const { code, row } = newEmailCode(email, purpose, recipient?.id ?? null, ip, now, ttl);
      const shouldSend = purpose !== "reset_password" || (owner?.status === "active" && !owner.deletedAt);
      await tx.issueCode({ ...row, consumedAt: shouldSend ? null : now });
      if (shouldSend) {
        await this.sender.send(email, purpose, code, ttl);
      }
      return { sent: true, cooldownSeconds };
    });
  }

  async register(body: Record<string, unknown>, meta: LoginInput) {
    const { username, displayName } = accountNames(body);
    const email = normalizedEmail(body.email);
    const password = validPassword(body.password);
    const now = this.now();
    return withCodeTransaction(this.repository, async tx => {
      if (await tx.findUserByUsername(username)) throw new AuthError("USERNAME_ALREADY_IN_USE", 409);
      if (await tx.findUserByEmail(email)) throw new AuthError("EMAIL_ALREADY_IN_USE", 409);
      await consumeEmailCode(tx, email, "register", null, body.emailCode, now);
      const user = await tx.createUser(username, displayName, email, hashPassword(password), now);
      return this.signIn(tx, user, meta, now);
    });
  }

  async resetPassword(body: Record<string, unknown>) {
    const password = validPassword(body.newPassword);
    const email = normalizedEmail(body.email);
    const emailCode = requireEmailCode(body.emailCode);
    const now = this.now();
    return withCodeTransaction(this.repository, async tx => {
      const account = await tx.findUserByEmail(email, { forUpdate: true });
      if (!account || account.deletedAt) throw new AuthError("INVALID_EMAIL_CODE");
      if (account.status === "disabled") throw new AuthError("ACCOUNT_DISABLED", 403);
      await consumeEmailCode(tx, email, "reset_password", account.id, emailCode, now);
      await tx.setPassword(account.id, hashPassword(password), now);
      await tx.revokeAllUserSessions(account.id, now);
      return { reset: true };
    });
  }

  async bindEmail(body: Record<string, unknown>, headers: Headers) {
    const now = this.now();
    return withCodeTransaction(this.repository, async tx => {
      const { account, session } = await this.currentAccount(tx, headers, now);
      const email = normalizedEmail(body.email);
      if (await tx.findUserByEmail(email)) throw new AuthError("EMAIL_ALREADY_IN_USE", 409);
      if (account.email) throw new AuthError("USER_EMAIL_ALREADY_BOUND");
      await consumeEmailCode(tx, email, "bind_email", account.id, body.emailCode, now);
      await tx.bindEmail(account.id, email, now);
      await tx.revokeAllUserSessions(account.id, now, { exceptSessionId: session.id });
      return { user: publicUser({ ...account, email, emailVerified: true }) };
    });
  }

  async changePassword(body: Record<string, unknown>, headers: Headers) {
    const now = this.now();
    return withCodeTransaction(this.repository, async tx => {
      const { account, session } = await this.currentAccount(tx, headers, now);
      if (typeof body.currentPassword !== "string" || !verifyPassword(body.currentPassword, account.passwordHash)) {
        throw new AuthError("INVALID_CURRENT_PASSWORD", 401);
      }
      const password = validPassword(body.newPassword);
      if (password === body.currentPassword) throw new AuthError("SAME_PASSWORD");
      if (account.email && account.emailVerified) {
        await consumeEmailCode(tx, normalizedEmail(account.email), "change_password", account.id, body.emailCode, now);
      }
      await tx.setPassword(account.id, hashPassword(password), now);
      await tx.revokeAllUserSessions(account.id, now, { exceptSessionId: session.id });
      return { changed: true };
    });
  }

  async authenticateHeaders(headers: Headers): Promise<AuthSessionSnapshot> {
    const token = this.parseSessionCookie(header(headers, "cookie"));
    if (!token) return { authenticated: false, user: null };
    const now = this.now();
    const session = await this.repository.findActiveSessionByTokenHash(hashToken(token), now);
    if (!session) return { authenticated: false, user: null };
    if (now.getTime() - session.lastSeenAt.getTime() >= 5 * minute) {
      await this.repository.touchSession(session.id, now);
    }
    return { authenticated: true, user: session.user, expiresAt: session.expiresAt.toISOString(), sessionId: session.id };
  }

  async logout(headers: Headers, isSecureRequest = false): Promise<string> {
    const token = this.parseSessionCookie(header(headers, "cookie"));
    if (token) await this.repository.revokeSessionByTokenHash(hashToken(token), this.now());
    return this.buildClearCookie(isSecureRequest);
  }

  isSecureRequest(headers: Headers): boolean {
    return isSecureRequest(headers);
  }

  parseSessionCookie(cookie: string | undefined): string | null {
    const prefix = `${this.options.cookieName}=`;
    const value = cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix))?.slice(prefix.length);
    return value && /^[0-9a-f]{64}$/.test(value) ? value : null;
  }

  get cookieName() { return this.options.cookieName; }

  sessionCookieOptions(secureRequest: boolean, clear = false) {
    return {
      httpOnly: true, sameSite: "lax" as const, path: "/",
      maxAge: clear ? 0 : this.options.sessionTtlHours * 3600,
      secure: this.options.cookieSecure === "auto" ? secureRequest : this.options.cookieSecure,
    };
  }

  private cookie(value: string, clear: boolean, secureRequest: boolean) {
    const { secure, maxAge } = this.sessionCookieOptions(secureRequest, clear);
    return `${this.options.cookieName}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
  }

  buildSessionCookie(token: string, secureRequest: boolean): string {
    return this.cookie(token, false, secureRequest);
  }

  buildClearCookie(secureRequest: boolean): string {
    return this.cookie("", true, secureRequest);
  }
}
