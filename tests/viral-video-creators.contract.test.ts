import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { VIRAL_MARKETS } from "@picagent/shared/viral-video";
import sharp from "sharp";
import type { CreatorPage, CreatorView } from "@picagent/shared/viral-video-creators";
import { ModelSettings, type ModelSettingsState } from "@picagent/core/model-settings";
import { dataOf, type AppResponse } from "@picagent/core/api-response";
import { resolveRequestBodyLimit, DEFAULT_REQUEST_BODY_MAX_BYTES } from "@picagent/api/request-body-limit";
import { creatorFixture, form, base } from "./viral-video-creator-fixture.js";

function data<T>(response: AppResponse, status = 200) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return dataOf(response) as T;
}

test("系统达人按市场筛选和 UUID 分页，各预设的静态肖像可解码", async () => {
  const { app } = await creatorFixture();
  const list = async (query: string) => data<CreatorPage>(await app.request("GET", base + "?scope=system&" + query));
  const all = await list("market=");
  assert.equal(all.items.length, 22);
  for (const market of Object.keys(VIRAL_MARKETS)) {
    const matched = all.items.filter(row => row.regionKeys.some(key => key === market));
    assert.ok(matched.length >= 3 && matched.length <= 4, market);
  }
  for (const [i, row] of all.items.entries()) {
    assert.equal(row.imageUrl, `/viral-video/creators/portrait-${i + 1}.webp`);
    const meta = await sharp(await readFile("apps/web/public" + row.imageUrl)).metadata();
    assert.equal(meta.format, "webp", row.imageUrl);
    assert.equal(meta.pages ?? 1, 1, row.imageUrl);
    assert.deepEqual([meta.width, meta.height], [600, 800], row.imageUrl);
  }
  const japan = await list("market=japan&limit=4");
  const next = await list("market=japan&limit=4&cursor=" + japan.nextCursor);
  assert.deepEqual([...japan.items, ...next.items].map(row => row.name), ["Jordan", "Camille", "葵", "Alex", "Maya", "莲", "美咲"]);
  assert.equal(next.nextCursor, null);
  for (const query of ["limit=51", "market=__proto__", "cursor=junk"]) assert.equal((await app.request("GET", base + "?" + query)).status, 400);
});

test("我的达人按时间及 UUID 翻页，兼容毫秒、微秒精度", async () => {
  const { app, repo } = await creatorFixture();
  const template = (await repo.listCreators({ scope: "system", market: null, limit: 1, afterTime: null, afterId: null }))[0];
  const ids = [1, 2, 3].map(n => "58000001-0000-4000-8000-00000000000" + n);
  for (const [i, fraction] of ["123001", "123", "123000"].entries()) {
    await repo.addCreator({ ...template, sourceKind: "personal_upload", id: ids[i], createdAt: "2026-12-01T00:00:00." + fraction + "Z" });
  }
  let cursor = "";
  for (const id of [ids[0], ids[2], ids[1]]) {
    const result = data<CreatorPage>(await app.request("GET", base + "?scope=mine&limit=1" + cursor));
    assert.deepEqual(result.items.map(row => row.id), [id]);
    cursor = result.nextCursor ? "&cursor=" + result.nextCursor : "";
  }
  assert.equal(cursor, "");
});

test("上传尺寸和静态格式门禁，预设校验与软删除，缩略图和预览权限", async () => {
  const { app, storage, portrait, repo } = await creatorFixture();
  const post = (path: string, body: unknown) => app.request("POST", base + path, { body });
  const frames = sharp(Buffer.alloc(300 * 600 * 3).map((_, i) => i < 300 * 300 * 3 ? 0 : 255),
    { raw: { width: 300, height: 600, channels: 3, pageHeight: 300 } });
  const animation = await frames.webp({ loop: 0 }).toBuffer();
  assert.equal((await sharp(animation).metadata()).pages, 2);
  for (const bytes of [animation, await frames.gif().toBuffer(), await sharp(portrait).resize(255, 300).png().toBuffer()]) {
    assert.equal((await post("/upload", { bytesBase64: bytes.toString("base64") })).status, 400);
  }
  const body = { bytesBase64: portrait.toString("base64"), name: "示例", profileSummary: "短发", regionKeys: ["china"] };
  for (const update of [{ name: "" }, { profileSummary: "字".repeat(301) }, { regionKeys: ["other"] }, { regionKeys: [] }]) {
    assert.equal((await post("/system", { ...body, ...update })).status, 400);
  }
  const row = data<CreatorView>(await post("/system", body), 201);
  assert.equal(row.sourceKind, "system_preset");
  const thumbnail = await app.request("GET", row.thumbnailUrl);
  assert.equal((await sharp(thumbnail.raw).metadata()).height, 240);
  const record = await repo.getCreator(row.id);
  assert.ok(record);
  const id = randomUUID();
  await repo.addCreator({ ...record, id, objectKey: "assets/private.webp" });
  assert.equal((await app.request("GET", base + "/" + id + "/image")).status, 404);
  assert.equal((await app.request("DELETE", base + "/" + row.id)).status, 200);
  assert.equal((await app.request("GET", row.imageUrl)).status, 404);
  assert.ok(storage.keys().every(key => key.startsWith("viral-creators/")));
  assert.ok(resolveRequestBodyLimit("POST", base + "/system") > 20 * 1024 ** 2 * 4 / 3);
  assert.equal(resolveRequestBodyLimit("POST", base + "/generate"), DEFAULT_REQUEST_BODY_MAX_BYTES);
});

test("上传和生成均进入我的达人，模板和出图顺序正确，图片库新增为零", async () => {
  const f = await creatorFixture();
  const get = (path: string) => f.app.request("GET", path);
  const assets = async () => data<{ total: number }>(await get("/api/library/assets")).total;
  const before = await assets();
  const upload = data<CreatorView>(await f.app.request("POST", base + "/upload", { body: { bytesBase64: f.portrait.toString("base64") } }), 201);
  const generated = data<CreatorView>(await f.app.request("POST", base + "/generate", { body: form }), 201);
  assert.deepEqual(f.calls, ["vision", "image"]);
  assert.equal(f.visionRequests[0].templateVersionId, f.template.templateVersionId);
  assert.match(f.visionRequests[0].userPrompt!, /圆眼镜/);
  assert.deepEqual([f.imageRequests[0].n, f.imageRequests[0].size, f.imageRequests[0].prompt], [1, "1024x1360", "portrait with round glasses"]);
  assert.equal(generated.profileSummary, "圆眼镜达人");
  assert.deepEqual(generated.formSnapshot, form);
  const first = data<CreatorPage>(await get(base + "?scope=mine&limit=1"));
  assert.equal(first.items[0].id, generated.id);
  const second = data<CreatorPage>(await get(base + "?scope=mine&cursor=" + first.nextCursor));
  assert.deepEqual(second.items.map(row => row.id), [upload.id]);
  assert.equal(await assets() - before, 0);
  await f.repo.createBatch({ suiteId: "batch", inputSnapshot: {}, productCardSnapshot: null, creatorSnapshot: { ...generated }, hookSnapshot: null, planSnapshot: null }, []);
  await f.app.request("DELETE", base + "/" + generated.id);
  assert.equal((await f.repo.getBatch("batch"))?.creatorSnapshot?.id, generated.id);
  assert.equal((await get(generated.thumbnailUrl)).status, 404);
});

test("无默认模型、错误表单、非严格扩写输出在出图前拦截", async () => {
  for (const [config, code] of [[{ vision: false }, "VISION_MODEL_NOT_CONFIGURED"], [{ image: false }, "IMAGE_MODEL_NOT_CONFIGURED"]] as const) {
    const f = await creatorFixture(config);
    const response = await f.app.request("POST", base + "/generate", { body: form });
    assert.equal(response.status, 503);
    assert.ok("error" in response.body && response.body.error.code === code);
    assert.deepEqual(f.calls, []);
  }
  const f = await creatorFixture({ output: '{"prompt":"a","summary":"b","extra":1}' });
  for (const update of [{ gender: "x" }, { age: null }, { market: "" }, { appearanceDetail: "😀".repeat(301) }]) {
    assert.equal((await f.app.request("POST", base + "/generate", { body: { ...form, ...update } })).status, 400);
  }
  assert.equal((await f.app.request("POST", base + "/generate", { body: { ...form, appearanceDetail: "😀".repeat(300) } })).status, 502);
  assert.deepEqual(f.calls, ["vision"]);
});

test("达人生图按配置走异步协议，渠道队列满时返回明确提示", async context => {
  const state: ModelSettingsState = {
    channels: [{ id: "local", name: "离线", baseUrl: "https://offline.invalid/v1", apiKey: randomUUID(),
      models: [{ id: "gpt-image-2", capability: "image", protocol: "async-image-task" }] }],
    preferences: { video: null, vision: null, image: { channelId: "local", modelId: "gpt-image-2" } },
  };
  const modelSettings = new ModelSettings({ async read() { return state; }, async update() { throw Error("unexpected update"); } });
  const { app } = await creatorFixture({ modelSettings });
  context.after(() => app.dispose());
  const gateway = context.mock.method(globalThis, "fetch", async (url: URL) => {
    assert.equal(url.pathname, "/v1/task/submit");
    return Response.json({ error: { code: "too_many_pending_tasks" } }, { status: 429 });
  });
  const response = await app.request("POST", base + "/generate", { body: form });
  assert.equal(response.status, 429);
  assert.ok("error" in response.body);
  assert.equal(response.body.error.code, "IMAGE_TOO_MANY_PENDING_TASKS");
  assert.match(response.body.error.message, /任务已满/);
  assert.equal(gateway.mock.callCount(), 1);
});

test("默认渠道执行发布模板，方图模型通过文生图协议回退 1:1", async t => {
  const state: ModelSettingsState = {
    channels: [{ id: "local", name: "离线", baseUrl: "https://offline.invalid/v1", apiKey: "local-test-key",
      models: [{ id: "vision", capability: "vision", protocol: "openai-chat" }, { id: "square", capability: "image", protocol: "openai-images" }] }],
    preferences: { video: null, image: { channelId: "local", modelId: "square" }, vision: { channelId: "local", modelId: "vision" } },
  };
  const modelSettings = new ModelSettings({ async read() { return state; }, async update() { throw Error("unexpected update"); } });
  const f = await creatorFixture({ modelSettings });
  const endpoints: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.hostname, "offline.invalid");
    endpoints.push(url.pathname);
    const body = JSON.parse(String(init.body));
    if (url.pathname === "/v1/chat/completions") {
      assert.match(JSON.stringify(body.messages), /圆眼镜/);
      const fenced = ["```json", JSON.stringify({ prompt: "portrait", summary: "😀".repeat(301) }), "```"].join("\n");
      return Response.json({ choices: [{ message: { content: fenced } }] });
    }
    assert.equal(body.size, "1K");
    assert.equal(body.prompt, "portrait");
    assert.equal(body.n, 1);
    assert.equal(body.image, undefined);
    return Response.json({ data: [{ b64_json: f.portrait.toString("base64") }] });
  });
  const created = data<CreatorView>(await f.app.request("POST", base + "/generate", { body: form }), 201);
  assert.equal(created.profileSummary, "😀".repeat(300));
  assert.equal((await f.repo.getCreator(created.id))?.profileSummary, created.profileSummary);
  assert.deepEqual(endpoints, ["/v1/chat/completions", "/v1/images/generations"]);
});
