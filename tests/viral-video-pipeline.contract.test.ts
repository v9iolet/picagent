import { createRoleSessions } from "./role-sessions-fixture.js";
import type { ViralVersion } from "@picagent/core/repositories/viral-video-repository";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { buffer } from "node:stream/consumers";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
import { createSuiteStudioApp } from "@picagent/api/app";
import { dataOf, type AppResponse } from "@picagent/core/api-response";
import { loadServerConfig } from "@picagent/core/config";
import { VideoProviderError } from "@picagent/core/providers/video-protocol";
import { ModelSettings, type ModelSettingsState } from "@picagent/core/model-settings";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { emptyProductCardFields } from "@picagent/shared/product-card";
import { MemoryProductCardRepository } from "@picagent/core/repositories/memory-product-card-repository";
import { MemoryPipelineRepository } from "@picagent/core/repositories/memory-pipeline-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryViralVideoRepository } from "@picagent/core/repositories/memory-viral-video-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { waitUntil } from "./wait-until.js";
import type { PlanLlmInput, VideoProvider, VideoSubmitRequest } from "@picagent/core/types";
import { creatorSeeds } from "@picagent/core/viral-video/creator-seeds";
import { builtinHooks } from "@picagent/core/viral-video/hook-seeds";
import { readZipEntries } from "@picagent/core/zip";

const path = "/api/viral-video";
const png = await sharp({create: {width: 48, height: 32, channels: 3, background: "orange"}}).png().toBuffer();
const form = { productImages: [png.toString("base64")], sellingPoints: "轻便", market: "china", language: "zh-Hans",
  platformRatio: "douyin-9:16", durationSeconds: 5, resolution: "768P", creationMode: "viral_type", viralTypes: {demo: 1}, needPostCopy: true };
function data<T>(response: AppResponse, status: number) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return dataOf(response) as T;
}
async function fixture(count = 1, publicMedia = false, timeout = 3000) {
  const settings: ModelSettingsState = { channels: [{ id: "local", name: "离线", apiKey: "offline-secret",
    baseUrl: "https://offline.invalid/v1", models: [{id: "vision", capability: "vision", protocol: "openai-chat"}, {id: "minimax-h3", capability: "video", protocol: "openai-videos"},
    {id: "seedance", capability: "video", protocol: "openai-videos"}] }], preferences: {vision: {channelId:"local",modelId:"vision"}, image:null,video:{channelId:"local",modelId:"minimax-h3"}} };
  const modelSettings = new ModelSettings({ async read() {return settings;}, async update() {throw Error();} });
  const promptRepository = new MemoryPromptRepository();
  for (const name of ["script-plan", "rule-demo"]) {
    const file = "prompt/normalized/viral-video-" + name + ".md";
    const [row] = await promptRepository.importRecords([parseNormalizedPromptMarkdown(await readFile(file, "utf8"), file)]);
    await promptRepository.publishVersion(row.templateVersionId);
  }
  const submits: VideoSubmitRequest[] = [];
  const scripts: PlanLlmInput[] = [];
  const queries: string[] = [];
  let concurrent = 0;
  const controls = { pending: false, invalidPlan: false, failed: "", peak: 0, videoPrompts: [] as string[] };
  const repo = new MemoryViralVideoRepository();
  const provider: VideoProvider = {
    async submitTask(req) {
      submits.push(req);
      const id = String(submits.length);
      controls.peak = Math.max(++concurrent, controls.peak);
      await delay(5);
      concurrent--;
      return { providerTaskId: id, renderedPrompt: req.prompt, rawStatus: "submitted" };
    },
    async queryTask({providerTaskId, channel}) {
      assert.equal(channel.model, submits[Number(providerTaskId) - 1].channel.model);
      assert.ok((await repo.listInFlightVersions(deps.repository)).some(v => v.providerTaskId === providerTaskId));
      queries.push(providerTaskId);
      return controls.pending ? {status:"pending"} : controls.failed === providerTaskId ? {status:"failed",errorCode:"OFFLINE_FAIL"} : {status:"completed"};
    },
    async downloadVideo({providerTaskId}) { return {bytes: Buffer.from("video-" + providerTaskId), mimeType:"video/mp4"}; },
  };
  const deps = { productCardRepository: new MemoryProductCardRepository(), repository: new MemorySuiteRepository(), storage: new MemoryStorage(publicMedia), pipelineRepository: new MemoryPipelineRepository(),
    viralVideoRepository: repo, modelSettings, promptRepository, videoProvider: provider, imageRetryDelayMs: 5, videoPollIntervalMs: 5, videoTaskTimeoutMs: timeout,
    llmClient: {provider:"offline",model:"offline",isFake:true, async generatePlan(input: PlanLlmInput) {
      scripts.push(input);
      return controls.invalidPlan ? "invalid" : {schemaVersion:"viral-video-plan-v1",batchTitle:"编剧批次",items:Array.from({length:count}, (_,slotIndex) =>
        ({slotIndex,scriptType:"demo",title:"演示/"+slotIndex,storyboardSummary:"分镜",videoPrompt:controls.videoPrompts[slotIndex] ?? "{{IMAGE_1}} " + slotIndex,
          postCopy:{title:"标题",description:"文案",hashtags:["#杯子"]}}))};
    }} };
  const app = createSuiteStudioApp(deps);
  const post = (patch = {}, headers = {}) => app.request("POST", path, {body:{...form,viralTypes:{demo:count},...patch},headers});
  const until = (id: string,status: string) => waitUntil(() => deps.pipelineRepository.getLatestRun(id), r => r?.status === status, 2500);
  return {app,deps,repo,post,until,settings,modelSettings,controls,scripts,submits,queries};
}

test("带视频的钩子逐条补齐编剧漏掉的引用，快照、版本和提交内容一致，手改重出只告警", async t => {
  const f = await fixture(3, true);
  t.after(() => f.app.dispose());
  const warn = t.mock.method(console, "warn", () => {});
  const hook = { ...builtinHooks[0], id: randomUUID(), videoSourceKind: "upload" as const,
    videoObjectKey: "viral-hooks/local/video.mp4", externalVideoUrl: null };
  await f.repo.createHook(hook);
  f.controls.videoPrompts = ["Open the lid.", "Match the camera motion of {{VIDEO_1}}.", "😀".repeat(4000)];
  const { suiteId } = data<{ suiteId: string }>(await f.post({ hookId: hook.id }), 201);
  await f.until(suiteId, "completed");
  const tasks = await f.repo.listTasks(suiteId);
  const items = (await f.repo.getBatch(suiteId))!.planSnapshot!.items as { videoPrompt: string }[];
  assert.equal(items.length, 3);
  assert.match(items[0].videoPrompt, /^Open the lid\.\s+.*\{\{VIDEO_1\}\}/);
  assert.equal(items[1].videoPrompt, f.controls.videoPrompts[1]);
  assert.ok([...items[2].videoPrompt].length <= 4000);
  assert.ok(items[2].videoPrompt.isWellFormed());
  for (const [index, { videoPrompt }] of items.entries()) {
    assert.equal(videoPrompt.split("{{VIDEO_1}}").length, 2);
    const [version] = await f.repo.listVersions(tasks[index].id);
    assert.equal(version.videoPrompt, videoPrompt);
    assert.equal(f.submits[Number(version.providerTaskId) - 1].prompt, videoPrompt);
  }
  assert.equal(warn.mock.callCount(), 2);
  const edited = "手改镜头，保留原文";
  const url = path + "/" + suiteId + "/tasks/" + tasks[0].id + "/regenerate";
  assert.equal((await f.app.request("POST", url, { body: { videoPrompt: edited } })).status, 202);
  await f.until(suiteId, "completed");
  const [, v2] = await f.repo.listVersions(tasks[0].id);
  assert.equal(v2.videoPrompt, edited);
  assert.equal(f.submits.at(-1)!.prompt, edited);
  assert.equal(f.submits.at(-1)!.videos.length, 1);
  assert.equal(warn.mock.callCount(), 3);
  const logs = JSON.stringify(warn.mock.calls.map(call => call.arguments));
  assert.ok(logs.includes(suiteId) && logs.includes(v2.id));
  assert.ok(!logs.includes(edited) && !logs.includes(hook.videoObjectKey));
});

test("手改去掉钩子引用后生成失败，单卡重试仍保留原文并再次告警", async t => {
  const f = await fixture(1, true);
  t.after(() => f.app.dispose());
  const warn = t.mock.method(console, "warn", () => {});
  f.controls.videoPrompts = ["Match the opening of @Video01."];
  f.controls.failed = "2";
  const { suiteId } = data<{ suiteId: string }>(await f.post({ hookId: builtinHooks[0].id }), 201);
  await f.until(suiteId, "completed");
  assert.equal(f.submits[0].prompt, f.controls.videoPrompts[0]);
  assert.equal(warn.mock.callCount(), 0);
  const [task] = await f.repo.listTasks(suiteId);
  const url = path + "/" + suiteId + "/tasks/" + task.id;
  const edited = "改为杯盖特写";
  assert.equal((await f.app.request("POST", url + "/regenerate", { body: { videoPrompt: edited } })).status, 202);
  // The original version still counts as a success for the batch.
  await f.until(suiteId, "completed");
  assert.equal((await f.repo.listVersions(task.id))[1].status, "failed");
  assert.equal((await f.app.request("POST", url + "/retry")).status, 202);
  await f.until(suiteId, "completed");
  const [, failed, retried] = await f.repo.listVersions(task.id);
  assert.equal(retried.status, "completed");
  assert.deepEqual([failed.videoPrompt, retried.videoPrompt], [edited, edited]);
  assert.deepEqual(f.submits.slice(1).map(req => req.prompt), [edited, edited]);
  assert.deepEqual(warn.mock.calls.map(call => call.arguments[1]), [
    { suiteId, versionId: failed.id }, { suiteId, versionId: retried.id },
  ]);
});

test("未选钩子或钩子没有视频时原样提交，不补引用也不告警", async t => {
  const f = await fixture();
  t.after(() => f.app.dispose());
  const warn = t.mock.method(console, "warn", () => {});
  const hook = { ...builtinHooks[0], id: randomUUID(), videoObjectKey: null, externalVideoUrl: null };
  await f.repo.createHook(hook);
  for (const patch of [{}, { hookId: hook.id }]) {
    const { suiteId } = data<{ suiteId: string }>(await f.post(patch), 201);
    await f.until(suiteId, "completed");
    assert.deepEqual(f.submits.at(-1)!.videos, []);
    assert.equal(f.submits.at(-1)!.prompt, "{{IMAGE_1}} 0");
  }
  assert.equal(warn.mock.callCount(), 0);
});

test("并发幂等提交、已删旧外链钩子的批次查看与重试、改词重出、切换、Range 与 ZIP 导出", async t => {
  const f = await fixture(3);
  t.after(() => f.app.dispose());
  const legacy = { ...builtinHooks[0], id: "05700000-0000-4000-8000-000000000001",
    videoSourceKind: "external_url" as const, externalVideoUrl: "https://media.example.com/legacy.mp4",
    videoObjectKey: null, coverObjectKey: null };
  await f.repo.createHook(legacy);
  f.controls.failed = "2";
  const send = () => f.post({hookId: legacy.id}, {"Idempotency-Key":"same"});
  const results = await Promise.all([send(), send()]);
  assert.deepEqual(results.map(r => r.status).sort(), [200,201]);
  const created = data<{suiteId:string;run:{currentPhase:string};productImages:{originalPreviewUrl:string}[]}>(results.find(r=>r.status===201)!,201);
  const id = created.suiteId;
  const url = path + "/" + id;
  assert.equal(created.run.currentPhase,"viral_scripting");
  assert.equal((dataOf(results.find(r=>r.status===200)!) as {suiteId:string}).suiteId,id);
  await f.until(id,"partial_failed");
  assert.equal(f.controls.peak,2);
  assert.equal(f.scripts.length,1);
  assert.equal(f.submits.length,3);
  for (const request of f.submits) {
    assert.ok(request.images[0].startsWith("data:image/png;base64,"));
    assert.deepEqual(request.videos, [legacy.externalVideoUrl]);
    assert.match(request.prompt, /\{\{VIDEO_1\}\}/);
  }
  assert.equal((await f.app.request("GET",created.productImages[0].originalPreviewUrl)).status,200);
  assert.ok(await f.repo.deleteHook(legacy.id));
  assert.equal(await f.repo.getHook(legacy.id), null);
  assert.deepEqual(data<{ hookSnapshot: typeof legacy }>(await f.app.request("GET", url), 200).hookSnapshot, legacy);
  assert.deepEqual([...new Set(f.deps.storage.keys().map(k => k.split("/")[1]))],[id]);
  const tasks = await f.repo.listTasks(id);
  const failed = tasks.find(t => !t.currentVersionId)!;
  const good = tasks.find(t => t.currentVersionId)!;
  const taskUrl = (taskId:string) => url + "/tasks/" + taskId;
  const retries = await Promise.all([1,2].map(() => f.app.request("POST",taskUrl(failed.id) + "/retry")));
  assert.deepEqual(retries.map(r=>r.status).sort(),[202,409]);
  await f.until(id,"completed");
  const retried = await f.repo.listVersions(failed.id);
  assert.deepEqual(f.submits.at(-1)?.videos, [legacy.externalVideoUrl]);
  assert.equal(retried[0].videoPrompt,retried[1].videoPrompt);
  const vid = taskUrl(good.id) + "/versions/" + good.currentVersionId + "/video";
  const range = await f.app.request("GET",vid+"?download=1",{headers:{range:"bytes=1-3"}});
  assert.equal(range.status,206);
  assert.match(range.headers!["content-disposition"],/attachment/);
  assert.equal((await buffer(range.stream!)).toString(),"ide");
  assert.equal((await f.app.request("GET",vid.replace(good.id,failed.id))).status,404);
  const regenerate = (text:string) => f.app.request("POST",taskUrl(good.id)+"/regenerate",{body:{videoPrompt:text}});
  assert.equal((await regenerate("😀".repeat(4001))).status,400);
  assert.equal((await regenerate("新镜头")).status,202);
  await f.until(id,"completed");
  const [v1,v2] = await f.repo.listVersions(good.id);
  assert.equal((await f.repo.listTasks(id)).find(t=>t.id===good.id)?.currentVersionId,v2.id);
  assert.equal(v2.videoPrompt,"新镜头");
  assert.equal((await f.app.request("PATCH",taskUrl(good.id)+"/current-version",{body:{versionId:v1.id}})).status,200);
  const zip = readZipEntries((await f.app.request("GET",url+"/export.zip")).raw!);
  assert.equal([...zip.keys()].filter(k=>k.endsWith(".mp4")).length,3);
  assert.match(zip.get("post-copy.txt")!.toString(),/#杯子/);
  const rawManifest = zip.get("manifest.json")!.toString();
  assert.doesNotMatch(rawManifest,/offline-secret/);
  const current = JSON.parse(rawManifest).tasks.find((t:{id:string})=>t.id===good.id);
  assert.deepEqual([current.versionNo,current.videoPrompt,current.modelId,current.channelName],[1,v1.videoPrompt,"minimax-h3","离线"]);
  assert.equal(zip.get(String(good.ordinal).padStart(2,"0")+"-demo-演示_"+(good.ordinal-1)+".mp4")!.toString(),"video-"+v1.providerTaskId);
  assert.equal(f.scripts.length,1);
  await f.deps.repository.deleteSuite(id);
  for (const path of [url,vid,url+"/export.zip",created.productImages[0].originalPreviewUrl]) assert.equal((await f.app.request("GET",path)).status,404);
});

test("未配置模型、不支持的选项与公网直链门禁在编剧前返回", async () => {
  const f = await fixture();
  const hook = {...builtinHooks[0],id:randomUUID(),videoSourceKind:"upload" as const,videoObjectKey:"local.mp4",externalVideoUrl:null,externalCoverUrl:null};
  await f.repo.createHook(hook);
  async function check(body: object,status:number,code:string) {
    const res = await f.post(body);
    assert.equal(res.status,status); assert.ok("error" in res.body); assert.equal(res.body.error.code,code);
  }
  await check({durationSeconds:30},400,"VIDEO_OPTIONS_UNSUPPORTED");
  await check({hookId:builtinHooks[0].id},400,"PUBLIC_MEDIA_URL_REQUIRED");
  await check({hookId:hook.id},400,"PUBLIC_MEDIA_URL_REQUIRED");
  f.settings.preferences.video!.modelId = "seedance";
  await check({resolution:"720p"},400,"PUBLIC_MEDIA_URL_REQUIRED");
  f.settings.preferences.video = null;
  await check({},503,"VIDEO_MODEL_NOT_CONFIGURED");
  f.settings.preferences.vision = null;
  await check({},503,"VISION_MODEL_NOT_CONFIGURED");
  assert.equal(f.scripts.length,0); assert.equal(f.submits.length,0);
  assert.deepEqual(f.deps.storage.keys(),[]);
});

test("预留视频协议在批次入口返回配置错误，轮询中切换协议则结束原任务", async context => {
  const setup = await fixture();
  context.after(() => setup.app.dispose());
  const model = setup.settings.channels[0].models.find(row => row.id === "minimax-h3")!;
  for (const protocol of ["grok-videos", "volcengine-ark"] as const) {
    model.protocol = protocol;
    const response = await setup.post();
    assert.equal(response.status, 400);
    assert.ok("error" in response.body);
    assert.equal(response.body.error.code, "MODEL_PROTOCOL_NOT_AVAILABLE");
  }
  assert.equal(setup.scripts.length, 0);
  assert.equal(setup.submits.length, 0);
  model.protocol = "openai-videos";
  setup.controls.pending = true;
  const { suiteId } = data<{suiteId: string}>(await setup.post(), 201);
  await waitUntil(async () => setup.queries.length, count => count > 0, 2000);
  model.protocol = "grok-videos";
  await setup.until(suiteId, "failed");
  const [task] = await setup.repo.listTasks(suiteId);
  const [version] = await setup.repo.listVersions(task.id);
  assert.equal(version.errorCode, "MODEL_PROTOCOL_NOT_AVAILABLE");
  assert.equal(setup.submits.length, 1);
});

for (const action of ["retry-script", "retry-failed", "retry", "regenerate"]) {
  test(`${action} 仅将新版本收敛到当前模型唯一支持的分辨率`, async context => {
    const setup = await fixture(1, true);
    context.after(() => setup.app.dispose());
    setup.settings.preferences.video!.modelId = "seedance";
    setup.controls.invalidPlan = action === "retry-script";
    if (action === "retry" || action === "retry-failed") setup.controls.failed = "1";
    const { suiteId } = data<{ suiteId: string }>(await setup.post({ resolution: "720p" }), 201);
    await setup.until(suiteId, action === "regenerate" ? "completed" : "failed");
    const [initialTask] = await setup.repo.listTasks(suiteId);
    const previous = initialTask && (await setup.repo.listVersions(initialTask.id))[0];
    setup.controls.invalidPlan = false;
    setup.settings.channels[0].models.push({ id: "magi-2", capability: "video", protocol: "openai-videos" });
    setup.settings.preferences.video!.modelId = "magi-2";
    assert.equal((await setup.post({ resolution: "720p" })).status, 400);
    const suffix = action === "retry" || action === "regenerate" ? `/tasks/${initialTask.id}` : "";
    const options = action === "regenerate" ? { body: { videoPrompt: "换个角度" } } : {};
    const response = await setup.app.request("POST", `${path}/${suiteId}${suffix}/${action}`, options);
    assert.equal(response.status, 202);
    await setup.until(suiteId, "completed");
    const [task] = await setup.repo.listTasks(suiteId);
    const rows = await setup.repo.listVersions(task.id);
    const latest = rows.at(-1)!;
    assert.equal(latest.status, "completed");
    assert.equal(latest.resolution, "1080p");
    assert.equal(latest.inputSnapshot.resolution, "1080p");
    assert.equal(setup.submits.at(-1)?.resolution, "1080p");
    assert.equal(setup.submits.at(-1)?.channel.protocol, "openai-videos");
    assert.equal((await setup.repo.getBatch(suiteId))?.inputSnapshot.resolution, "720p");
    if (previous) {
      assert.deepEqual(rows[0], previous);
      assert.equal(rows[0].inputSnapshot.resolution, "720p");
    } else {
      assert.match(setup.scripts.at(-1)!.userPrompt, /1080p/);
    }
  });
}

test("批量重试先校验全部失败版本，后一个分辨率不兼容时不写入或提交前一个", async context => {
  const setup = await fixture(2, true);
  context.after(() => setup.app.dispose());
  context.mock.method(setup.deps.videoProvider, "queryTask", async () => ({ status: "failed", errorCode: "OFFLINE_FAIL" }));
  setup.settings.preferences.video!.modelId = "seedance";
  const { suiteId } = data<{ suiteId: string }>(await setup.post({ resolution: "720p" }), 201);
  await setup.until(suiteId, "failed");
  const [first, second] = await setup.repo.listTasks(suiteId);
  setup.settings.preferences.video!.modelId = "minimax-h3";
  const url = `${path}/${suiteId}`;
  assert.equal((await setup.app.request("POST", `${url}/tasks/${second.id}/retry`)).status, 202);
  await setup.until(suiteId, "failed");
  assert.equal((await setup.repo.listVersions(first.id)).at(-1)?.resolution, "720p");
  assert.equal((await setup.repo.listVersions(second.id)).at(-1)?.resolution, "768P");

  setup.settings.preferences.video!.modelId = "seedance";
  const begin = context.mock.method(setup.repo, "beginNextVersion");
  const response = await setup.app.request("POST", url + "/retry-failed");
  assert.equal(response.status, 400);
  assert.ok("error" in response.body && response.body.error.code === "VIDEO_OPTIONS_UNSUPPORTED");
  assert.equal(begin.mock.callCount(), 0);
  assert.equal(setup.submits.length, 3);
  assert.equal((await setup.repo.listVersions(first.id)).length, 1);
  assert.equal((await setup.repo.listVersions(second.id)).length, 2);
});

test("多分辨率模型不替历史版本猜选新档位", async context => {
  const setup = await fixture(1, true);
  context.after(() => setup.app.dispose());
  const { suiteId } = data<{suiteId: string}>(await setup.post(), 201);
  await setup.until(suiteId, "completed");
  const [task] = await setup.repo.listTasks(suiteId);
  setup.settings.preferences.video!.modelId = "seedance";
  const response = await setup.app.request("POST", `${path}/${suiteId}/tasks/${task.id}/regenerate`, { body: { videoPrompt: "换个角度" } });
  assert.equal(response.status, 400);
  assert.ok("error" in response.body && response.body.error.code === "VIDEO_OPTIONS_UNSUPPORTED");
  assert.equal((await setup.repo.listVersions(task.id)).length, 1);
});

test("透明大图内联为白底 JPEG，无法转换的参考图保留原始字节", async t => {
  const f = await fixture();
  t.after(() => f.app.dispose());
  const pixels = randomBytes(1600 * 320 * 4);
  pixels.fill(0, 0, 1600 * 32 * 4); // Fully transparent strip above the detailed product area.
  const large = await sharp(pixels, { raw: { width: 1600, height: 320, channels: 4 } }).png().toBuffer();
  const { suiteId } = data<{ suiteId: string }>(await f.post({ productImages: [large.toString("base64")] }), 201);
  await f.until(suiteId, "completed");
  const [image] = await f.repo.listProductImages(suiteId);
  const original = (await f.deps.storage.get(image.objectKey))!;
  assert.ok(original.bytes.length > 200_000);
  assert.match(f.submits[0].images[0], /^data:image\/jpeg;base64,/);
  const jpeg = Buffer.from(f.submits[0].images[0].split(",")[1], "base64");
  assert.ok(jpeg.length < original.bytes.length);
  const { format, width, height } = await sharp(jpeg).metadata();
  assert.deepEqual([format, width, height], ["jpeg", 1280, 256]);
  const background = await sharp(jpeg).extract({ left: 16, top: 8, width: 1, height: 1 }).raw().toBuffer();
  assert.deepEqual([...background], [255, 255, 255]);

  const [task] = await f.repo.listTasks(suiteId);
  for (const bytes of [Buffer.from("img"), Buffer.alloc(200_001)]) {
    await f.deps.storage.put({ ...original, bytes });
    const count = f.submits.length;
    const response = await f.app.request("POST", path + "/" + suiteId + "/tasks/" + task.id + "/regenerate",
      { body: { videoPrompt: "开合" } });
    assert.equal(response.status, 202);
    await f.until(suiteId, "completed");
    assert.equal(f.submits[count].images[0], "data:image/png;base64," + bytes.toString("base64"));
  }
});

test("新增系统达人的肖像随批次提交到视频模型", async t => {
  const f = await fixture();
  t.after(() => f.app.dispose());
  const creator = creatorSeeds.at(-1)!;
  const { suiteId } = data<{ suiteId: string }>(await f.post({ creatorId: creator.id }), 201);
  await f.until(suiteId, "completed");
  const portrait = await readFile("apps/web/public" + creator.externalImageUrl);
  assert.equal(f.submits[0].images[1], "data:image/webp;base64," + portrait.toString("base64"));
});

test("已提交版本重启后按原渠道恢复，静态达人与商品图签公网 URL", async t => {
  const f = await fixture(1,true);
  f.controls.pending = true;
  const {suiteId} = data<{suiteId:string}>(await f.post({creatorId:creatorSeeds[0].id}),201);
  await waitUntil(()=>f.repo.listInFlightVersions(f.deps.repository),rows=> rows.length===1 && f.queries.length>0,2000);
  await f.app.dispose();
  assert.equal(f.submits[0].images.length,2);
  for (const url of f.submits[0].images) {
    const key = decodeURIComponent(new URL(url).pathname.slice("/media/".length));
    assert.ok(await f.deps.storage.get(key));
    assert.match(url,/^https:/);
  }
  f.controls.pending = false;
  f.settings.preferences.video!.modelId = "seedance";
  const restored = createSuiteStudioApp(f.deps);
  t.after(()=>restored.dispose());
  const queries = f.queries.length;
  await Promise.all([restored.resumeInFlightViralVideoTasks(),restored.resumeInFlightViralVideoTasks()]);
  await f.until(suiteId,"completed");
  assert.deepEqual(f.queries.slice(queries),["1"]);
  assert.equal(f.submits.length,1);
});

test("编剧失败后并发重试只执行一次，保留人工批次名", async t => {
  const f = await fixture();
  t.after(()=>f.app.dispose());
  f.controls.invalidPlan = true;
  const {suiteId} = data<{suiteId:string}>(await f.post(),201);
  await f.until(suiteId,"failed");
  const url = path + "/" + suiteId;
  assert.equal((await f.app.request("GET",url+"/export.zip")).status,400);
  await f.deps.repository.renameSuite(suiteId,"手动名");
  f.controls.invalidPlan = false;
  const results = await Promise.all([1,2].map(()=>f.app.request("POST",url+"/retry-script")));
  assert.deepEqual(results.map(r=>r.status).sort(),[202,409]);
  await f.until(suiteId,"completed");
  assert.equal((await f.deps.repository.getSuite(suiteId))?.name,"手动名");
  assert.equal((await f.app.request("POST",url+"/retry-script")).status,409);
});

test("重启续轮询沿用提交时间，超过剩余窗口不会再次扣费", async t => {
  const f = await fixture(1,false,80);
  f.controls.pending = true;
  const {suiteId} = data<{suiteId:string}>(await f.post(),201);
  const [v] = await waitUntil(()=>f.repo.listInFlightVersions(f.deps.repository),rows=>rows.length === 1,2000);
  await f.app.dispose();
  await delay(85);
  const queries = f.queries.length;
  const restored = createSuiteStudioApp(f.deps);
  t.after(()=>restored.dispose());
  await restored.resumeInFlightViralVideoTasks();
  await f.until(suiteId,"failed");
  assert.equal((await f.repo.listVersions(v.taskId))[0].errorCode,"VIDEO_TASK_TIMEOUT");
  assert.equal(f.queries.length,queries);
  assert.equal(f.submits.length,1);
});

test("冻结商品卡与外部钩子，导出保留血缘并移除媒体签名", async t => {
  const f = await fixture();
  t.after(() => f.app.dispose());
  const hook = { ...builtinHooks[0], id: randomUUID(), videoSourceKind: "external_url" as const,
    videoObjectKey: null, coverObjectKey: null,
    externalVideoUrl: "https://media.example.com/hook.mp4?signature=frozen-signature" };
  await f.repo.createHook(hook);
  const card = await f.deps.productCardRepository.create({ id: randomUUID(), status: "published", revision: 3, sourceSessionId: null,
    fields: { ...emptyProductCardFields(), name: "折叠杯", specifications: "附杯盖" }, images: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  const batch = data<{ suiteId:string; name:string }>(await f.post({ productCardId:card.id, sellingPoints:"", hookId:hook.id }),201);
  assert.equal(batch.name,"折叠杯");
  await f.deps.productCardRepository.setStatus(card.id,"archived",new Date().toISOString());
  await f.repo.deleteHook(hook.id);
  await f.until(batch.suiteId,"completed");
  assert.deepEqual(f.submits[0].videos,[hook.externalVideoUrl]);
  assert.match(f.scripts[0].userPrompt!,/附杯盖/);
  assert.match(f.scripts[0].userPrompt!,/\{\{VIDEO_1\}\}/);
  const view = data<{name:string;productCardSnapshot:{ revision:number }; hookSnapshot:{id:string}}>(
    await f.app.request("GET",path+"/"+batch.suiteId),200);
  assert.equal(view.name,"编剧批次");
  assert.equal(view.productCardSnapshot.revision,3);
  assert.equal(view.hookSnapshot.id,hook.id);
  const zip = await f.app.request("GET",path+"/"+batch.suiteId+"/export.zip");
  const manifest = readZipEntries(zip.raw!).get("manifest.json")!.toString();
  assert.doesNotMatch(manifest,/frozen-signature|offline-secret/);
  assert.equal(JSON.parse(manifest).hookSnapshot.externalVideoUrl,"https://media.example.com/hook.mp4");
  assert.equal((await f.post({productCardId:card.id})).status,400);
  assert.equal((await f.post({hookId:hook.id})).status,400);
});

test("错误商品图清理已写对象，选项上限拒绝超量参考素材", async t => {
  const f = await fixture();
  const video = await f.modelSettings.resolve("video");
  assert.ok(video?.videoOptions);
  video.videoOptions.maxReferenceImages = 1;
  const resolve = f.modelSettings.resolve.bind(f.modelSettings);
  t.mock.method(f.modelSettings, "resolve", async capability => capability === "video" ? video : resolve(capability));
  for (const body of [{ productImages:[form.productImages[0],"invalid"] }, {creatorId:creatorSeeds[0].id}]) {
    const res = await f.post(body);
    assert.ok("error" in res.body);
    assert.equal(res.body.error.code,"VIDEO_OPTIONS_UNSUPPORTED");
  }
  video.videoOptions.maxReferenceImages = 2;
  const invalid = await f.post({productImages:[form.productImages[0],"not-a-picture"]});
  assert.ok("error" in invalid.body);
  assert.equal(invalid.body.error.code,"INVALID_PRODUCT_IMAGE");
  assert.deepEqual(f.deps.storage.keys(),[]);
  assert.equal(f.submits.length,0);
});

test("查询瞬态异常按连续次数重试，取片失败只重试下载", async t => {
  const f = await fixture();
  t.after(() => f.app.dispose());
  const failures = [
    new VideoProviderError("VIDEO_PROVIDER_TIMEOUT", "超时"),
    new VideoProviderError("VIDEO_PROVIDER_FAILED", "网关错误", 502),
    new TypeError("fetch failed", { cause: Object.assign(new Error(), { code: "ECONNRESET" }) }),
    new VideoProviderError("fail_to_fetch_task", "任务查询繁忙"),
    new VideoProviderError("VIDEO_PROVIDER_FAILED", "限流", 429),
  ];
  let queries = 0;
  let downloads = 0;
  t.mock.method(f.deps.videoProvider, "queryTask", async () => {
    const index = queries++ % 6;
    if (index < failures.length) throw failures[index];
    return { status: queries === 6 ? "pending" : "completed" };
  });
  t.mock.method(f.deps.videoProvider, "downloadVideo", async () => {
    if (++downloads === 1) throw new VideoProviderError("VIDEO_DOWNLOAD_FAILED", "下载失败", 503);
    return { bytes: Buffer.from("recovered"), mimeType: "video/mp4" };
  });
  const { suiteId } = data<{suiteId:string}>(await f.post(), 201);
  await f.until(suiteId, "completed");
  const [task] = await f.repo.listTasks(suiteId);
  const [v] = await f.repo.listVersions(task.id);
  assert.equal(task.currentVersionId, v.id);
  assert.equal((await f.deps.storage.get(v.videoObjectKey!))?.bytes.toString(), "recovered");
  assert.deepEqual([queries, downloads, f.submits.length], [12, 2, 1]);
});

test("查询和下载有各自的重试上限，确定性拒绝立即终止", async t => {
  for (const [method, code, status, expected] of [
    ["queryTask", "VIDEO_PROVIDER_TIMEOUT", undefined, 6],
    ["queryTask", "UNSAFE_VIDEO_URL", undefined, 1],
    ["queryTask", "VIDEO_PROVIDER_FAILED", 403, 1],
    ["downloadVideo", "VIDEO_DOWNLOAD_FAILED", 502, 3],
    ["downloadVideo", "VIDEO_DOWNLOAD_TOO_LARGE", undefined, 1],
    ["downloadVideo", "INVALID_VIDEO_RESPONSE", undefined, 1],
  ] as const) {
    await t.test(method + " " + code, async t => {
      const f = await fixture();
      t.after(() => f.app.dispose());
      const read = t.mock.method(f.deps.videoProvider, method, async () => { throw new VideoProviderError(code, "失败", status); });
      const { suiteId } = data<{suiteId:string}>(await f.post(), 201);
      await f.until(suiteId, "failed");
      const [task] = await f.repo.listTasks(suiteId);
      assert.equal((await f.repo.listVersions(task.id))[0].errorCode, code);
      assert.equal(read.mock.callCount(), expected);
      assert.equal(f.submits.length, 1);
    });
  }
  await t.test("上游明确报告任务失败，即使错误码与瞬态异常相同", async t => {
    const f = await fixture();
    t.after(() => f.app.dispose());
    const query = t.mock.method(f.deps.videoProvider, "queryTask", async () => ({ status: "failed", errorCode: "fail_to_fetch_task" }));
    const { suiteId } = data<{suiteId:string}>(await f.post(), 201);
    await f.until(suiteId, "failed");
    assert.equal(query.mock.callCount(), 1);
  });
});

test("恢复时剩余时间小于轮询间隔也能立即查到成片", async t => {
  const f = await fixture();
  f.controls.pending = true;
  const { suiteId } = data<{suiteId:string}>(await f.post(), 201);
  await waitUntil(() => f.repo.listInFlightVersions(f.deps.repository), rows => rows.length === 1, 2000);
  await f.app.dispose();
  f.controls.pending = false;
  const restored = createSuiteStudioApp({ ...f.deps, videoPollIntervalMs: 60_000 });
  t.after(() => restored.dispose());
  await restored.resumeInFlightViralVideoTasks();
  await f.until(suiteId, "completed");
  assert.equal(f.submits.length, 1);
});

test("删除临时对象失败仍返回原校验错误和幂等回放结果", async t => {
  const f = await fixture();
  t.after(() => f.app.dispose());
  const cleanup = t.mock.method(f.deps.storage, "delete", async () => { throw new Error("临时对象清理失败"); });
  const invalid = await f.post({ productImages: [form.productImages[0], "invalid"] });
  assert.equal(invalid.status, 400);
  assert.ok("error" in invalid.body);
  assert.equal(invalid.body.error.code, "INVALID_PRODUCT_IMAGE");
  assert.equal(cleanup.mock.callCount(), 2);
  const send = () => f.post({}, {"Idempotency-Key":"same"});
  const replies = await Promise.all([send(), send()]);
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 201]);
  assert.equal(cleanup.mock.callCount(), 4);
});

test("编剧调用失败只对用户展示稳定中文提示", async t => {
  const f = await fixture();
  t.after(() => f.app.dispose());
  t.mock.method(f.deps.llmClient, "generatePlan", async () => { throw new Error("LLM_HTTP_502"); });
  const { suiteId } = data<{suiteId:string}>(await f.post(), 201);
  const run = await f.until(suiteId, "failed");
  assert.equal(run?.errorMessage, "编剧服务暂时不可用，请稍后重试");
});

test("最后一个轮询间隔内首次查询仍为 pending，会在超时前再次查询", async t => {
  const f = await fixture();
  const app = createSuiteStudioApp({ ...f.deps, videoPollIntervalMs: 10_000, videoTaskTimeoutMs: 600 });
  t.after(() => app.dispose());
  let attempts = 0;
  t.mock.method(f.deps.videoProvider, "queryTask", async () => ({ status: ++attempts === 1 ? "pending" : "completed" }));
  const { suiteId } = data<{ suiteId: string }>(await app.request("POST", path, { body: form }), 201);
  await f.until(suiteId, "completed");
  assert.equal(attempts, 2);
});

test("历史批次缺少 initialName 且模型未返回标题时使用默认批次名", async t => {
  const f = await fixture();
  t.after(() => f.app.dispose());
  f.controls.invalidPlan = true;
  const { suiteId } = data<{suiteId: string}>(await f.post(), 201);
  const run = await f.until(suiteId, "failed");
  assert.ok(run);
  await f.deps.pipelineRepository.updateRun(run.id, { config: {} });
  f.controls.invalidPlan = false;
  const generate = f.deps.llmClient.generatePlan.bind(f.deps.llmClient);
  t.mock.method(f.deps.llmClient, "generatePlan", async (input: PlanLlmInput) => {
    const plan = await generate(input);
    assert.ok(typeof plan === "object");
    return { ...plan, batchTitle: undefined };
  });
  assert.equal((await f.app.request("POST", path + "/" + suiteId + "/retry-script")).status, 202);
  await f.until(suiteId, "completed");
  const batch = await f.repo.getBatch(suiteId);
  assert.match(String(batch?.planSnapshot?.batchTitle), /^爆款视频 · /);
});

test("超时后并发同步只查询一次并将原版本恢复为成片", async t => {
  const f = await fixture(1, false, 160);
  t.after(() => f.app.dispose());
  f.controls.pending = true;
  const { suiteId } = data<{suiteId: string}>(await f.post(), 201);
  await f.until(suiteId, "failed");
  const [task] = await f.repo.listTasks(suiteId);
  const [failed] = await f.repo.listVersions(task.id);
  assert.equal(failed.errorCode, "VIDEO_TASK_TIMEOUT");
  const url = path + "/" + suiteId + "/tasks/" + task.id + "/sync";
  const queries = f.queries.length;
  f.controls.pending = false;
  const [channel] = f.settings.channels;
  const originalUrl = channel.baseUrl;
  channel.baseUrl += "/other";
  assert.equal((await f.app.request("POST", url)).status, 503);
  f.settings.channels = [];
  assert.equal((await f.app.request("POST", url)).status, 503);
  channel.baseUrl = originalUrl;
  f.settings.channels = [channel];
  const responses = await Promise.all([f.app.request("POST", url), f.app.request("POST", url)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [202, 409]);
  await f.until(suiteId, "completed");
  const versions = await f.repo.listVersions(task.id);
  assert.deepEqual(versions.map(v => [v.id, v.status, v.errorCode]), [[failed.id, "completed", null]]);
  assert.equal((await f.repo.listTasks(suiteId))[0].currentVersionId, failed.id);
  assert.equal((await f.deps.storage.get(versions[0].videoObjectKey!))?.bytes.toString(), "video-" + failed.providerTaskId);
  assert.equal((await f.app.request("POST", url)).status, 409);
  assert.deepEqual(f.queries.slice(queries), [failed.providerTaskId]);
  assert.equal(f.submits.length, 1);
});

test("未获得上游任务 ID 时不能同步", async t => {
  const f = await fixture();
  t.after(() => f.app.dispose());
  t.mock.method(f.deps.videoProvider, "submitTask", async () => { throw Error("offline"); });
  const { suiteId } = data<{suiteId: string}>(await f.post(), 201);
  await f.until(suiteId, "failed");
  const [task] = await f.repo.listTasks(suiteId);
  assert.equal((await f.app.request("POST", path + "/" + suiteId + "/tasks/" + task.id + "/sync")).status, 409);
  assert.equal(f.queries.length, 0);
});

for (const fails of [false, true]) {
  test("下载超过查询窗口仍保留实际结果 " + (fails ? "失败" : "成功"), async t => {
    const f = await fixture(1, false, 100);
    t.after(() => f.app.dispose());
    f.deps.videoProvider.downloadVideo = async ({ signal }) => {
      await delay(130, undefined, { signal });
      if (fails) throw new VideoProviderError("VIDEO_DOWNLOAD_FAILED", "下载失败");
      return { bytes: Buffer.from("offline-video"), mimeType: "video/mp4" };
    };
    const { suiteId } = data<{suiteId: string}>(await f.post(), 201);
    await f.until(suiteId, fails ? "failed" : "completed");
    const [task] = await f.repo.listTasks(suiteId);
    const [version] = await f.repo.listVersions(task.id);
    assert.equal(version.errorCode, fails ? "VIDEO_DOWNLOAD_FAILED" : null);
    assert.equal(task.currentVersionId, fails ? null : version.id);
  });
}

test("轮询配置允许正整数和留空，并标明无效的环境变量", t => {
  const original = process.env;
  process.env = { ...original, PG_HOST: "localhost", PG_DATABASE: "test", PG_USER: "test", PG_PASSWORD: "test",
    MINIO_ENDPOINT: "http://localhost", MINIO_PUBLIC_ENDPOINT: "", MINIO_ACCESS_KEY: "test", MINIO_SECRET_KEY: "test", MINIO_BUCKET: "test" };
  t.after(() => { process.env = original; });
  for (const [key, prop] of [["VIDEO_TASK_TIMEOUT_MS", "videoTaskTimeoutMs"], ["VIDEO_POLL_INTERVAL_MS", "videoPollIntervalMs"]] as const) {
    delete process.env[key];
    assert.equal(loadServerConfig()[prop], undefined);
    process.env[key] = " ";
    assert.equal(loadServerConfig()[prop], undefined);
    process.env[key] = "1234";
    assert.equal(loadServerConfig()[prop], 1234);
    for (const bad of ["0", "-3", "1.2", "abc"]) {
      process.env[key] = bad;
      assert.throws(loadServerConfig, { message: "Invalid configuration: " + key });
    }
    delete process.env[key];
  }
});

test("受理后数据库连续写入失败，重试从回执恢复，不重新提交", async t => {
  const f = await fixture();
  t.after(() => f.app.dispose());
  let attempts = 0, reads = 0;
  const get = f.deps.storage.get.bind(f.deps.storage);
  t.mock.method(f.deps.storage, "get", async (key: string) => {
    if (key.endsWith(".submission.json") && ++reads === 1) throw new Error("OBJECT_READ_FAILED");
    return get(key);
  });
  const mark = f.repo.markSubmitted.bind(f.repo);
  t.mock.method(f.repo, "markSubmitted", async v => {
    if (++attempts <= 4) throw new Error("offline database");
    await mark(v);
  });
  const { suiteId } = data<{ suiteId: string }>(await f.post(), 201);
  await f.until(suiteId, "completed");
  assert.deepEqual([attempts, reads, f.submits.length, f.queries.length], [5, 2, 1, 1]);
  assert.ok(!f.deps.storage.keys().some(key => key.endsWith(".submission.json")));
});

test("版本刷新与定时查询共用互斥保护，同步返回最新状态且只下载一次", async t => {
  const f = await fixture();
  const app = createSuiteStudioApp({ ...f.deps, videoPollIntervalMs: 180 });
  t.after(() => app.dispose());
  const { suiteId } = data<{ suiteId: string }>(await app.request("POST", path, { body: form }), 201);
  const [v] = await waitUntil(() => f.repo.listInFlightVersions(f.deps.repository), rows => rows.length === 1, 2000);
  const download = t.mock.method(f.deps.videoProvider, "downloadVideo", async () => {
    await app.resumeInFlightViralVideoTasks();
    await delay(240);
    return { bytes: Buffer.from("video"), mimeType: "video/mp4" };
  });
  const url = path + "/" + suiteId + "/versions/" + v.id + "/sync";
  const results = await Promise.all([app.request("POST", url), app.request("POST", url)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  assert.equal(data<{ status: string }>(results.find(r => r.status === 200)!, 200).status, "completed");
  assert.equal((await app.request("POST", url)).status, 200);
  assert.deepEqual([f.queries.length, download.mock.callCount(), f.submits.length], [1, 1, 1]);
});

test("版本同步拒绝只有空白字符的上游任务 ID", async t => {
  const f = await fixture();
  t.after(() => f.app.dispose());
  const { suiteId } = data<{ suiteId: string }>(await f.post(), 201);
  await f.until(suiteId, "completed");
  const [task] = await f.repo.listTasks(suiteId);
  const [v] = await f.repo.listVersions(task.id);
  t.mock.method(f.repo, "listVersions", async () => [{ ...v, providerTaskId: "   " }]);
  const response = await f.app.request("POST", path + "/" + suiteId + "/versions/" + v.id + "/sync");
  assert.equal(response.status, 409);
  assert.equal(f.queries.length, 1);
});

test("批次重试失败视频只为可重试卡创建新渠道 v2，跳过成功、在途与提交结果未知的任务", async t => {
  const f = await fixture(4);
  t.after(() => f.app.dispose());
  const submit = f.deps.videoProvider.submitTask;
  f.deps.videoProvider.submitTask = async request => {
    if (request.prompt.endsWith("0")) return submit(request);
    if (request.prompt.endsWith("1")) throw new VideoProviderError("VIDEO_SUBMISSION_UNKNOWN", "结果未知");
    throw new Error("离线提交失败");
  };
  const { suiteId } = data<{ suiteId: string }>(await f.post(), 201);
  await f.until(suiteId, "partial_failed");
  const url = path + "/" + suiteId + "/retry-failed";
  const retry = () => f.app.request("POST", url);
  const { service, reader } = await createRoleSessions();
  const foreign = createSuiteStudioApp({ ...f.deps, authService: service });
  t.after(() => foreign.dispose());
  assert.equal((await foreign.request("POST", url, { headers: reader })).status, 404);
  f.settings.preferences.video = null;
  assert.equal((await retry()).status, 503);
  f.settings.preferences.video = { channelId: "local", modelId: "seedance" };
  assert.equal((await retry()).status, 400);
  f.settings.channels.push({ ...f.settings.channels[0], id: "new", name: "新渠道" });
  f.settings.preferences.video = { channelId: "new", modelId: "minimax-h3" };
  f.deps.videoProvider.submitTask = submit;
  f.controls.pending = true;
  const result = data<{ retriedCount: number; skippedUnknownCount: number; versions: ViralVersion[] }>(await retry(), 202);
  assert.deepEqual([result.retriedCount, result.skippedUnknownCount, result.versions.length], [2, 1, 2]);
  assert.ok(result.versions.every(v => v.versionNo === 2 && v.status === "pending" && v.channelSnapshot?.channelId === "new"));
  assert.equal((await retry()).status, 409);
  f.controls.pending = false;
  await f.until(suiteId, "partial_failed");
  for (const task of await f.repo.listTasks(suiteId)) {
    const versions = await f.repo.listVersions(task.id);
    const [first, second] = versions;
    if (first.status === "completed" || first.errorCode === "VIDEO_SUBMISSION_UNKNOWN") assert.equal(versions.length, 1);
    else {
      assert.equal(second.status, "completed");
      for (const key of ["videoPrompt", "inputSnapshot", "promptTemplateSnapshot", "durationSeconds", "aspectRatio", "resolution"] as const)
        assert.deepEqual(second[key], first[key]);
    }
  }
  assert.equal(f.scripts.length, 1);
  assert.deepEqual(f.submits.map(req => req.channel.source.channelId), ["local", "new", "new"]);
  const unknown = await retry();
  assert.equal(unknown.status, 409);
  assert.equal((unknown.body as any).error.code, "VIDEO_SUBMISSION_UNKNOWN");
});

test("批次重试失败视频拒绝编剧阶段和已完成批次", async t => {
  const f = await fixture();
  t.after(() => f.app.dispose());
  f.controls.invalidPlan = true;
  const { suiteId } = data<{ suiteId: string }>(await f.post(), 201);
  const url = path + "/" + suiteId;
  for (const status of ["failed", "completed"]) {
    await f.until(suiteId, status);
    const response = await f.app.request("POST", url + "/retry-failed");
    assert.equal(response.status, 409);
    assert.equal((response.body as any).error.code, "INVALID_VIDEO_RETRY");
    if (status === "failed") {
      f.controls.invalidPlan = false;
      assert.equal((await f.app.request("POST", url + "/retry-script")).status, 202);
    }
  }
});

test("整个批次提交结果未知时，一键重试返回 409 且不重复提交", async t => {
  const f = await fixture(2);
  t.after(() => f.app.dispose());
  let submissions = 0;
  f.deps.videoProvider.submitTask = async () => {
    submissions++;
    throw new VideoProviderError("VIDEO_SUBMISSION_UNKNOWN", "提交结果未知");
  };
  const { suiteId } = data<{ suiteId: string }>(await f.post(), 201);
  await f.until(suiteId, "failed");
  const response = await f.app.request("POST", path + "/" + suiteId + "/retry-failed");
  assert.equal(response.status, 409);
  assert.ok("error" in response.body);
  assert.equal(response.body.error.code, "VIDEO_SUBMISSION_UNKNOWN");
  assert.equal(submissions, 2);
  for (const task of await f.repo.listTasks(suiteId)) assert.equal((await f.repo.listVersions(task.id)).length, 1);
});
