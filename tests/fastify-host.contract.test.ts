import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import test, { type TestContext } from "node:test";
import { createFastifyApp } from "@picagent/api/app";
import { largeBodyRoutes } from "@picagent/api/request-body-limit";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import { AuthService } from "@picagent/core/auth/auth-service";
import { getCurrentActor } from "@picagent/core/auth/request-actor";
import { MemoryAuthRepository } from "@picagent/core/repositories/memory-auth-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryViralVideoRepository } from "@picagent/core/repositories/memory-viral-video-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { creatorSeeds } from "@picagent/core/viral-video/creator-seeds";
import { builtinHooks } from "@picagent/core/viral-video/hook-seeds";
import { createRoleSessions } from "./role-sessions-fixture.js";

function host(t: TestContext, deps: Partial<StudioDependencies> = {}) {
  const app = createFastifyApp({ repository: new MemorySuiteRepository(), storage: new MemoryStorage(), ...deps });
  t.after(async () => { await app.close(); await app.dispose(); });
  return app;
}

function error(response: { statusCode: number; json(): any }, status: number, code: string) {
  assert.equal(response.statusCode, status);
  const body = response.json();
  assert.ok(body.requestId);
  assert.equal(body.error.code, code);
  assert.match(body.error.message, /[\u4e00-\u9fff]/);
  assert.ok(!("stack" in body.error));
}

test("原生认证、健康检查与用户管理经 Fastify 读写会话，不缓存成功或失败响应", async t => {
  const { service } = await createRoleSessions();
  const app = host(t, { authService: service });
  const auth = "/api/auth/";
  const captcha = await app.inject(auth + "captcha");
  const login = await app.inject({
    method: "POST", url: auth + "login",
    payload: { identifier: "admin", password: "fixture-password", captchaCode: "AB2Z", captchaId: captcha.json().data.captchaId },
  });
  assert.equal(login.statusCode, 200);
  assert.doesNotMatch(login.payload, /token|setCookie|sessionId|password/);
  const cookie = String(login.headers["set-cookie"]);
  for (const pattern of [/^picagent_session=[a-f0-9]{64};/, /HttpOnly/, /SameSite=Lax/, /Path=\//, /Max-Age=604800/]) assert.match(cookie, pattern);
  const headers = { cookie: cookie.split(";")[0] };
  const session = await app.inject({ url: auth + "session", headers });
  assert.equal(session.json().data.user.role, "admin");
  const health = await app.inject({ url: "/api/health", headers });
  assert.deepEqual(health.json().data, { ready: true, publicMediaStorageEnabled: false });

  const url = "/api/admin/users";
  const create = await app.inject({ method: "POST", url, headers, payload: { username: "operator", password: "password123" } });
  assert.equal(create.statusCode, 201);
  const id = create.json().data.id;
  const list = await app.inject({ url: url + "?page=1&pageSize=1&query=operator", headers });
  assert.equal(list.json().data.items[0].id, id);
  const status = await app.inject({ method: "PATCH", url: url + "/" + id + "/status", headers, payload: { status: "disabled" } });
  assert.equal(status.json().data.status, "disabled");
  const invalid = await app.inject({ url: url + "?pageSize=101", headers });
  error(invalid, 400, "INVALID_AUTH_INPUT");
  assert.equal(invalid.json().error.details.fieldErrors.pageSize, "每页数量须为 1 到 100");
  const missing = await app.inject({ url: "/api/admin/unknown", headers });
  error(missing, 404, "NOT_FOUND");
  const logout = await app.inject({ method: "POST", url: auth + "logout", headers });
  assert.match(String(logout.headers["set-cookie"]), /Max-Age=0/);
  const denied = await app.inject({ url, headers });
  error(denied, 401, "UNAUTHORIZED");
  for (const result of [captcha, login, session, create, list, status, invalid, missing, logout, denied]) {
    assert.equal(result.headers["cache-control"], "no-store");
  }
});

test("发码、注册、改密与重置密码保持 OTP 尝试计数和会话吊销语义", async t => {
  const mail = new Map<string, string>();
  const authService = new AuthService(new MemoryAuthRepository(), {
    generateCaptchaCode: () => "AB2Z",
    emailSender: { async send(email, purpose, code) { mail.set(purpose + email, code); } },
  });
  const app = host(t, { authService });
  const post = (path: string, payload: object, cookie = "") => app.inject({
    method: "POST", url: "/api/auth/" + path, headers: { cookie }, payload,
  });
  async function send(purpose: string, email: string, cookie = "") {
    const { captchaId } = (await app.inject("/api/auth/captcha")).json().data;
    const result = await post("email/send-code", { purpose, email, captchaId, captchaCode: "AB2Z" }, cookie);
    assert.equal(result.statusCode, 200);
    const code = mail.get(purpose + email);
    assert.ok(code);
    return code;
  }
  const email = "example@example.org";
  const password = "initial-password";
  const username = "member";
  const emailCode = await send("register", email);
  const registration = await post("register", { username, password, email, emailCode });
  assert.equal(registration.statusCode, 201);
  const cookie = String(registration.headers["set-cookie"]).split(";")[0];
  error(await post("email/bind", { email, emailCode }, cookie), 409, "EMAIL_ALREADY_IN_USE");
  const change = await post("password/change", {
    currentPassword: password, newPassword: "updated-password", emailCode: await send("change_password", email, cookie),
  }, cookie);
  assert.deepEqual(change.json().data, { changed: true });
  const reset = await post("password/reset", { newPassword: password, email, emailCode: await send("reset_password", email) });
  assert.deepEqual(reset.json().data, { reset: true });
  error(await app.inject({ url: "/api/health", headers: { cookie } }), 401, "UNAUTHORIZED");

  const other = "second@example.org";
  const code = await send("register", other);
  for (const guess of ["abc", "12", "5678", "1234567", "1", code]) {
    error(await post("register", { username: "second", password, email: other, emailCode: guess }), 400, "INVALID_EMAIL_CODE");
  }
});

test("访客仅读系统达人和平台，工作区并发隔离，拒绝访问时不读取请求体", async t => {
  const { service, reader, admin } = await createRoleSessions();
  const viralVideoRepository = new MemoryViralVideoRepository();
  const seed = creatorSeeds[0];
  const id = randomUUID();
  await viralVideoRepository.addCreator({ ...seed, id, sourceKind: "personal_upload" });
  const actors: string[] = [];
  const app = host(t, { authService: service, viralVideoRepository, platformRepository: {
    async find() { return null; },
    async listEnabled() {
      await new Promise(resolve => setImmediate(resolve));
      const actor = getCurrentActor();
      actors.push(actor.kind === "user" ? actor.role : actor.kind);
      return [];
    },
  } });
  const results = await Promise.all([undefined, admin, reader].map(headers => app.inject({ url: "/api/platforms", headers })));
  assert.ok(results.every(r => r.statusCode === 200));
  assert.deepEqual(actors.sort(), ["admin", "guest", "user"]);
  const base = "/api/viral-video/creators";
  error(await app.inject({ url: base + "?scope=bad", headers: reader }), 400, "INVALID_CREATOR_INPUT");
  for (const suffix of ["", "?scope=system", "/" + seed.id + "/image", "/" + seed.id + "/thumbnail"]) {
    assert.equal((await app.inject(base + suffix)).statusCode, 200);
  }
  for (const url of [base + "?scope=mine", base + "?scope=system&scope=mine", base + "/" + id + "/image",
    "/api/health", "/api/suites", "/API/suites", "/api/auth/missing", "/api/admin/users", "/api"]) {
    error(await app.inject(url), 401, "UNAUTHORIZED");
  }
  for (const url of ["/api/admin/missing", "/api/prompt-templates", "/api/library/assets?resourceType=prompt_template",
    "/api/library/resources/prompt%3Afoo", "/api/library/resources/prompt-template%3Afoo/preview"]) {
    error(await app.inject({ url, headers: reader }), 403, "FORBIDDEN");
  }
  let consumed = false;
  for (const url of ["/api/replicas", "/api/auth/email/bind", "/api/auth/password/change", "/api/admin/users",
    "/api/rag/chunks/search", base + "/system"]) {
    const isAdmin = ["/api/admin/users", "/api/rag/chunks/search", base + "/system"].includes(url);
    const result = await app.inject({
      url, method: "POST",
      headers: { ...(isAdmin ? reader : {}), "content-type": "application/json", "transfer-encoding": "chunked" },
      payload: Readable.from((async function* () { consumed = true; yield Buffer.from("{"); })()),
    });
    error(result, isAdmin ? 403 : 401, isAdmin ? "FORBIDDEN" : "UNAUTHORIZED");
  }
  assert.equal(consumed, false);
});

test("API 不托管前端入口、深链接和静态资源", async t => {
  const { service } = await createRoleSessions();
  const app = host(t, { authService: service });
  for (const url of ["/", "/create/suite", "/assets/index.js", "/index.html", "/logo.svg"]) {
    const result = await app.inject({ url, headers: { accept: "text/html" } });
    error(result, 404, "NOT_FOUND");
    assert.match(String(result.headers["content-type"]), /^application\/json/);
  }
  error(await app.inject({ method: "POST", url: "/create/suite", payload: "unexpected" }), 404, "NOT_FOUND");
});

test("未匹配的编码 API 路径同样检查身份与资源权限", async t => {
  const { service, reader, admin } = await createRoleSessions();
  const app = host(t, { authService: service });
  error(await app.inject("/%61pi"), 401, "UNAUTHORIZED");
  error(await app.inject({ url: "/%61pi", headers: reader }), 404, "NOT_FOUND");
  const url = "/%61pi/admin/unknown";
  const denied = await app.inject({ url, headers: reader });
  error(denied, 403, "FORBIDDEN");
  assert.equal(denied.headers["cache-control"], "no-store");
  const missing = await app.inject({ url, headers: admin });
  error(missing, 404, "NOT_FOUND");
  assert.equal(missing.headers["cache-control"], "no-store");
  error(await app.inject({ url: "/%61pi/library/resources/prompt%3Afoo", headers: reader }), 403, "FORBIDDEN");
  error(await app.inject({ url: "/%61pi/library/assets?resourceType=prompt_template", headers: reader }), 403, "FORBIDDEN");
  error(await app.inject({ url: "/api/library%2Fresources/prompt%3Afoo", headers: reader }), 404, "NOT_FOUND");
});

test("原生参数路由按实际资源 ID 鉴权，编码斜杠保留在同一个参数中", async t => {
  const { service, reader } = await createRoleSessions();
  const app = host(t, { authService: service });
  app.register(async api => {
    api.get("/api/library/resources/:id/test-probe", async request => request.params);
  });
  const base = "/%61pi/library/resources/";
  error(await app.inject({ url: base + "prompt%3Afoo", headers: reader }), 403, "FORBIDDEN");
  error(await app.inject({ url: base + "prompt%3Afoo/test-probe", headers: reader }), 403, "FORBIDDEN");
  const result = await app.inject({ url: base + "a%2Fb/test-probe", headers: reader });
  assert.equal(result.statusCode, 200);
  assert.equal(result.json().id, "a/b");
});

test("拒绝双斜杠、非法转义和控制字符", async t => {
  const app = host(t);
  for (const url of ["//[", "//api/health", "/api%2Fhealth", "/api/auth/%", "/%E0%A4", "/api/%00"]) {
    const response = await app.inject(url);
    error(response, 400, "INVALID_REQUEST_BODY");
    assert.equal(response.headers["cache-control"], "no-store");
  }
});

test("编码的管理路由保留参数和查询校验错误", async t => {
  const { service, admin } = await createRoleSessions();
  const app = host(t, { authService: service });
  const url = "/%61pi/admin/users";
  error(await app.inject({ method: "PATCH", url: url + "/not-a-uuid/status", headers: admin,
    payload: { status: "active" } }), 404, "USER_NOT_FOUND");
  error(await app.inject({ url: url + "?pageSize=101", headers: admin }), 400, "INVALID_AUTH_INPUT");
});

test("认证接口拒绝纯文本，即使正文是合法 JSON", async t => {
  const app = host(t, { authService: new AuthService(new MemoryAuthRepository()) });
  for (const url of ["/api/auth/login", "/api/auth/logout"]) {
    const result = await app.inject({ method: "POST", url, headers: { "content-type": "text/plain" }, payload: "{}" });
    error(result, 415, "UNSUPPORTED_MEDIA_TYPE");
    assert.equal(result.headers["cache-control"], "no-store");
  }
});

test("登出和强制下线允许 JSON 空体或空白，仍拒绝损坏的 JSON", async t => {
  const { service, admin, reader } = await createRoleSessions();
  const app = host(t, { authService: service });
  const id = (await app.inject({ url: "/api/auth/session", headers: reader })).json().data.user.id;
  const headers = { "content-type": "application/json" };
  const logout = { method: "POST" as const, url: "/api/auth/logout", headers };
  error(await app.inject({ ...logout, payload: "{" }), 400, "INVALID_REQUEST_BODY");
  for (const payload of ["", "  \n"]) {
    assert.equal((await app.inject({ ...logout, payload })).statusCode, 200);
    const result = await app.inject({ method: "POST", url: "/api/admin/users/" + id + "/revoke-sessions",
      headers: { ...admin, ...headers }, payload });
    assert.equal(result.statusCode, 200);
  }
  error(await app.inject({ url: "/api/health", headers: reader }), 401, "UNAUTHORIZED");
});

test("Fastify 路由按方法与路径限制请求体，支持分块与 multipart 总量限制", async t => {
  const app = host(t);
  const mib = 1024 ** 2;
  for (const [method, path, limit] of [["POST", "/api/suites", mib], ...largeBodyRoutes] as const) {
    const url = path.replace(/:\w+/g, "x");
    const headers = { "content-length": String(limit + 1), "content-type": "application/json" };
    const result = await app.inject({ method, url: url + "?test=1", headers, payload: "{}" });
    error(result, 413, "PAYLOAD_TOO_LARGE");
    assert.equal(result.json().error.message, "请求体超过大小限制");
  }
  for (const [url, size, type] of [
    ["/api/suites", 1, "application/json"],
    ["/api/image-editor/sessions/example/operations", 4, "application/json"],
    ["/api/suites/id/input-images", 16, "multipart/form-data; boundary=test"],
  ] as const) {
    const result = await app.inject({ method: "POST", url,
      headers: { "content-type": type, "transfer-encoding": "chunked" },
      payload: Readable.from([Buffer.alloc(size * mib), Buffer.from("x")]),
    });
    error(result, 413, "PAYLOAD_TOO_LARGE");
  }
  const auth = host(t, { authService: new AuthService(new MemoryAuthRepository()) });
  for (const type of ["application/json", "multipart/form-data; boundary=test"]) {
    const result = await auth.inject({ method: "POST", url: "/api/auth/login", headers: { "content-type": type }, payload: Buffer.alloc(mib + 1) });
    error(result, 413, "PAYLOAD_TOO_LARGE");
    assert.equal(result.headers["cache-control"], "no-store");
  }
  const within = await app.inject({ method: "POST", url: "/api/product-cards", payload: { name: "x".repeat(mib) } });
  assert.equal(within.statusCode, 400);
});

test("OpenAPI 3.1 仅允许管理员或非生产离线模式，包含原生请求与响应 Schema", async t => {
  const { service, admin, reader } = await createRoleSessions();
  const url = "/api/openapi.json";
  const app = host(t, { authService: service });
  const original = process.env.NODE_ENV;
  t.after(() => { if (original === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = original; });
  for (const mode of ["development", "production"]) {
    process.env.NODE_ENV = mode;
    for (const target of [url, "/%61pi/openapi.json", "/api/%6fpenapi.json"]) {
      error(await app.inject(target), 401, "UNAUTHORIZED");
      error(await app.inject({ url: target, headers: reader }), 403, "FORBIDDEN");
    }
    const result = await app.inject({ url, headers: admin });
    assert.equal(result.statusCode, 200);
    const { openapi, paths } = result.json();
    assert.equal(openapi, "3.1.0");
    assert.ok(paths["/api/health"].get.responses[200].content["application/json"].schema.properties.data);
    for (const route of ["login", "register", "email/send-code", "email/bind", "password/reset", "password/change"]) {
      assert.ok(paths["/api/auth/" + route].post.requestBody.content["application/json"].schema);
    }
    assert.ok(paths["/api/admin/users/{userId}/status"].patch.requestBody);
    assert.ok(paths["/api/admin/users"].get.parameters.some((p: { name: string }) => p.name === "pageSize"));
    assert.ok(!paths["/api/*"]);
    const offline = host(t);
    for (const target of [url, "/%61pi/openapi.json"]) {
      assert.equal((await offline.inject(target)).statusCode, mode === "production" ? 401 : 200);
    }
  }
});

test("AUTH_TRUST_PROXY 控制限流 IP 和 Cookie Secure，HTTP 层单独限制未通过校验的登录请求", async t => {
  const original = process.env.AUTH_TRUST_PROXY;
  t.after(() => { if (original === undefined) delete process.env.AUTH_TRUST_PROXY; else process.env.AUTH_TRUST_PROXY = original; });
  for (const [mode, remoteAddress, trusted] of [
    ["auto", "127.0.0.1", true], ["auto", "203.0.113.10", false],
    ["true", "203.0.113.10", true], ["false", "127.0.0.1", false],
  ] as const) {
    process.env.AUTH_TRUST_PROXY = mode;
    const app = host(t, { authService: new AuthService(new MemoryAuthRepository(), { cookieSecure: "auto" }) });
    const headers = { "x-forwarded-proto": "https, http", "x-forwarded-for": "192.0.2.1, 192.0.2.2" };
    const logout = await app.inject({ method: "POST", url: "/api/auth/logout", headers, remoteAddress });
    assert.equal(String(logout.headers["set-cookie"]).includes("Secure"), trusted);
    const options = { method: "POST" as const, url: "/api/auth/login", headers, remoteAddress, payload: {} };
    const first = await app.inject(options);
    error(first, 400, "AUTH_FIELDS_REQUIRED");
    const limit = Number(first.headers["x-ratelimit-limit"]);
    assert.equal(limit, 60);
    for (let i = 1; i < limit; i++) assert.equal((await app.inject(options)).statusCode, 400);
    const blocked = await app.inject(options);
    error(blocked, 429, "TOO_MANY_REQUESTS");
    assert.ok(blocked.headers["retry-after"]);
    assert.equal(blocked.headers["cache-control"], "no-store");
    const other = await app.inject({ ...options, headers: { ...headers, "x-forwarded-for": "192.0.2.3, 192.0.2.2" } });
    assert.equal(other.statusCode, trusted ? 400 : 429);
  }
});

test("视频预览保留 Range 206 流、416 空响应以及缓存头", async t => {
  const storage = new MemoryStorage();
  const viralVideoRepository = new MemoryViralVideoRepository();
  const id = randomUUID();
  const key = "viral-hooks/" + id + "/video.mp4";
  await storage.put({ key, bytes: Buffer.from("0123456789"), contentType: "video/mp4" });
  await viralVideoRepository.createHook({ ...builtinHooks[0], id, videoObjectKey: key });
  const app = host(t, { storage, viralVideoRepository });
  const url = "/api/viral-video/hooks/" + id + "/video";
  const part = await app.inject({ url, headers: { range: "bytes=2-5" } });
  assert.equal(part.statusCode, 206);
  assert.equal(part.headers["content-range"], "bytes 2-5/10");
  assert.equal(part.headers["accept-ranges"], "bytes");
  assert.equal(part.headers["content-type"], "video/mp4");
  assert.equal(part.payload, "2345");
  const invalid = await app.inject({ url, headers: { range: "bytes=12-" } });
  assert.equal(invalid.statusCode, 416);
  assert.equal(invalid.headers["content-range"], "bytes */10");
  assert.equal(invalid.rawPayload.length, 0);
});

test("错误统一返回中文信封，未知错误不会泄漏堆栈或异常内容", async t => {
  const app = host(t, { platformRepository: {
    async find() { return null; }, async listEnabled() { throw new Error("private data"); },
  } });
  const failed = await app.inject("/api/platforms");
  error(failed, 500, "INTERNAL_ERROR");
  assert.doesNotMatch(failed.payload, /private data|stack/);
  error(await app.inject("/api/unknown"), 404, "NOT_FOUND");
});
