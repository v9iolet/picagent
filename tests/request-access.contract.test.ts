import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createSuiteStudioApp, type AppResponse } from "@picagent/api/app";
import { AuthService } from "@picagent/core/auth/auth-service";
import { createRoleSessions } from "./role-sessions-fixture.js";
import { getCurrentActor, runWithRequestActor, resolveRequestActor, type RequestActor } from "@picagent/core/auth/request-actor";
import { parsePromptMarkdown } from "@picagent/core/prompt-library";
import { MemoryAuthRepository } from "@picagent/core/repositories/memory-auth-repository";
import { MemoryLibraryRepository } from "@picagent/core/repositories/memory-library-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryViralVideoRepository } from "@picagent/core/repositories/memory-viral-video-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { creatorSeeds } from "@picagent/core/viral-video/creator-seeds";
import { builtinHooks } from "@picagent/core/viral-video/hook-seeds";
import { base, creatorFixture, form } from "./viral-video-creator-fixture.js";
import type { LibraryResource } from "@picagent/core/types";

const templates = "/api/prompt-templates";
const resources = "/api/library/resources";
const hooks = "/api/viral-video/hooks";
const seed = creatorSeeds[0];

function data<T>(response: AppResponse, status = 200): T {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.ok("data" in response.body);
  return response.body.data as T;
}

function denied(response: AppResponse | null, status: 401 | 403) {
  assert.ok(response);
  assert.equal(response.status, status);
  assert.ok("error" in response.body);
  assert.equal(response.body.error.code, status === 401 ? "UNAUTHORIZED" : "FORBIDDEN");
  assert.equal(response.headers?.["cache-control"], "no-store");
  if (status === 403) assert.equal(response.body.error.message, "无权访问该资源");
}

test("访客字典与肖像白名单在 HTTP 和应用入口保持一致，拒绝在收取请求体之前发生", async t => {
  const authService = new AuthService(new MemoryAuthRepository());
  const repo = new MemoryViralVideoRepository();
  const storage = new MemoryStorage();
  const app = createSuiteStudioApp({ authService, repository: new MemorySuiteRepository(), storage, viralVideoRepository: repo });
  const privateIds = [randomUUID(), randomUUID()];
  await repo.addCreator({ ...seed, id: privateIds[0], sourceKind: "personal_upload", objectKey: "viral-creators/private" });
  await repo.addCreator({ ...seed, id: privateIds[1], sourceKind: "ai_generated", objectKey: "viral-creators/generated" });
  const objectRead = t.mock.method(storage, "get");
  const lists = t.mock.method(repo, "listCreators");
  const bytes = await readFile("apps/web/public" + seed.externalImageUrl);
  const headers = { cookie: "picagent_session=expired" };
  const send = [
    (method: string, path: string) => app.request(method, path, { headers }),
    (method: string, path: string) => app.requestHttp(method, new URL(path, "http://localhost"), headers, async () => assert.fail("读取了请求体")),
  ];
  for (const request of send) {
    for (const path of ["/api/platforms", base, base + "?scope=system"]) {
      const response = await request("GET", path);
      assert.ok(response);
      assert.equal(response.status, 200);
      if (path.startsWith(base)) assert.ok(data<{ items: typeof creatorSeeds }>(response).items.every(item => item.sourceKind === "system_preset"));
    }
    for (const kind of ["image", "thumbnail"]) {
      const portrait = await request("GET", base + "/" + seed.id + "/" + kind);
      assert.equal(portrait?.status, 200);
      assert.deepEqual(portrait?.raw, bytes);
      for (const id of [...privateIds, randomUUID(), "bad-id"]) denied(await request("GET", base + "/" + id + "/" + kind), 401);
    }
    for (const path of [base + "?scope=mine", base + "?scope=all", base + "?scope=", base + "?scope=system&scope=mine",
      hooks, "/api/model-settings", "/api/suites", "/api/product-cards", templates, resources, "/api/admin/users",
      "/api/suites/s/delivery/export", "/api/library/resources/r/preview", "/api/product-onboarding/sessions"]) {
      denied(await request("GET", path), 401);
    }
    for (const path of ["/api/platforms", base, base + "/upload", hooks + "/upload", "/api/suites/s/input-images",
      "/api/listing-copies/l/input-images", "/api/image-editor/sessions/s/versions/v/restore-inputs",
      "/api/auth/password/change", "/api/auth/email/bind"]) denied(await request("POST", path), 401);
  }
  assert.equal(lists.mock.callCount(), 4);
  assert.equal(objectRead.mock.callCount(), 0);
});

test("普通用户无法读写模板与全局资源，管理员可读取、复制、编辑、发布和下线模板", async () => {
  const { service, reader, admin } = await createRoleSessions();
  const prompts = new MemoryPromptRepository();
  const [draft] = await prompts.importRecords(parsePromptMarkdown("### 计划模板\n\n```plain\n模板正文。\n```", "rbac.md"));
  await prompts.publishVersion(draft.templateVersionId);
  const library = new MemoryLibraryRepository();
  const resource: LibraryResource = {
    id: "prompt:" + draft.templateVersionId, resourceType: "prompt_template", title: "模板", summary: "",
    resourceVersionId: draft.templateVersionId, templateVersionId: draft.templateVersionId, source: { body: "模板正文" },
    stage: "plan", suiteId: null, taskId: null, imageVersionId: null, baseVersionId: null, mimeType: null, previewUrl: null,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  library.addResource(resource);
  const readerActor = await resolveRequestActor(service, reader);
  runWithRequestActor(readerActor, () => library.addResource({ ...resource, id: "base:example", resourceType: "base_image", source: {}, stage: null }));
  const app = createSuiteStudioApp({ authService: service, repository: new MemorySuiteRepository(), storage: new MemoryStorage(),
    promptRepository: prompts, libraryRepository: library, ragClient: { async search() { return []; }, async getByIds() { return []; } } });
  const version = templates + "/" + draft.templateVersionId;
  const hook = hooks + "/" + builtinHooks[0].id;
  for (const [method, path] of [
    ["GET", templates], ["GET", version], ["GET", version + "/versions"], ["GET", version + "/copy"], ["PATCH", version],
    ["POST", version + "/copy"], ["POST", version + "/publish"], ["POST", version + "/retire"], ["DELETE", templates + "/future"],
    ["GET", resources + "?resourceType=prompt_template"], ["GET", "/api/library/assets?resourceType=prompt_template"],
    ["POST", "/api/rag/chunks/search"], ["POST", base + "/system"], ["DELETE", base + "/" + seed.id],
    ["PATCH", hook], ["DELETE", hook], ["GET", "/api/admin"], ["PATCH", "/api/admin/users/id"],
  ]) denied(await app.request(method, path, { headers: reader }), 403);
  denied(await app.requestHttp("POST", new URL(base + "/system", "http://localhost"), reader, async () => assert.fail("读取了管理员上传请求体")), 403);
  for (const prefix of ["prompt:", "prompt-template:"]) {
    const id = encodeURIComponent(prefix + draft.templateVersionId);
    for (const [method, suffix] of [["GET", ""], ["DELETE", ""], ["POST", "/status"], ["GET", "/preview"]]) {
      denied(await app.request(method, resources + "/" + id + suffix, { headers: reader }), 403);
    }
    denied(await app.previewLibraryResource(id, reader), 403);
    denied(await app.request("POST", resources + "/batch-delete", { headers: reader, body: { ids: ["base:example", prefix + draft.templateVersionId] } }), 403);
  }
  const images = data<{ items: LibraryResource[]; total: number }>(await app.request("GET", resources, { headers: reader }));
  assert.deepEqual(images.items.map(r => r.id), ["base:example"]);
  assert.equal(images.total, 1);
  const request = (method: string, path: string, body?: unknown) => app.request(method, path, { headers: admin, body });
  for (const path of [templates, version, version + "/copy", version + "/versions", resources + "/" + resource.id]) data(await request("GET", path));
  assert.equal(data<{ total: number }>(await request("GET", resources + "?resourceType=prompt_template")).total, 1);
  const copy = data<{ templateVersionId: string }>(await request("POST", version + "/copy"), 201);
  const copied = templates + "/" + copy.templateVersionId;
  data(await request("PATCH", copied, { name: "新版本" }));
  data(await request("POST", copied + "/publish"));
  data(await request("POST", copied + "/retire"));
  data(await request("POST", "/api/rag/chunks/search", { query: "test" }));
  data(await request("PATCH", hook, { name: "内置开场" }));
  data(await request("DELETE", hook));
  data(await request("DELETE", base + "/" + seed.id));
  const personal = data<{ id: string }>(await app.request("POST", hooks, { headers: reader, body: {
    name: "个人钩子", categoryCode: "scene_transition", intro: "移开手掌", durationSeconds: 5,
    videoSourceKind: "external_url", externalVideoUrl: "https://media.example.com/personal.mp4",
  } }), 201);
  data(await app.request("PATCH", hooks + "/" + personal.id, { headers: reader, body: { name: "我的开场" } }));
  data(await app.request("DELETE", hooks + "/" + personal.id, { headers: reader }));

  const suite = data<{ id: string }>(await app.request("POST", "/api/suites", { headers: reader, body: { name: "历史方案" } }), 201);
  const refs = "/api/suites/" + suite.id + "/library/references";
  const referenceBody = { resourceId: resource.id, targetType: "plan" as const, targetId: "plan" };
  const referenceHeaders = { "idempotency-key": "frozen-template" };
  const { reference: ref } = await runWithRequestActor(readerActor, () => library.createReference({ ...referenceBody, suiteId: suite.id, idempotencyKey: "frozen-template" }));
  denied(await app.request("POST", refs, { headers: { ...reader, ...referenceHeaders }, body: referenceBody }), 403);
  assert.deepEqual(data(await app.request("GET", refs, { headers: reader })), []);
  library.addResource({ ...resource, id: "opaque-template" });
  denied(await app.request("POST", refs, { headers: { ...reader, "idempotency-key": "opaque" },
    body: { ...referenceBody, resourceId: "opaque-template" } }), 403);
  assert.deepEqual((await runWithRequestActor(readerActor, () => library.listReferences(suite.id))).map(r => r.id), [ref.id]);
  assert.equal((await app.request("POST", refs, { headers: { ...reader, ...referenceHeaders },
    body: { resourceId: "base:example", targetType: "task", targetId: "task" } })).status, 409);
  const archived = data<Record<string, unknown>>(await app.request("DELETE", refs + "/" + ref.id, { headers: reader }));
  assert.deepEqual(Object.keys(archived).sort(), ["archivedAt", "id"]);
  // Unknown admin paths reach normal route lookup for admins only.
  denied(await app.request("GET", "/api/admin/missing-route", { headers: reader }), 403);
  assert.equal((await request("GET", "/api/admin/missing-route")).status, 404);
});

test("普通用户通过发布模板生成个人达人，管理员上传的预设肖像对访客可读", async () => {
  const { service, reader, admin } = await createRoleSessions();
  const f = await creatorFixture({ authService: service });
  const body = { bytesBase64: f.portrait.toString("base64"), name: "示例", regionKeys: ["china"], profileSummary: "短发" };
  const system = data<{ id: string }>(await f.app.request("POST", base + "/system", { headers: admin, body }), 201);
  for (const kind of ["image", "thumbnail"]) {
    const response = await f.app.request("GET", base + "/" + system.id + "/" + kind);
    assert.equal(response.status, 200);
    assert.ok(response.raw?.length);
  }
  denied(await f.app.request("GET", templates, { headers: reader }), 403);
  const personal = data<{ id: string }>(await f.app.request("POST", base + "/generate", { headers: reader, body: form }), 201);
  assert.deepEqual(f.calls, ["vision", "image"]);
  assert.equal(f.visionRequests[0].templateVersionId, f.template.templateVersionId);
  denied(await f.app.request("GET", base + "/" + personal.id + "/image"), 401);
  data(await f.app.request("DELETE", base + "/" + personal.id, { headers: reader }));
});

test("身份来自已验证会话，HTTP 与应用内调用的异步仓储读取得到各自的身份", async () => {
  const { service, reader, admin } = await createRoleSessions();
  const actors: RequestActor[] = [];
  const platformRepository = { async find() { return null; }, async listEnabled() {
    await Promise.resolve();
    actors.push(getCurrentActor());
    return [];
  } };
  const deps = { repository: new MemorySuiteRepository(), storage: new MemoryStorage(), platformRepository };
  const online = createSuiteStudioApp({ ...deps, authService: service });
  const offline = createSuiteStudioApp(deps);
  await Promise.all([
    online.request("GET", "/api/platforms", { headers: { ...reader, "x-role": "admin" } }),
    online.requestHttp("GET", new URL("http://localhost/api/platforms"), admin, async () => Buffer.alloc(0)),
    online.request("GET", "/api/platforms"), offline.request("GET", "/api/platforms"),
  ]);
  for (const headers of [reader, admin]) {
    const session = await service.authenticateHeaders(headers);
    assert.ok(session.authenticated);
    const { id: userId, username, role } = session.user;
    assert.deepEqual(actors.find(a => a.kind === "user" && a.role === role), { kind: "user", userId, username, role, sessionId: session.sessionId });
  }
  assert.equal(actors.filter(a => a.kind === "guest").length, 1);
  assert.equal(actors.filter(a => a.kind === "offline_test").length, 1);
});
