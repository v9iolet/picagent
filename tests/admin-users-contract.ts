import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { AdminUserList, AdminUserSummary } from "@picagent/shared/admin-users";
import { createSuiteStudioApp, type AppResponse } from "@picagent/api/app";
import { AuthService, loadAuthServiceOptionsFromEnv } from "@picagent/core/auth/auth-service";
import type { AuthRepository } from "@picagent/core/auth/types";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";

function data<T>(response: AppResponse, status = 200) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.ok("data" in response.body);
  return response.body.data as T;
}

function error(response: AppResponse | null, status: number, code: string) {
  assert.equal(response?.status, status);
  assert.ok(response && "error" in response.body);
  assert.equal(response.body.error.code, code);
}

export async function exerciseAdminUsers(repo: AuthRepository, pool?: Pool) {
  const password = "password-123";
  const authService = new AuthService(repo, { ...loadAuthServiceOptionsFromEnv({}), adminPassword: password,
    generateCaptchaCode: () => "AB2Z", emailSender: { async send() { assert.fail("unexpected email"); } } });
  const adminId = await authService.ensureDefaultAdmin();
  assert.ok(adminId);
  const app = createSuiteStudioApp({ authService, repository: new MemorySuiteRepository(), storage: new MemoryStorage() });
  async function signIn(username: string, secret = password) {
    const { captchaId } = await authService.createCaptcha();
    return app.request("POST", "/api/auth/login", { body: { username, password: secret, captchaId, captchaCode: "AB2Z" } });
  }
  async function cookie(username: string, secret = password) {
    const result = await signIn(username, secret);
    data(result);
    return result.headers!["set-cookie"].split(";")[0];
  }
  let admin = await cookie("admin");
  const base = "/api/admin/users";
  async function request(method: string, suffix = "", body?: unknown, session = admin) {
    const result = await app.request(method, base + suffix, { headers: { cookie: session }, body });
    assert.equal(result.headers?.["cache-control"], "no-store");
    return result;
  }
  const list = async (suffix = "") => data<AdminUserList>(await request("GET", suffix));
  const user = data<AdminUserSummary>(await request("POST", "", { username: "member", password, email: "MEMBER@example.org", displayName: "Designer 100%" }), 201);
  const { id } = user;
  const target = "/" + id;
  assert.equal(user.emailVerified, true);
  assert.equal(user.lastLoginAt, null);
  let member = await cookie(user.username);
  const alive = async (session: string) => (await app.request("GET", "/api/suites", { headers: { cookie: session } })).status;
  for (const [method, suffix] of [["GET",""],["POST",""],["PATCH",target+"/status"],["POST",target+"/reset-password"],["POST",target+"/revoke-sessions"],["DELETE",target]]) {
    error(await request(method, suffix, {}, ""), 401, "UNAUTHORIZED");
    error(await request(method, suffix, {}, member), 403, "FORBIDDEN");
  }
  if (pool) {
    await pool.query(`INSERT INTO suite_workbench.suites(id,name,status,created_at,updated_at,owner_user_id,deleted_at)
      VALUES(gen_random_uuid(),'private title','draft',now(),now(),$1,null),(gen_random_uuid(),'deleted','draft',now(),now(),$1,now())`, [id]);
    await pool.query(`INSERT INTO suite_workbench.product_cards(id,name,selling_points_json,specifications,materials_craft,audience_scenarios,package_contents,owner_user_id)
      VALUES(gen_random_uuid(),'private title','["point"]','spec','craft','audience','box',$1)`, [id]);
  } else {
    data(await app.request("POST", "/api/suites", { headers: { cookie: member, "idempotency-key": "suite" }, body: { name: "private title" } }), 201);
    const removed = data<{ id: string }>(await app.request("POST", "/api/suites", {
      headers: { cookie: member, "idempotency-key": "deleted-suite" }, body: { name: "deleted" },
    }), 201);
    data(await app.request("DELETE", "/api/suites/" + removed.id, { headers: { cookie: member } }));
    data(await app.request("POST", "/api/product-cards", { headers: { cookie: member }, body: {
      name: "private title", sellingPoints: ["point"], specifications: "spec", materialsCraft: "craft", audienceScenarios: "audience", packageContents: "box",
    } }), 201);
  }
  await repo.createSession({ userId: id, tokenHash: "expired-session-fixture", now: new Date(0), expiresAt: new Date(1) });
  const adminRow = (await list("?role=admin")).items[0];
  assert.deepEqual(adminRow.stats, { productCardCount: 0, suiteBatchCount: 0 });
  for (const keyword of ["MBER", "SIGNER", "EXAMPLE"]) {
    const page = await list("?role=user&status=active&query=" + keyword);
    assert.equal(page.total, 1);
    assert.deepEqual(page.items[0].stats, { productCardCount: 1, suiteBatchCount: 1 });
    assert.equal(page.items[0].activeSessionCount, 1);
    assert.ok(page.items[0].lastSeenAt);
    assert.deepEqual(Object.keys(page.items[0]).sort(), ["id","username","displayName","email","emailVerified","role","status",
      "deletedAt","createdAt","lastLoginAt","lastSeenAt","activeSessionCount","stats"].sort());
    assert.doesNotMatch(JSON.stringify(page), /password|tokenHash|private title/i);
    assert.deepEqual(page.summary, { totalActive: 2, totalDisabled: 0, totalAdmins: 1 });
  }
  assert.deepEqual((await list("?query=%25")).items.map(row => row.id), [id]);
  assert.equal((await list("?pageSize=1&page=2")).items.length, 1);
  assert.equal((await list("?pageSize=1&page=3")).items.length, 0);
  for (const suffix of ["?pageSize=101", "?page=0", "?status=bad", "?role=bad"]) error(await request("GET", suffix), 400, "INVALID_AUTH_INPUT");
  for (const fields of [{ username: "x" }, { password: "short" }, { role: "operator" }, { email: "bad-email" }]) {
    error(await request("POST", "", { username: "newuser", password, ...fields }), 400, "INVALID_AUTH_INPUT");
  }
  const status = (id: string, status: string) => request("PATCH", "/" + id + "/status", { status });
  error(await status("bad-id", "disabled"), 404, "USER_NOT_FOUND");
  error(await status("00000000-0000-0000-0000-000000000000", "active"), 404, "USER_NOT_FOUND");
  data(await status(id, "disabled"));
  assert.equal(await alive(member), 401);
  error(await signIn("member"), 403, "ACCOUNT_DISABLED");
  assert.equal((await list("?status=disabled")).items[0].id, id);
  data(await status(id, "active"));
  member = await cookie("member");
  data(await request("POST", target + "/reset-password", { newPassword: "changed-password" }));
  assert.equal(await alive(member), 401);
  member = await cookie("member", "changed-password");
  const { temporaryPassword } = data<{ temporaryPassword: string }>(await request("POST", target + "/reset-password", { generateTemporary: true }));
  assert.match(temporaryPassword, /^(?=.*[A-Z])(?=.*[a-z])(?=.*\d)[A-Za-z\d]{12}$/);
  assert.equal(await alive(member), 401);
  member = await cookie("member", temporaryPassword);
  assert.deepEqual(data(await request("POST", target + "/revoke-sessions")), { revokedCount: 1 });
  assert.equal(await alive(member), 401);
  member = await cookie("member", temporaryPassword);
  error(await request("DELETE", target, { confirmUsername: "MEMBER" }), 400, "USERNAME_CONFIRMATION_MISMATCH");
  data(await request("DELETE", target, { confirmUsername: "member" }));
  assert.equal(await alive(member), 401);
  error(await signIn("member", temporaryPassword), 401, "INVALID_CREDENTIALS");
  assert.equal((await list("?role=user")).total, 0);
  assert.deepEqual((await list("?status=deleted")).items[0].stats, { productCardCount: 1, suiteBatchCount: 1 });
  error(await status(id, "active"), 409, "USER_ALREADY_DELETED");
  error(await request("POST", target + "/reset-password", { generateTemporary: true }), 409, "USER_ALREADY_DELETED");
  for (const [username, email, code] of [["MEMBER","other@example.org","USERNAME_ALREADY_IN_USE"],["other","MEMBER@example.org","EMAIL_ALREADY_IN_USE"]]) {
    const body = { username, email, password };
    error(await request("POST", "", body), 409, code);
    error(await app.request("POST", "/api/auth/register", { body }), 409, code);
  }
  error(await status(adminId, "disabled"), 400, "CANNOT_MODIFY_SELF");
  error(await request("DELETE", "/" + adminId, { confirmUsername: "admin" }), 400, "CANNOT_MODIFY_SELF");
  error(await request("POST", "/" + adminId + "/revoke-sessions"), 400, "CANNOT_REVOKE_CURRENT_ADMIN_SESSION");
  const otherDevice = await cookie("admin");
  data(await request("POST", "/" + adminId + "/reset-password", { newPassword: "admin-password" }));
  assert.equal(await alive(otherDevice), 401);
  assert.equal(await alive(admin), 200);

  const staleDevice = await cookie("admin", "admin-password");
  const staleWrite = await app.requestHttp("POST", new URL(base, "http://localhost"), { cookie: staleDevice }, async () => {
    await authService.logout({ cookie: staleDevice }, false);
    return Buffer.from(JSON.stringify({ username: "unexpected", password }));
  });
  error(staleWrite, 401, "UNAUTHORIZED");

  // Both requests have already authenticated before the other administrator disables the caller.
  // Holding the HTTP body lets us exercise that ordering even with a single PG test connection.
  const second = data<AdminUserSummary>(await request("POST", "", { username: "operator", displayName: "ops_team", email: "  \t ", password, role: "admin" }), 201);
  assert.equal(second.email, null);
  assert.equal(second.emailVerified, false);
  assert.deepEqual((await list("?query=_")).items.map(row => row.id), [second.id]);
  const operator = await cookie("operator");
  for (const deleting of [false, true]) {
    const method = deleting ? "DELETE" : "PATCH";
    const url = new URL(base + "/" + second.id + (deleting ? "" : "/status"), "http://localhost");
    const result = await app.requestHttp(method, url, { cookie: admin }, async () => {
      data(await request("PATCH", "/" + adminId + "/status", { status: "disabled" }, operator));
      return Buffer.from(JSON.stringify(deleting ? { confirmUsername: "operator" } : { status: "disabled" }));
    });
    error(result, 409, "LAST_ACTIVE_ADMIN_REQUIRED");
    assert.equal(await authService.ensureDefaultAdmin(), null);
    data(await request("PATCH", "/" + adminId + "/status", { status: "active" }, operator));
    if (!deleting) {
      // The re-enabled original admin needs a new session for the next administrative request.
      admin = await cookie("admin", "admin-password");
    }
  }
  data(await request("DELETE", "/" + adminId, { confirmUsername: "admin" }, operator));
  assert.equal(await authService.ensureDefaultAdmin(), null);
  await app.dispose();
}
