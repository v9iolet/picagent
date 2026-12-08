import type { QueryResult, QueryResultRow } from "pg";
import type { AuthRepository, AuthSession, Account, EmailCode, EmailPurpose, CaptchaConsumeResult, NewSession } from "../auth/types.js";

import { publicUser } from "../auth/types.js";
import { AuthError } from "../errors/auth.js";

interface Database {
  connect?(): Promise<Pick<Database, "query"> & { release(): void }>;
  query<Row extends QueryResultRow>(sql: string, values?: unknown[]): Promise<QueryResult<Row>>;
}

const accountColumns = `id, username, role, display_name AS "displayName", email,
  email_verified_at IS NOT NULL AS "emailVerified", password_hash AS "passwordHash",
  status, deleted_at AS "deletedAt", last_login_at AS "lastLoginAt"`;

export class PostgresAuthRepository implements AuthRepository {
  constructor(private readonly db: Database) {}

  async transaction<T>(work: (repo: AuthRepository) => Promise<T>): Promise<T> {
    if (!this.db.connect) throw new Error("Auth transaction requires a database pool");
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      const result = await work(new PostgresAuthRepository(client));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      if (error && typeof error === "object" && "code" in error && error.code === "23505" && "constraint" in error) {
        if (error.constraint === "auth_users_email_lower_uidx") throw new AuthError("EMAIL_ALREADY_IN_USE", 409);
        if (["auth_users_username_lower_uidx", "auth_users_username_key"].includes(String(error.constraint))) {
          throw new AuthError("USERNAME_ALREADY_IN_USE", 409);
        }
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async upsertAdminUser(username: string, passwordHash: string, options: { updateExistingPassword?: boolean } = {}) {
    const onConflict = options.updateExistingPassword
      ? "DO UPDATE SET password_hash = EXCLUDED.password_hash, updated_at = now() WHERE auth_users.role = 'admin'"
      : "DO NOTHING";
    await this.db.query(
      `INSERT INTO suite_workbench.auth_users (username, password_hash, role) VALUES ($1, $2, 'admin')
       ON CONFLICT (lower(username)) ${onConflict}`, [username, passwordHash],
    );
  }

  async findUserByUsername(username: string, options?: { forUpdate: boolean }) {
    const { rows } = await this.db.query<Account>(`SELECT ${accountColumns} FROM suite_workbench.auth_users
      WHERE lower(username) = lower($1) ${options?.forUpdate ? "FOR UPDATE" : ""}`, [username]);
    return rows[0] ?? null;
  }

  async findUserByEmail(email: string, options?: { forUpdate: boolean }) {
    const { rows } = await this.db.query<Account>(`SELECT ${accountColumns} FROM suite_workbench.auth_users
      WHERE lower(email) = lower($1) ${options?.forUpdate ? "FOR UPDATE" : ""}`, [email]);
    return rows[0] ?? null;
  }

  async createUser(username: string, displayName: string | null, email: string, hash: string, now: Date) {
    const { rows } = await this.db.query<Account>(`INSERT INTO suite_workbench.auth_users
      (username, display_name, email, password_hash, role, email_verified_at, last_login_at)
      VALUES ($1,$2,$3,$4,'user',$5,$5) RETURNING ${accountColumns}`, [username, displayName, email, hash, now]);
    return rows[0];
  }

  async bindEmail(id: string, email: string, now: Date) {
    await this.db.query("UPDATE suite_workbench.auth_users SET email=$2, email_verified_at=$3, updated_at=$3 WHERE id=$1", [id, email, now]);
  }

  async setPassword(id: string, hash: string, now: Date) {
    await this.db.query("UPDATE suite_workbench.auth_users SET password_hash=$2, updated_at=$3 WHERE id=$1", [id, hash, now]);
  }

  async recordLogin(id: string, now: Date) {
    await this.db.query("UPDATE suite_workbench.auth_users SET last_login_at=$2 WHERE id=$1", [id, now]);
  }

  async revokeAllUserSessions(id: string, now: Date, options?: { exceptSessionId?: string }) {
    await this.db.query(`UPDATE suite_workbench.auth_sessions SET revoked_at=$2
      WHERE user_id=$1 AND revoked_at IS NULL AND id IS DISTINCT FROM $3::uuid`, [id, now, options?.exceptSessionId]);
  }

  async lockEmail(email: string, purpose: EmailPurpose) {
    await this.db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [purpose + ":" + email]);
  }

  async latestCode(email: string, purpose: EmailPurpose) {
    const { rows } = await this.db.query<EmailCode>(`SELECT id, email_normalized AS email, purpose,
      user_id AS "userId", code_hash AS "codeHash", expires_at AS "expiresAt", created_at AS "createdAt",
      consumed_at AS "consumedAt", ip_address AS "ipAddress" FROM suite_workbench.auth_email_codes
      WHERE email_normalized=$1 AND purpose=$2 ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [email, purpose]);
    return rows[0] ?? null;
  }

  async issueCode(code: EmailCode) {
    await this.db.query(`UPDATE suite_workbench.auth_email_codes SET consumed_at=$3
      WHERE email_normalized=$1 AND purpose=$2 AND consumed_at IS NULL`, [code.email, code.purpose, code.createdAt]);
    await this.db.query(`INSERT INTO suite_workbench.auth_email_codes
      (id,email_normalized,purpose,user_id,code_hash,expires_at,ip_address,created_at,consumed_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [code.id, code.email, code.purpose, code.userId, code.codeHash, code.expiresAt, code.ipAddress, code.createdAt, code.consumedAt]);
  }

  async recordAttempt(id: string, matched: boolean, now: Date) {
    await this.db.query(`UPDATE suite_workbench.auth_email_codes SET
      attempt_count=attempt_count + CASE WHEN $2 THEN 0 ELSE 1 END,
      consumed_at=CASE WHEN $2 OR attempt_count+1>=max_attempts THEN $3::timestamptz END
      WHERE id=$1 AND consumed_at IS NULL`, [id, matched, now]);
  }

  async pruneCodes(before: Date) {
    await this.db.query("DELETE FROM suite_workbench.auth_email_codes WHERE expires_at < $1", [before]);
  }

  async createCaptcha(id: string, codeHash: string, expiresAt: Date) {
    await this.db.query(
      "INSERT INTO suite_workbench.auth_captchas (id, code_hash, expires_at) VALUES ($1, $2, $3)",
      [id, codeHash, expiresAt],
    );
  }

  async consumeCaptcha(captchaId: string, now: Date): Promise<CaptchaConsumeResult> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(captchaId)) {
      return { status: "missing_or_used" };
    }
    const updated = await this.db.query<{ code_hash: string }>(
      `UPDATE suite_workbench.auth_captchas SET used_at = $2
       WHERE id = $1 AND used_at IS NULL AND expires_at > $2 RETURNING code_hash`, [captchaId, now],
    );
    if (updated.rows.length) return { status: "ok", codeHash: updated.rows[0].code_hash };
    const { rows } = await this.db.query<{ expires_at: Date; used_at: Date | null }>(
      "SELECT expires_at, used_at FROM suite_workbench.auth_captchas WHERE id = $1", [captchaId],
    );
    const captcha = rows[0];
    if (captcha && captcha.used_at === null && captcha.expires_at <= now) return { status: "expired" };
    return { status: "missing_or_used" };
  }

  async pruneExpiredCaptchas(before: Date) {
    await this.db.query("DELETE FROM suite_workbench.auth_captchas WHERE expires_at <= $1", [before]);
  }

  async createSession({ userId, tokenHash, expiresAt, now, userAgent, ipAddress }: NewSession) {
    await this.db.query(
      `INSERT INTO suite_workbench.auth_sessions
       (user_id, token_hash, expires_at, created_at, last_seen_at, user_agent, ip_address)
       VALUES ($1, $2, $3, $4, $4, $5, $6)`, [userId, tokenHash, expiresAt, now, userAgent, ipAddress],
    );
  }

  async findActiveSessionByTokenHash(tokenHash: string, now: Date): Promise<AuthSession | null> {
    const { rows } = await this.db.query<{
      id: string; user_id: string; username: string; role: Account["role"]; displayName: string | null; email: string | null; emailVerified: boolean; expires_at: Date; last_seen_at: Date;
    }>(
      `SELECT s.id, s.user_id, u.username, u.display_name AS "displayName", u.email, u.email_verified_at IS NOT NULL AS "emailVerified", u.role, s.expires_at, s.last_seen_at
       FROM suite_workbench.auth_sessions s JOIN suite_workbench.auth_users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > $2 AND u.status='active' AND u.deleted_at IS NULL`, [tokenHash, now],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id, user: publicUser({ ...row, id: row.user_id }),
      expiresAt: row.expires_at, lastSeenAt: row.last_seen_at,
    };
  }

  async revokeSessionByTokenHash(tokenHash: string, now: Date) {
    await this.db.query(
      "UPDATE suite_workbench.auth_sessions SET revoked_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL",
      [tokenHash, now],
    );
  }

  async touchSession(sessionId: string, now: Date) {
    await this.db.query(
      "UPDATE suite_workbench.auth_sessions SET last_seen_at = $2 WHERE id = $1 AND last_seen_at < $2",
      [sessionId, now],
    );
  }
}
