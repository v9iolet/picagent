import { seedVersions } from "./workspace-isolation-fixture.js";
import { MemoryTaskRepository } from "@picagent/core/repositories/memory-task-repository";
import assert from "node:assert/strict";
import test from "node:test";
import { createSuiteStudioApp, type AppResponse } from "@picagent/api/app";
import { AuthService, loadAuthServiceOptionsFromEnv } from "@picagent/core/auth/auth-service";
import { authRequestMeta, trustProxyFromEnv, type ConnectionMeta } from "@picagent/core/auth/request-meta";
import { dispatchJsonRequest } from "@picagent/api/http/json-request";
import { createImageEditorApi } from "@picagent/api/image-editor-api";
import { ImageEditorService, MemoryImageEditorRepository } from "@picagent/core/image-editor";
import { dispatchInputImageUpload } from "@picagent/api/multipart";
import { MemoryAuthRepository } from "@picagent/core/repositories/memory-auth-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const listingUpload = "/api/listing-copies/draft/input-images";
const editorUpload = "/api/image-editor/sessions/parent/versions/source/restore-inputs";
const credentials = { username: "admin", password: "fixture password", captchaCode: "AB2Z" };
const anonymous = { authEnabled: true, authenticated: false, user: null };

function studio(authService?: AuthService, repository = new MemorySuiteRepository(), taskRepository = new MemoryTaskRepository()) {
  const storage = new MemoryStorage();
  const editor = new ImageEditorService(new MemoryImageEditorRepository(), async () => null, storage, async () => null);
  return createSuiteStudioApp({
    repository, taskRepository, storage, imageEditorApi: createImageEditorApi(editor), authService, trustProxy: "auto",
  });
}

function assertError(response: AppResponse | null, status: number, code: string) {
  assert.ok(response);
  assert.equal(response.status, status);
  assert.equal("error" in response.body && response.body.error.code, code);
  assert.equal(response.headers?.["cache-control"], "no-store");
}

function data<T>(response: AppResponse, status = 200) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.ok("data" in response.body);
  return response.body.data as T;
}

async function fixture(repository?: MemorySuiteRepository) {
  let time = Date.UTC(2026, 0, 1);
  const service = new AuthService(new MemoryAuthRepository(), {
    ...loadAuthServiceOptionsFromEnv({}), adminPassword: credentials.password, maxLoginFailures: 1,
    now: () => new Date(time), generateCaptchaCode: () => credentials.captchaCode,
  });
  await service.ensureDefaultAdmin();
  const suites = repository ?? new MemorySuiteRepository();
  const tasks = new MemoryTaskRepository();
  const app = studio(service, suites, tasks);
  async function captcha() {
    const response = await app.request("GET", "/api/auth/captcha?refresh=1");
    assert.equal(response.headers?.["cache-control"], "no-store");
    return data<{ captchaId: string }>(response).captchaId;
  }
  function login(body: Record<string, unknown>, headers: Record<string, string> = {}, meta: ConnectionMeta = {}) {
    return dispatchJsonRequest(app.request, "POST", new URL("http://localhost/api/auth/login"), headers,
      Buffer.from(JSON.stringify({ ...credentials, ...body })), meta);
  }
  return { app, captcha, login, service, suites, tasks, advance(ms: number) { time += ms; } };
}

test("HTTP 方法大小写统一，会话快照每次请求只读取一次", async t => {
  const { app, captcha, login, service } = await fixture();
  const loginResult = await login({ captchaId: await captcha() });
  const headers = { cookie: loginResult.headers!["set-cookie"].split(";")[0] };
  const spy = t.mock.method(service, "authenticateHeaders");
  const path = "/api/auth/session?refresh=1";
  const direct = await app.request("GET", path, { headers });
  assert.equal(spy.mock.callCount(), 1);
  const http = await app.requestHttp("get", new URL(path, "http://localhost"), headers, async () => assert.fail("GET 不应读取请求体"));
  assert.ok(http);
  assert.deepEqual(data(http), data(direct));
  assert.equal(spy.mock.callCount(), 2);
});

test("without an auth service the offline app stays signed in and business routes stay accessible", async () => {
  const app = studio();
  const session = await app.request("GET", "/api/auth/session");
  assert.deepEqual(data(session), { authEnabled: false, authenticated: true, user: null });
  assert.equal(session.headers?.["cache-control"], "no-store");
  assert.equal((await app.request("GET", "/api/suites")).status, 200);
  assertError(await app.request("GET", "/api/auth/captcha"), 404, "NOT_FOUND");
  assertError(await app.request("POST", "/api/auth/login"), 404, "NOT_FOUND");
  const logout = await app.request("POST", "/api/auth/logout");
  assert.deepEqual(data(logout), { ok: true });
  assert.deepEqual(logout.headers, { "cache-control": "no-store" });
});

test("private routes require a session, including before multipart parsing and direct file access", async () => {
  const { app } = await fixture();
  const session = await app.request("GET", "/api/auth/session?refresh=1");
  assert.deepEqual(data(session), anonymous);
  assert.equal(session.headers?.["cache-control"], "no-store");
  for (const path of [
    "/api/suites", "/api/model-settings", "/api/product-cards", "/api/listing-copies",
    "/api/product-onboarding/sessions", "/api/image-editor/capabilities", "/api/health", "/api/unknown",
    "/api/suites/s/input-images/i/original", "/api/suites/s/input-images/i/preview/original",
    "/api/suites/s/delivery/export", "/api/auth/session/", "/api/auth/session/extra", "/api/auth/login", "/api/auth/logout",
  ]) assertError(await app.request("GET", path), 401, "UNAUTHORIZED");
  for (const path of ["/api/auth/session", "/api/auth/captcha", "/api/model-settings/channels"]) {
    assertError(await app.request("POST", path), 401, "UNAUTHORIZED");
  }
  for (const path of ["/api/suites/s/input-images", listingUpload, editorUpload]) {
    assertError(await dispatchInputImageUpload(app, path, Buffer.alloc(0), {}), 401, "UNAUTHORIZED");
  }
  for (const response of await Promise.all([
    app.upload("s", { filename: "x", bytes: png, mimeType: "image/png" }), app.preview("s", "i", "original"),
    app.previewBaseVersion("s", "i", "v"), app.previewTaskVersion("t", "v", true), app.previewLibraryResource("r"),
    app.previewReverseReference("p", "r"), app.previewReplicaReference("s", "r"),
  ])) assertError(response, 401, "UNAUTHORIZED");
});

test("the API guard covers mixed-case namespaces before any suite access", async (t) => {
  const repository = new MemorySuiteRepository();
  const get = t.mock.method(repository, "getSuite");
  const list = t.mock.method(repository, "listSuites");
  const { app, captcha, login } = await fixture(repository);
  const suiteId = "ABCDE123-4567-489A-8BCD-0123456789AB";
  const cases = [
    ["POST", `/API/aplus/${suiteId}/confirm`],
    ["GET", `/API/aplus/${suiteId}/studio-state`],
    ["PATCH", `/ApI/aplus/${suiteId}/plan`],
    ["GET", "/API/suites"],
    ["GET", "/API/auth/session"],
    ["GET", "/api?probe=1"],
  ];
  for (const [method, path] of cases) {
    assertError(await app.request(method, path), 401, "UNAUTHORIZED");
  }
  for (const path of ["/apiary", "/login"]) {
    assert.equal((await app.request("GET", path)).status, 404);
  }
  const result = await login({ captchaId: await captcha() });
  const headers = { cookie: result.headers!["set-cookie"].split(";")[0] };
  for (const [method, path] of cases) {
    const response = await app.request(method, path, { headers });
    assert.equal(response.status, 404);
    assert.equal("error" in response.body && response.body.error.code, "NOT_FOUND");
  }
  assert.equal(get.mock.callCount(), 0);
  assert.equal(list.mock.callCount(), 0);

  // Uppercase hexadecimal digits still identify a suite on the canonical A+ route.
  await app.request("GET", `/api/aplus/${suiteId}/studio-state`, { headers });
  assert.deepEqual(get.mock.calls.map((call) => call.arguments), [[suiteId]]);
});

test("unknown auth paths and method mismatches disable caching even after login", async () => {
  const { app, captcha, login } = await fixture();
  const result = await login({ captchaId: await captcha() });
  const headers = { cookie: result.headers!["set-cookie"].split(";")[0] };
  for (const [method, path] of [
    ["GET", "/api/auth?probe=1"], ["GET", "/api/auth/missing"], ["POST", "/api/auth/session"],
  ]) {
    assertError(await app.request(method, path), 401, "UNAUTHORIZED");
    assertError(await app.request(method, path, { headers }), 404, "NOT_FOUND");
  }
});

test("login rejects invalid, replayed and expired challenges, then limits password failures by direct peer", async () => {
  const { captcha, login, advance } = await fixture();
  const captchaId = await captcha();
  assertError(await login({ captchaId, captchaCode: "wrong" }), 400, "INVALID_CAPTCHA");
  assertError(await login({ captchaId }), 400, "INVALID_CAPTCHA");
  const expired = await captcha();
  advance(180_000);
  assertError(await login({ captchaId: expired }), 400, "CAPTCHA_EXPIRED");
  const peer = { remoteAddress: "203.0.113.23" };
  assertError(await login({ captchaId: await captcha(), password: "wrong" }, { "X-Forwarded-For": "192.0.2.1" }, peer), 401, "INVALID_CREDENTIALS");
  assertError(await login({ captchaId: await captcha(), ipAddress: "192.0.2.2" }, { "X-Forwarded-For": "192.0.2.2" }, peer), 429, "TOO_MANY_LOGIN_ATTEMPTS");
});

test("the session cookie unlocks API reads, three file uploads and the original preview until logout", async () => {
  const { app, captcha, login, suites, tasks } = await fixture();
  const peer = { remoteAddress: "203.0.113.24" };
  const result = await login({ captchaId: ` ${await captcha()} `, isSecureRequest: true }, { "X-Forwarded-Proto": "https" }, peer);
  const signedIn = data<{ authenticated: boolean; expiresAt: string; user: { id: string; username: string; role: string } }>(result);
  assert.deepEqual(signedIn, {
    authenticated: true, user: { id: signedIn.user.id, displayName: null, email: null, emailVerified: false, username: "admin", role: "admin" }, expiresAt: "2026-01-08T00:00:00.000Z",
  });
  assert.equal(result.headers?.["cache-control"], "no-store");
  const cookie = result.headers?.["set-cookie"] ?? "";
  assert.match(cookie, /^picagent_session=[a-f0-9]{64}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=604800$/);
  const headers = { cookie: cookie.split(";")[0] };
  const session = await app.request("GET", "/api/auth/session", { headers });
  assert.deepEqual(data(session), { authEnabled: true, ...signedIn });
  assert.equal((await app.request("GET", "/api/suites", { headers })).status, 200);
  const suite = data<{ id: string }>(await app.request("POST", "/api/suites", { headers, body: { name: "test" } }), 201);

  const form = new FormData();
  form.set("file", new Blob([Uint8Array.from(png)], { type: "image/png" }), "product.png");
  const encoded = new Response(form);
  const bytes = Buffer.from(await encoded.arrayBuffer());
  const uploadHeaders = { ...headers, "content-type": encoded.headers.get("content-type")! };
  const suiteUpload = `/api/suites/${suite.id}/input-images`;
  const uploaded = await app.requestHttp("post", new URL(suiteUpload, "http://localhost"), uploadHeaders, async () => bytes);
  assert.ok(uploaded);
  const { id: imageId } = data<{ id: string }>(uploaded, 201);
  const editSuite = data<{ id: string }>(await app.request("POST", "/api/suites", { headers, body: { name: "编辑" } }), 201);
  const source = await seedVersions(editSuite.id, suites, tasks, new MemoryImageEditorRepository(), new MemoryStorage(), "fixture");
  const ownedUpload = `/api/image-editor/sessions/${source.taskId}/versions/${source.versionId}/restore-inputs`;
  for (const path of [listingUpload, ownedUpload]) {
    const response = await dispatchInputImageUpload(app, path, bytes, uploadHeaders);
    assert.ok(response);
    data(response, 201);
  }
  const preview = `${suiteUpload}/${imageId}/original`;
  assert.deepEqual((await app.request("GET", preview, { headers })).raw, png);
  assert.deepEqual((await app.request("GET", `${suiteUpload}/${imageId}/preview/original`, { headers })).raw, png);
  const logout = await app.request("POST", "/api/auth/logout", { headers, encrypted: true });
  assert.deepEqual(data(logout), { ok: true });
  assert.equal(logout.headers?.["cache-control"], "no-store");
  assert.match(logout.headers?.["set-cookie"] ?? "", /^picagent_session=;.*Max-Age=0; Secure$/);
  assert.deepEqual(data(await app.request("GET", "/api/auth/session", { headers })), anonymous);
  assertError(await app.request("GET", "/api/suites", { headers }), 401, "UNAUTHORIZED");
  assertError(await app.request("GET", preview, { headers }), 401, "UNAUTHORIZED");
  for (const path of [suiteUpload, listingUpload, editorUpload]) {
    assertError(await dispatchInputImageUpload(app, path, bytes, uploadHeaders), 401, "UNAUTHORIZED");
  }
});

test("AUTH_TRUST_PROXY decides which peers can supply the client address and HTTPS state", () => {
  const headers = { "X-Forwarded-For": "192.0.2.1, 192.0.2.2", "X-Forwarded-Proto": "https, http", "User-Agent": "test" };
  for (const remoteAddress of ["127.0.0.1", "::1", "::ffff:127.0.0.1", "203.0.113.10", undefined]) {
    for (const setting of ["auto", "true", "false"]) {
      const trusted = setting === "true" || (setting === "auto" && !!remoteAddress && remoteAddress !== "203.0.113.10");
      assert.deepEqual(authRequestMeta(headers, { remoteAddress }, trustProxyFromEnv(setting)), {
        ipAddress: trusted ? "192.0.2.1" : remoteAddress, userAgent: "test", isSecureRequest: trusted,
      });
    }
  }
  assert.equal(authRequestMeta({}, { encrypted: true }, false).isSecureRequest, true);
});

async function emailFixture() {
  let time = Date.UTC(2026, 0, 1);
  const mail: { email: string; code: string }[] = [];
  const service = new AuthService(new MemoryAuthRepository(), {
    ...loadAuthServiceOptionsFromEnv({}), adminPassword: credentials.password, generateCaptchaCode: () => credentials.captchaCode,
    now: () => new Date(time), emailSender: { async send(email, _purpose, code) { mail.push({ email, code }); } },
  });
  await service.ensureDefaultAdmin();
  const app = studio(service);
  async function post(path: string, body: Record<string, unknown>, cookie = "") {
    const response = await app.request("POST", "/api/auth/" + path, { body, headers: { cookie } });
    assert.equal(response.headers?.["cache-control"], "no-store");
    return response;
  }
  async function challenge() {
    const { captchaId } = data<{ captchaId: string }>(await app.request("GET", "/api/auth/captcha"));
    return { captchaId, captchaCode: credentials.captchaCode };
  }
  async function send(purpose: string, email: string, cookie = "") {
    return post("email/send-code", { purpose, email, ...await challenge() }, cookie);
  }
  async function login(identifier: string, password: string) {
    return post("login", { identifier, password, ...await challenge() });
  }
  return { app, mail, send, post, challenge, login, advance(ms: number) { time += ms; } };
}

function cookieOf(response: AppResponse) {
  assert.match(response.headers?.["set-cookie"] ?? "", /picagent_session=.*; HttpOnly/);
  return response.headers!["set-cookie"].split(";")[0];
}

test("OTP issuance consumes captcha, enforces cooldown, expiry, supersession and five attempts", async () => {
  const { post, send, challenge, advance, mail } = await emailFixture();
  const email = "reader@example.org";
  const body = { email, username: "reader", password: "reader-password" };
  const register = (emailCode: string) => post("register", { ...body, emailCode });
  assertError(await post("email/send-code", { purpose: "register", email }), 400, "CAPTCHA_REQUIRED");
  const captcha = await challenge();
  assertError(await post("email/send-code", { ...captcha, captchaCode: "bad", email, purpose: "register" }), 400, "INVALID_CAPTCHA");
  assertError(await post("email/send-code", { ...captcha, email, purpose: "register" }), 400, "INVALID_CAPTCHA");
  assert.equal(mail.length, 0);
  assert.deepEqual(data(await send("register", email)), { sent: true, cooldownSeconds: 90 });
  const first = mail[0].code;
  assert.match(first, /^\d{6}$/);
  const limited = await send("register", email.toUpperCase());
  assertError(limited, 429, "EMAIL_CODE_COOLDOWN");
  assert.equal("error" in limited.body && limited.body.error.details?.retryAfterSeconds, 90);
  advance(600000);
  assertError(await register(first), 400, "EMAIL_CODE_EXPIRED");
  data(await send("register", email));
  const second = mail[1].code;
  const wrong = second === "000000" ? "000001" : "000000";
  for (const attempt of await Promise.all(Array.from({ length: 5 }, () => register(wrong)))) {
    assertError(attempt, 400, "INVALID_EMAIL_CODE");
  }
  assertError(await register(second), 400, "INVALID_EMAIL_CODE");
  advance(90000);
  data(await send("register", email));
  const fresh = mail[2].code;
  advance(90000);
  data(await send("register", email));
  if (fresh !== mail[3].code) assertError(await register(fresh), 400, "INVALID_EMAIL_CODE");
  assert.equal((await register(mail[3].code)).status, 201);
});

test("reset requests for unknown emails consume the same cooldown and IP budget without delivery", async () => {
  const { send, advance, mail } = await emailFixture();
  assert.deepEqual(data(await send("reset_password", "absent@example.org")), { sent: true, cooldownSeconds: 90 });
  assertError(await send("reset_password", "absent@example.org"), 429, "EMAIL_CODE_COOLDOWN");
  for (let i = 0; i < 8; i++) data(await send("reset_password", i + "@example.org"));
  advance(599999);
  assertError(await send("reset_password", "next@example.org"), 429, "TOO_MANY_EMAIL_CODE_REQUESTS");
  advance(1);
  data(await send("reset_password", "next@example.org"));
  assert.equal(mail.length, 0);
});

test("registration signs in, both identifiers log in and password recovery revokes all cookies", async () => {
  const { app, send, post, login, mail } = await emailFixture();
  const email = "reader@example.org";
  const username = "Reader-1";
  const password = "reader-password";
  data(await send("register", email));
  const registered = await post("register", { email: email.toUpperCase(), username, password, emailCode: mail[0].code, displayName: " 读者 " });
  const { user } = data<{ user: { id: string } }>(registered, 201);
  assert.deepEqual(user, { id: user.id, username, displayName: "读者", role: "user", email, emailVerified: true });
  const cookies = [cookieOf(registered), cookieOf(await login(email.toUpperCase(), password)), cookieOf(await login(username.toLowerCase(), password))];
  for (const cookie of cookies) assert.equal((await app.request("GET", "/api/suites", { headers: { cookie } })).status, 200);
  assert.deepEqual(data(await send("reset_password", email)), { sent: true, cooldownSeconds: 90 });
  const reset = { email, newPassword: "new-password", emailCode: mail[1].code };
  const results = await Promise.all([post("password/reset", reset), post("password/reset", reset)]);
  assert.equal(results.filter(r => r.status === 200).length, 1);
  assertError(results.find(r => r.status !== 200)!, 400, "INVALID_EMAIL_CODE");
  for (const cookie of cookies) assertError(await app.request("GET", "/api/suites", { headers: { cookie } }), 401, "UNAUTHORIZED");
  assertError(await login(email, password), 401, "INVALID_CREDENTIALS");
  cookieOf(await login(email, reset.newPassword));
});

test("admin binds a first email and changes password with only the current session retained", async () => {
  const { app, send, post, login, mail } = await emailFixture();
  const email = "operator@example.org";
  const current = cookieOf(await login("ADMIN", credentials.password));
  const password = "changed-password";
  const change = (currentPassword: string, newPassword: string, emailCode?: string) =>
    post("password/change", { currentPassword, newPassword, emailCode }, current);
  assertError(await post("email/bind", { email }), 401, "UNAUTHORIZED");
  assertError(await post("password/change", {}), 401, "UNAUTHORIZED");
  assertError(await send("bind_email", email), 401, "UNAUTHORIZED");
  assertError(await send("change_password", email, current), 400, "USER_EMAIL_NOT_BOUND");
  assertError(await change("wrong", password), 401, "INVALID_CURRENT_PASSWORD");
  assertError(await change(credentials.password, credentials.password), 400, "SAME_PASSWORD");
  data(await change(credentials.password, password));
  const other = cookieOf(await login("admin", password));
  data(await send("bind_email", email, current));
  const bound = data<{ user: { email: string } }>(await post("email/bind", { email, emailCode: mail[0].code }, current));
  assert.equal(bound.user.email, email);
  assertError(await app.request("GET", "/api/suites", { headers: { cookie: other } }), 401, "UNAUTHORIZED");
  const second = cookieOf(await login(email, password));
  assertError(await change(password, "updated-password"), 400, "EMAIL_CODE_REQUIRED");
  data(await send("change_password", "elsewhere@example.org", current));
  assert.equal(mail[1].email, email);
  assert.deepEqual(data(await change(password, "updated-password", mail[1].code)), { changed: true });
  assertError(await app.request("GET", "/api/suites", { headers: { cookie: second } }), 401, "UNAUTHORIZED");
  assert.equal((await app.request("GET", "/api/suites", { headers: { cookie: current } })).status, 200);
});

test("registration validates inputs before consuming a code and rejects occupied case variants", async () => {
  const { post, send, mail, advance } = await emailFixture();
  const email = "reader@example.org";
  data(await send("register", email));
  const body = { email, username: "Reader", password: "password", emailCode: mail[0].code };
  for (const invalid of [
    { username: "-abc" }, { username: "ab" }, { username: "x".repeat(33) }, { displayName: "名".repeat(41) },
    { email: "invalid" }, { password: "1234567" }, { password: "x".repeat(129) },
  ]) assertError(await post("register", { ...body, ...invalid }), 400, "INVALID_AUTH_INPUT");
  assert.equal((await post("register", body)).status, 201);
  assertError(await post("register", { ...body, username: "READER", email: "unused@example.org" }), 409, "USERNAME_ALREADY_IN_USE");
  assertError(await post("register", { ...body, username: "unused", email: email.toUpperCase() }), 409, "EMAIL_ALREADY_IN_USE");
  advance(90000);
  assertError(await send("register", email.toUpperCase()), 409, "EMAIL_ALREADY_IN_USE");
});

test("password reset returns the same missing and incorrect code errors for known and unknown emails", async () => {
  const { post, send, mail, advance } = await emailFixture();
  const existing = "reader@example.org";
  const absent = "absent@example.org";
  data(await send("register", existing));
  data(await post("register", { username: "reader", email: existing, password: "reader-password", emailCode: mail[0].code }), 201);
  data(await send("reset_password", existing));
  data(await send("reset_password", absent));
  assert.equal(mail.length, 2);
  const correct = mail[1].code;
  const wrong = correct === "000000" ? "000001" : "000000";
  async function compareErrors(fields: Record<string, unknown>, expected: string) {
    const errors = [];
    for (const email of [existing, absent]) {
      const result = await post("password/reset", { email, newPassword: "new-password", ...fields });
      assertError(result, 400, expected);
      assert.ok("error" in result.body);
      errors.push(result.body.error);
    }
    assert.deepEqual(errors[0], errors[1]);
  }
  await compareErrors({}, "EMAIL_CODE_REQUIRED");
  await compareErrors({ emailCode: " \t " }, "EMAIL_CODE_REQUIRED");
  await compareErrors({ emailCode: wrong }, "INVALID_EMAIL_CODE");
  advance(600000);
  await compareErrors({ emailCode: wrong }, "INVALID_EMAIL_CODE");
  assertError(await post("password/reset", { email: existing, newPassword: "new-password", emailCode: correct }), 400, "EMAIL_CODE_EXPIRED");
});

test("captcha and email OTP trim surrounding whitespace without charging blank inputs", async () => {
  const { post, mail, challenge } = await emailFixture();
  const email = "reader@example.org";
  const { captchaId, captchaCode } = await challenge();
  const requestCode = (id: string, code: string) => post("email/send-code", { email, purpose: "register", captchaId: id, captchaCode: code });
  assertError(await requestCode("  ", captchaCode), 400, "CAPTCHA_REQUIRED");
  assertError(await requestCode(captchaId, "  "), 400, "CAPTCHA_REQUIRED");
  data(await requestCode(" " + captchaId + " ", " " + captchaCode + " "));
  const register = (emailCode: string) => post("register", { username: "reader", email, password: "reader-password", emailCode });
  for (let i = 0; i < 5; i++) assertError(await register("  "), 400, "EMAIL_CODE_REQUIRED");
  assert.equal((await register(" " + mail[0].code + " ")).status, 201);
});
