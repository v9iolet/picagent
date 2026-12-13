import type { AuthRepository } from "@picagent/core/auth/types";
import { MemoryAuthRepository } from "@picagent/core/repositories/memory-auth-repository";
import { createSuiteStudioApp } from "@picagent/api/app";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Client, type QueryResultRow } from "pg";
import { AuthService, loadAuthServiceOptionsFromEnv } from "@picagent/core/auth/auth-service";
import { hashCaptchaCode } from "@picagent/core/auth/captcha";
import { loadPostgresConfig } from "@picagent/core/config";
import { PostgresAuthRepository } from "@picagent/core/repositories/postgres-auth-repository";

const skip = process.env.PG_CONTRACT_TEST !== "1";
const migration = new URL("../db/migrations/054_admin_auth_and_captcha.sql", import.meta.url);

function isolatedDatabase(client: Client, schema: string) {
  // Concurrent repository calls share one transaction. Queue individual statements, so their
  // continuations may interleave without issuing parallel queries on a single pg Client.
  let pending = Promise.resolve();
  const db = {
    query<Row extends QueryResultRow>(sql: string, values?: unknown[]) {
      assert.doesNotMatch(sql, /\bpublic\b"?\s*\.|\b(?:COMMIT|ROLLBACK|ABORT|END\s+(?:TRANSACTION|WORK)|SET\s+(?:LOCAL\s+|SESSION\s+)?search_path)\b|(?:^|;)\s*END\s*;/i);
      const result = pending.then(() => client.query<Row>(sql.replace(/\bsuite_workbench\b/g, schema), values));
      pending = result.then(() => {}, () => {});
      return result;
    },
  };
  return {
    ...db,
    async connect() {
      return {
        query<Row extends QueryResultRow>(sql: string, values?: unknown[]) {
          if (sql === "BEGIN") return client.query<Row>("SAVEPOINT auth_operation");
          if (sql === "COMMIT") return client.query<Row>("RELEASE SAVEPOINT auth_operation");
          if (sql === "ROLLBACK") return client.query<Row>("ROLLBACK TO SAVEPOINT auth_operation");
          return db.query<Row>(sql, values);
        },
        release() {},
      };
    },
  };
}

async function withAuthSchema(run: (db: ReturnType<typeof isolatedDatabase>, schema: string) => Promise<void>) {
  const client = new Client({ ...loadPostgresConfig(), connectionTimeoutMillis: 10_000 });
  const schema = `contract_auth_${randomUUID().replaceAll("-", "")}`;
  try {
    await client.connect();
    await client.query("BEGIN");
    try {
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET LOCAL search_path TO ${schema}`);
      const db = isolatedDatabase(client, schema);
      await db.query(await readFile(migration, "utf8"));
      await db.query(await readFile(new URL("../db/migrations/061_multi_user_auth.sql", import.meta.url), "utf8"));
      await run(db, schema);
    } finally {
      await client.query("ROLLBACK");
    }
  } finally {
    await client.end();
  }
}

test("054 replays with populated auth tables and admin sync only updates an existing password on request", { skip }, async () => {
  await withAuthSchema(async (db, schema) => {
    const repo = new PostgresAuthRepository(db);
    await repo.upsertAdminUser("operator", "first");
    const original = await repo.findUserByUsername("operator");
    assert.ok(original);
    await db.query("UPDATE suite_workbench.auth_users SET updated_at = '2000-01-01T00:00:00Z'");
    await repo.upsertAdminUser("operator", "ignored");
    const user = await db.query("SELECT password_hash, updated_at FROM suite_workbench.auth_users");
    assert.deepEqual(user.rows, [{ password_hash: "first", updated_at: new Date("2000-01-01T00:00:00Z") }]);
    await repo.upsertAdminUser("operator", "changed", { updateExistingPassword: true });
    assert.equal((await repo.findUserByUsername("operator"))?.id, original.id);
    const synced = await db.query("SELECT password_hash, updated_at FROM suite_workbench.auth_users");
    assert.equal(synced.rows[0].password_hash, "changed");
    assert.ok(synced.rows[0].updated_at > user.rows[0].updated_at);

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 1000);
    await repo.createCaptcha(randomUUID(), "challenge hash", expiresAt);
    await repo.createSession({ userId: original.id, tokenHash: "token hash", now, expiresAt });
    async function snapshot() {
      const rows = [];
      for (const table of ["auth_users", "auth_captchas", "auth_sessions"]) {
        rows.push((await db.query(`SELECT * FROM suite_workbench.${table} ORDER BY id`)).rows);
      }
      return rows;
    }
    const before = await snapshot();
    await db.query(await readFile(migration, "utf8"));
    assert.deepEqual(await snapshot(), before);
    const indices = await db.query("SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND indexname LIKE 'idx_auth_%' ORDER BY indexname", [schema]);
    assert.deepEqual(indices.rows.map((row) => row.indexname), ["idx_auth_captchas_expires_at", "idx_auth_sessions_active"]);
  });
});

test("PG consumes a captcha once, distinguishes expiry and stores only hashes through the session lifecycle", { skip }, async () => {
  await withAuthSchema(async (db) => {
    const repo = new PostgresAuthRepository(db);
    let time = Date.UTC(2026, 0, 1);
    const now = () => new Date(time);
    const options = {
      ...loadAuthServiceOptionsFromEnv({}), adminPassword: "contract password", generateCaptchaCode: () => "AB2Z",
      now, captchaTtlSeconds: 3, sessionTtlHours: 1,
    };
    const service = new AuthService(repo, options);
    await service.ensureDefaultAdmin();
    const captcha = await service.createCaptcha();
    const { rows } = await db.query("SELECT code_hash, expires_at, used_at FROM suite_workbench.auth_captchas WHERE id = $1", [captcha.captchaId]);
    assert.deepEqual(rows, [{
      code_hash: hashCaptchaCode(captcha.captchaId, "AB2Z"), expires_at: new Date(captcha.expiresAt), used_at: null,
    }]);
    const input = {
      username: "admin", password: options.adminPassword, captchaId: captcha.captchaId, captchaCode: "ab2z",
      ipAddress: "192.0.2.1", userAgent: "contract",
    };
    const results = await Promise.all([service.login(input), service.login(input)]);
    const successes = results.filter((result) => result.ok);
    assert.equal(successes.length, 1);
    assert.deepEqual(results.find((result) => !result.ok), { ok: false, code: "INVALID_CAPTCHA", status: 400 });
    const { setCookie, user, expiresAt } = successes[0];
    const headers = { cookie: setCookie.split(";")[0] };
    const token = headers.cookie.split("=")[1];
    const stored = await db.query("SELECT id, token_hash, user_agent, ip_address FROM suite_workbench.auth_sessions");
    assert.deepEqual(stored.rows, [{
      id: stored.rows[0].id, token_hash: createHash("sha256").update(token).digest("hex"), user_agent: "contract", ip_address: "192.0.2.1",
    }]);
    const snapshot = { authenticated: true, sessionId: stored.rows[0].id, expiresAt, user };
    assert.deepEqual(await service.authenticateHeaders(headers), snapshot);

    const unused = await service.createCaptcha();
    time += 3000;
    assert.deepEqual(await service.login({ ...input, captchaId: unused.captchaId }), { ok: false, code: "CAPTCHA_EXPIRED", status: 400 });
    for (const id of [captcha.captchaId, "invalid uuid", randomUUID()]) {
      assert.deepEqual(await repo.consumeCaptcha(id, now()), { status: "missing_or_used" });
    }
    time += 600_000;
    const fresh = await service.createCaptcha();
    assert.deepEqual(await repo.consumeCaptcha(unused.captchaId, now()), { status: "missing_or_used" });
    assert.deepEqual(await service.authenticateHeaders(headers), snapshot);
    const touched = await db.query("SELECT last_seen_at FROM suite_workbench.auth_sessions WHERE id = $1", [snapshot.sessionId]);
    assert.deepEqual(touched.rows, [{ last_seen_at: now() }]);
    const second = await service.login({ ...input, captchaId: fresh.captchaId });
    assert.ok(second.ok);
    assert.match(await service.logout(headers, false), /Max-Age=0/);
    assert.deepEqual(await service.authenticateHeaders(headers), { authenticated: false, user: null });
    const other = { cookie: second.setCookie.split(";")[0] };
    assert.equal((await service.authenticateHeaders(other)).authenticated, true);
    time = Date.parse(second.expiresAt);
    assert.deepEqual(await service.authenticateHeaders(other), { authenticated: false, user: null });
  });
});

test("061 permanently reserves soft-deleted identities and blocks disabled or deleted accounts and sessions", { skip }, async () => {
  await withAuthSchema(async db => {
    const repo = new PostgresAuthRepository(db);
    let emailCode = "";
    const service = new AuthService(repo, { generateCaptchaCode: () => "AB2Z",
      emailSender: { async send(_to, _purpose, code) { emailCode = code; } } });
    const app = createSuiteStudioApp({ repository: new MemorySuiteRepository(), storage: new MemoryStorage(), authService: service });
    async function challenge() {
      return { captchaCode: "AB2Z", captchaId: (await service.createCaptcha()).captchaId };
    }
    const email = "other@example.org";
    const password = "example-password";
    const username = "other";
    await service.sendCode({ ...await challenge(), email, purpose: "register" }, {});
    const stored = await db.query("SELECT id, code_hash FROM suite_workbench.auth_email_codes");
    assert.equal(stored.rows[0].code_hash, createHash("sha256").update(`${stored.rows[0].id}:${email}:register:${emailCode}`).digest("hex"));
    await assert.rejects(service.register({ email, password, username, emailCode: "wrong" }, {}), { code: "INVALID_EMAIL_CODE" });
    assert.equal((await db.query("SELECT attempt_count FROM suite_workbench.auth_email_codes")).rows[0].attempt_count, 1);
    const signedIn = await service.register({ email, password, username, emailCode }, {});
    const headers = { cookie: signedIn.setCookie.split(";")[0] };
    assert.equal((await service.authenticateHeaders(headers)).authenticated, true);
    await db.query("UPDATE suite_workbench.auth_users SET status='disabled'");
    const disabled = await app.request("POST", "/api/auth/login", { body: { identifier: email, password, ...await challenge() } });
    assert.equal(disabled.status, 403);
    assert.ok("error" in disabled.body && disabled.body.error.code === "ACCOUNT_DISABLED");
    assert.equal((await app.request("GET", "/api/suites", { headers })).status, 401);
    await assert.rejects(service.resetPassword({ email, newPassword: password, emailCode }), { code: "ACCOUNT_DISABLED" });
    await db.query("UPDATE suite_workbench.auth_users SET status='active', deleted_at=now()");
    const deleted = await app.request("POST", "/api/auth/login", { body: { username, password, ...await challenge() } });
    assert.equal(deleted.status, 401);
    assert.ok("error" in deleted.body && deleted.body.error.code === "INVALID_CREDENTIALS");
    assert.equal((await app.request("GET", "/api/suites", { headers })).status, 401);
    for (const [fields, expected] of [
      [{}, "EMAIL_CODE_REQUIRED"], [{ emailCode: "   " }, "EMAIL_CODE_REQUIRED"], [{ emailCode: "123456" }, "INVALID_EMAIL_CODE"],
    ] as const) {
      const result = await app.request("POST", "/api/auth/password/reset", { body: { email, newPassword: password, ...fields } });
      assert.equal(result.status, 400);
      assert.ok("error" in result.body && result.body.error.code === expected);
    }
    for (const [name, mail] of [[username.toUpperCase(), "unused@example.org"], ["unused", email.toUpperCase()]]) {
      await assert.rejects(repo.transaction(tx => tx.createUser(name, null, mail, "fixture", new Date())), { status: 409 });
    }
    emailCode = "";
    await service.sendCode({ ...await challenge(), email, purpose: "reset_password" }, {});
    assert.equal(emailCode, "");
  });
});

test("PG persists email binding and passwords, preserving only the current session until recovery", { skip }, async () => {
  await withAuthSchema(async db => {
    const repo = new PostgresAuthRepository(db);
    const email = "operator@example.org";
    const initialPassword = "first-password";
    let emailCode = "";
    const service = new AuthService(repo, { ...loadAuthServiceOptionsFromEnv({}), adminPassword: initialPassword,
      generateCaptchaCode: () => "AB2Z", emailSender: { async send(to, _purpose, code) {
        assert.equal(to, email);
        emailCode = code;
      } } });
    await service.ensureDefaultAdmin();
    async function challenge() {
      return { captchaId: (await service.createCaptcha()).captchaId, captchaCode: "AB2Z" };
    }
    async function login(password: string) {
      const result = await service.login({ username: "admin", password, ...await challenge() });
      assert.ok(result.ok);
      return { cookie: result.setCookie.split(";")[0] };
    }
    const current = await login(initialPassword);
    const beforeBind = await login(initialPassword);
    await service.sendCode({ purpose: "bind_email", email, ...await challenge() }, current);
    await service.bindEmail({ email, emailCode }, current);
    assert.equal((await repo.findUserByEmail(email))?.emailVerified, true);
    assert.equal((await service.authenticateHeaders(beforeBind)).authenticated, false);
    const beforeChange = await login(initialPassword);
    // Previously stored emails can use mixed case.
    await db.query("UPDATE suite_workbench.auth_users SET email=upper(email)");
    await service.sendCode({ purpose: "change_password", ...await challenge() }, current);
    await service.changePassword({ currentPassword: initialPassword, newPassword: "second-password", emailCode }, current);
    assert.equal((await service.authenticateHeaders(current)).authenticated, true);
    assert.equal((await service.authenticateHeaders(beforeChange)).authenticated, false);
    const beforeReset = await login("second-password");
    await service.sendCode({ purpose: "reset_password", email, ...await challenge() }, {});
    await service.resetPassword({ email, newPassword: "third-password", emailCode });
    assert.equal((await service.authenticateHeaders(current)).authenticated, false);
    assert.equal((await service.authenticateHeaders(beforeReset)).authenticated, false);
    const afterReset = await login("third-password");
    await db.query("UPDATE suite_workbench.auth_users SET email_verified_at=NULL");
    await assert.rejects(service.sendCode({ purpose: "change_password", ...await challenge() }, afterReset), { code: "USER_EMAIL_NOT_BOUND" });
    await service.changePassword({ currentPassword: "third-password", newPassword: "fourth-password" }, afterReset);
    await login("fourth-password");
  });
});

test("PG consumes a code on the fifth wrong attempt and stores only a consumed placeholder for a disabled recipient", { skip }, async () => {
  await withAuthSchema(async db => {
    const repo = new PostgresAuthRepository(db);
    const now = new Date();
    let delivered = "";
    const service = new AuthService(repo, { now: () => now, generateCaptchaCode: () => "AB2Z",
      emailSender: { async send(_to, _purpose, code) { delivered = code; } } });
    const email = "reader@example.org";
    async function send(purpose: string) {
      return service.sendCode({ purpose, email, captchaId: (await service.createCaptcha()).captchaId, captchaCode: "AB2Z" }, {});
    }
    await send("register");
    const register = (emailCode: string) => service.register({ username: "reader", email, emailCode, password: "reader-password" }, {});
    const wrong = delivered === "000000" ? "000001" : "000000";
    for (let count = 1; count <= 5; count++) {
      await assert.rejects(register(wrong), { code: "INVALID_EMAIL_CODE" });
      const attempts = await db.query("SELECT attempt_count, consumed_at FROM suite_workbench.auth_email_codes WHERE purpose='register'");
      assert.deepEqual(attempts.rows, [{ attempt_count: count, consumed_at: count === 5 ? now : null }]);
    }
    await assert.rejects(register(delivered), { code: "INVALID_EMAIL_CODE" });

    await repo.createUser("reader", null, email, "fixture", now);
    await db.query("UPDATE suite_workbench.auth_users SET status='disabled'");
    delivered = "";
    assert.deepEqual(await send("reset_password"), { sent: true, cooldownSeconds: 90 });
    assert.equal(delivered, "");
    const placeholder = await db.query("SELECT created_at, consumed_at FROM suite_workbench.auth_email_codes WHERE purpose='reset_password'");
    assert.deepEqual(placeholder.rows, [{ created_at: now, consumed_at: now }]);
    await assert.rejects(send("reset_password"), { code: "EMAIL_CODE_COOLDOWN", details: { retryAfterSeconds: 90 } });
  });
});

async function verifyEmailCodeLimits(repo: AuthRepository) {
  const start = Date.now();
  let time = start;
  const delivered: string[] = [];
  const service = new AuthService(repo, {
    ...loadAuthServiceOptionsFromEnv({}), now: () => new Date(time), generateCaptchaCode: () => "AB2Z",
    emailSender: { async send(_to, _purpose, code) { delivered.push(code); } },
  });
  const email = "absent@example.org";
  async function send(purpose: string, address = email) {
    const { captchaId } = await service.createCaptcha();
    return service.sendCode({ purpose, email: address, captchaId, captchaCode: "AB2Z" }, {});
  }
  await send("register");
  time += 89_000;
  await assert.rejects(send("register"), { status: 429, code: "EMAIL_CODE_COOLDOWN", details: { retryAfterSeconds: 1 } });
  time += 1_000;
  assert.deepEqual(await send("register"), { sent: true, cooldownSeconds: 90 });
  time += 300_000;
  await assert.rejects(service.register({ username: "example", email, emailCode: delivered[1], password: "example-password" }, {}),
    { code: "EMAIL_CODE_EXPIRED" });
  for (let i = 0; i < 8; i++) {
    await send("reset_password", email.toUpperCase());
    time += 90_000;
  }
  assert.equal(delivered.length, 2);
  time = start + 86_400_000 - 1;
  await assert.rejects(send("register"), { status: 429, code: "TOO_MANY_EMAIL_CODES_TODAY" });
  time++;
  assert.deepEqual(await send("register"), { sent: true, cooldownSeconds: 90 });
}

test("内存发码遵守冷却、过期和跨用途的滚动 24 小时上限", () => verifyEmailCodeLimits(new MemoryAuthRepository()));
test("PG 发码遵守冷却、过期和跨用途的滚动 24 小时上限", { skip }, () =>
  withAuthSchema(db => verifyEmailCodeLimits(new PostgresAuthRepository(db))));
