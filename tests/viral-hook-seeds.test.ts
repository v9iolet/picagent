import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Pool } from "pg";
import sharp from "sharp";
import { workspaceOwnerId } from "@picagent/core/auth/request-actor";
import { VibeApiVideoProvider } from "@picagent/core/providers/vibeapi-video-provider";
import { modelChannelNetwork } from "@picagent/core/providers/model-channel-network";
import { buildVideoSubmitBody, VideoProviderError } from "@picagent/core/providers/video-protocol";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import type { VideoChannel, VideoProvider, VideoSubmitRequest } from "@picagent/core/types";
import { hookLibraryManifest as seeds } from "@picagent/core/viral-video/hook-library-manifest";
import { VIRAL_HOOK_CATEGORIES } from "@picagent/shared/viral-video";
import { defaultVideoOptions } from "@picagent/shared/model-settings";
import { hookMetadataPatchSchema } from "@picagent/shared/viral-video-hooks";
import { runSeedCommand } from "../scripts/generate-viral-hook-seeds.js";
import { budget, generate, plan } from "../scripts/viral-hook-seeds/generate.js";
import { inspectAndCover, inspectProbe, inspectVideo, prepareVideo, sha256 } from "../scripts/viral-hook-seeds/media.js";
import { imagePlan, prepareReferences, reviewReference } from "../scripts/viral-hook-seeds/reference.js";
import { builtinHooks } from "@picagent/core/viral-video/hook-seeds";
import { retiredHooks } from "../scripts/viral-hook-seeds/retired-hooks.js";
import { transitionalHooks } from "../scripts/viral-hook-seeds/transitional-hooks.js";
import { artifacts, oldHookIds, publish } from "../scripts/viral-hook-seeds/publish.js";
import { modelSlug, reviewTask, selectSeeds, taskKey, withState } from "../scripts/viral-hook-seeds/state.js";

const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
const [first, second] = seeds;
const owner = "test-owner";
const source = { baseUrl: "https://video.example.com/v1", channelId: "test-channel", channelName: "Vibe" };
const channel: VideoChannel = { protocol: "openai-videos", source, model: "doubao-seedance-2-5-260628", apiKey: "test-key", baseUrl: source.baseUrl };
const h3 = { ...channel, model: "MiniMax-H3" };
const grok = { ...channel, model: "grok-imagine-video-1.5" };
const wan = { ...channel, model: "wan3.0-video-1080p" };
const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
const ffprobe = process.env.FFPROBE_PATH || "ffprobe";

test("070 发布种子与两条自产、十六条过渡素材的标注及迁移一致", async () => {
  const selected = [...seeds.filter(seed => ["H01", "H07"].includes(seed.code)), ...transitionalHooks]
    .sort((a, b) => a.sortOrder - b.sortOrder);
  assert.equal(selected.length, 18);
  assert.deepEqual(builtinHooks.map(h => h.id), selected.map(h => h.id));
  assert.equal(new Set(builtinHooks.map(h => h.videoObjectKey)).size, 18);
  for (const [index, hook] of builtinHooks.entries()) {
    const seed = selected[index];
    assert.match(hook.id, uuid);
    for (const key of ["name", "intro", "categoryCode", "sortOrder"] as const) assert.equal(hook[key], seed[key]);
    assert.deepEqual(hookMetadataPatchSchema.parse(hook), hookMetadataPatchSchema.parse({ ...seed, aspectRatio: "9:16" }));
    const mediaId = hook.videoObjectKey!.split("/")[1];
    assert.match(mediaId, uuid);
    assert.equal(hook.videoObjectKey, `viral-hooks/${mediaId}/video.mp4`);
    assert.equal(hook.coverObjectKey, `viral-hooks/${mediaId}/cover.webp`);
  }
  const { sql } = artifacts(builtinHooks, [...oldHookIds, ...retiredHooks.keys()]);
  assert.equal(await readFile("db/migrations/070_viral_video_hook_library_v2.sql", "utf8"), sql);
});

test("首轮清单六类各两条，标题、说明、手法与口播符合钩子契约", () => {
  assert.equal(seeds.length, 12);
  const frozen = seeds.map(({ candidates, generateAudio, aspectRatio, ...seed }) => seed);
  assert.equal(sha256(JSON.stringify(frozen)), "b77933d89e4cfaf7045a166bc9a31b13416ddba82a074744c1dd036af978193f");
  assert.deepEqual(seeds.filter(s => s.pilotPriority).map(s => s.code), ["H01", "H07"]);
  const lengths = seeds.map(s => s.spokenLine?.replace(/[^\p{L}\p{N}]/gu, "").length ?? 0);
  // 冻结原文 H04、H08 分别为 38、37 字，超出原计划 29–36 字。
  assert.deepEqual(lengths, [0, 0, 35, 38, 19, 22, 31, 37, 20, 0, 34, 32]);
  for (const category of Object.keys(VIRAL_HOOK_CATEGORIES)) assert.equal(seeds.filter(s => s.categoryCode === category).length, 2);
  assert.equal(new Set(seeds.map(s => s.id)).size, 12);
  for (const seed of seeds) {
    assert.match(seed.id, uuid);
    assert.ok(!oldHookIds.includes(seed.id));
    assert.ok(seed.name.trim() && seed.name.length <= 40 && seed.intro.length <= 200);
    assert.match(seed.intro, /前三秒/);
    assert.ok(seed.prompt.length > 50);
    assert.ok(seed.prompt.includes("{{IMAGE_1}}"));
    assert.ok(seed.productImagePrompt.includes("#FFFFFF"));
    assert.ok(Number.isSafeInteger(seed.version) && seed.version >= 1);
    assert.equal(seed.candidates, 1);
    hookMetadataPatchSchema.parse(seed);
    assert.ok(seed.revealAtMs && seed.revealAtMs <= 3000);
    assert.equal(seed.generateAudio, true);
    assert.deepEqual(seed.languages, seed.speechMode === "none" ? [] : ["zh-Hans"]);
    assert.equal(Boolean(seed.spokenLine), seed.speechMode !== "none");
    assert.equal(seed.aspectRatio, "9:16");
  }
  assert.deepEqual(selectSeeds(first.id + "," + first.id), [first]);
  assert.throws(() => selectSeeds(first.id + ",typo"));
  for (const patch of [{ version: first.version + 1 }, { prompt: "new" }]) {
    assert.notEqual(taskKey(first, "a", "hash"), taskKey({ ...first, ...patch }, "a", "hash"));
  }
  assert.notEqual(taskKey(first, "a", "hash"), taskKey(first, "b", "hash"));
  assert.notEqual(taskKey(first, "a", "hash"), taskKey(first, "a", "other"));
  assert.doesNotMatch(modelSlug("../../unsafe/foo"), /\.\.|[\/\\]/);
});

const signedUrl = "https://media.example.org/image.png?Expires=123&Signature=temp&secret=value";
const product = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: "white" } }).png().toBuffer();
const inlineProduct = "data:image/png;base64," + product.toString("base64");
async function tempDir(t: TestContext, ready = true) {
  const dir = await mkdtemp(join(tmpdir(), "hook-seed-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  t.mock.method(globalThis, "fetch", async () => new Response(new Uint8Array(product)));
  if (ready) await withState(dir, true, async state => {
    for (const { id } of seeds) {
      await mkdir(join(dir, id));
      await writeFile(join(dir, id, "product.png"), product);
      await writeFile(join(dir, id, "product-url.secret"), signedUrl, { mode: 0o600 });
      state.productImages[id] = { mediaId: id, sha256: sha256(product), width: 1024, height: 1024,
        model: "image", channelId: "img", submitted: "now", hasPublicUrl: true, publicUrlHost: "media.example.org",
        review: { status: "approved", reviewer: "A", reason: "无字", at: "now" } };
    }
    await state.save();
  });
  return dir;
}

function fakeProvider(bytes = Buffer.from("mock-video")) {
  const calls: VideoSubmitRequest[] = [];
  const queries: string[] = [];
  const provider: VideoProvider = {
    async submitTask(request) {
      calls.push(request);
      return { providerTaskId: "task-" + calls.length, rawStatus: "queued", renderedPrompt: request.prompt };
    },
    async queryTask({ providerTaskId }) {
      queries.push(providerTaskId);
      return { status: "completed", downloadUrl: "https://example.com/?secret=temporary" };
    },
    async downloadVideo() { return { bytes, mimeType: "video/mp4" }; },
  };
  return { provider, calls, queries };
}
const mockMedia = {
  async requireFfmpeg() {},
  async prepareVideo(dir: string, original: { mediaId: string; sha256: string }) {
    await writeFile(join(dir, "video.mp4"), await readFile(join(dir, "original-" + original.mediaId + ".mp4")));
    return { videoSha256: original.sha256, videoTranscoded: false };
  },
  async inspectAndCover(dir: string) {
    const cover = Buffer.from("mock-cover");
    await writeFile(join(dir, "cover.webp"), cover);
    return { passed: true as const, width: 720, height: 1280, durationSeconds: 5.125, trackSeconds: 5,
      size: 10, frames: [0.2, 1.3, 2.5, 3.7, 4.8], frameSeconds: 2, coverSha256: sha256(cover),
      volume: { mean: -17, max: -9 }, ffprobe: { durationSeconds: 5.125, trackSeconds: 5, audioSeconds: 5 } };
  },
};

test("CLI 用 admin 预演，审核商品图后双模型同题隔离，签名只存私密文件，单胜者发布", async t => {
  const dir = await tempDir(t, false);
  const { provider, calls } = fakeProvider();
  const original = process.env;
  process.env = { ...original, PG_HOST: "localhost", PG_USER: "demo", PG_PASSWORD: "test", PG_DATABASE: "test",
    MINIO_PUBLIC_ENDPOINT: "", MINIO_ENDPOINT: "http://localhost:9000", MINIO_BUCKET: "test", MINIO_ACCESS_KEY: "test", MINIO_SECRET_KEY: "test" };
  t.after(() => { process.env = original; });
  const magi = "magi-2";
  const gpt = "gpt-image-2.6-flare-special";
  const qwen = "qwen-image-2.1-pro";
  t.mock.method(Pool.prototype, "query", async (sql: string, params: string[]) => {
    assert.match(sql, /^\s*SELECT/i);
    if (sql.includes("auth_users")) {
      assert.match(sql, /lower\(username\) = lower\(\$1\)/);
      assert.deepEqual(params, ["admin"]);
      return { rows: [{ id: owner, username: "admin", role: "admin" }] };
    }
    assert.match(sql, /user_model_settings/);
    assert.equal(workspaceOwnerId(), owner);
    assert.deepEqual(params, [owner]);
    return { rows: [{ state: {
      preferences: { video: { channelId: source.channelId, modelId: channel.model }, image: { channelId: source.channelId, modelId: gpt } },
      channels: [{ ...channel, id: source.channelId, name: source.channelName, models: [
        { id: gpt, protocol: "openai-images", capability: "image" },
        { id: qwen, protocol: "dashscope-images", capability: "image" },
        ...[magi, channel.model].map(id => ({ id, capabilities: ["video"] }))] }],
    } }] };
  });
  const messages: string[] = [];
  t.mock.method(console, "log", (message: string) => messages.push(message));
  const submits = t.mock.method(modelChannelNetwork, "fetch", async (url: URL, init: RequestInit) => {
    if (url.pathname.endsWith("/edits")) {
      assert.equal(workspaceOwnerId(), owner);
      const form = init.body as FormData;
      assert.equal(form.get("size"), "1024x1024");
      assert.equal(form.get("response_format"), "url");
      assert.equal(form.get("prompt"), first.productImagePrompt);
      return Response.json({ data: [{ url: signedUrl }] });
    }
    assert.equal(url.pathname, "/v1/images/generations");
    assert.equal(JSON.parse(String(init.body)).model, qwen);
    return Response.json({ data: [{ b64_json: product.toString("base64") }] });
  });
  const args = ["--owner", "admin", "--only", first.id];
  const run = (...flags: string[]) => runSeedCommand([...args, ...flags], dir, provider, mockMedia);
  await run();
  assert.equal(JSON.parse(messages.at(-1)!).expectedTasks, 1);
  await run("prepare-ref", "--dry-run");
  assert.equal(JSON.parse(messages.at(-1)!).expectedImages, 1);
  assert.equal(submits.mock.callCount(), 0);
  assert.deepEqual(await readdir(dir), []);
  await assert.rejects(run("--execute", "--dry-run"), /不能同时/);
  await assert.rejects(run("--execute", "--max-tasks", "73"), /1–72/);
  await assert.rejects(run("prepare-ref", "--max-images", "73"), /1–72/);
  await assert.rejects(run("--execute"), /review-ref/);
  await run("prepare-ref", "--execute");
  await run("prepare-ref", "--execute");
  assert.equal(submits.mock.callCount(), 1);
  const secret = join(dir, first.id, "product-url.secret");
  assert.equal((await stat(secret)).mode & 0o777, 0o600);
  assert.equal(await readFile(secret, "utf8"), signedUrl);
  await assert.rejects(run("--execute"), /review-ref/);
  const approve = ["--id", first.id, "--status", "approved", "--reviewer", "A", "--reason", "露出清晰"];
  await runSeedCommand(["review-ref", ...approve], dir);
  for (const [model, resolution] of [[grok.model, "720p"], [wan.model, "1080p"]]) {
    await run("--dry-run", "--model", model, "--fail-fast");
    const preview = JSON.parse(messages.at(-1)!);
    assert.equal(preview.channelId, source.channelId);
    assert.equal(preview.model, model);
    assert.equal(preview.supports.resolution, resolution);
    assert.equal(preview.failFast, true);
    assert.deepEqual(preview.blockers, []);
  }
  await writeFile(secret, "http://media.example.org/image.png");
  await assert.rejects(run("--execute"), /HTTPS/);
  await writeFile(secret, signedUrl);
  assert.equal(calls.length, 0);
  for (const model of [magi, channel.model]) {
    await run("--model", model, "--execute");
    assert.equal(JSON.parse(messages.at(-1)!).supports.resolution, "1080p");
    assert.equal((await readFile(join(dir, first.id, model, "video.mp4"))).toString(), "mock-video");
    await runSeedCommand(["review", ...approve, "--model", model], dir);
  }
  assert.deepEqual(calls.map(r => buildVideoSubmitBody(r)), [magi, channel.model].map(model => ({
    model, prompt: first.prompt.replaceAll("{{IMAGE_1}}", "@Image1"), aspect_ratio: "9:16", duration: 5, resolution: "1080p",
    generate_audio: true, watermark: false, image_urls: [signedUrl],
  })));
  await assert.rejects(runSeedCommand(["review", ...approve], dir), /--model/);
  const storage = new MemoryStorage();
  const ts = join(dir, "hooks.ts"), sql = join(dir, "hooks.sql");
  await withState(dir, true, async state => {
    await assert.rejects(publish(state, storage, ts, sql), /只能通过一个/);
    assert.equal(storage.keys().length, 0);
    await reviewTask(state, first, "rejected", "未选中", "A", false, magi);
    const [row] = await publish(state, storage, ts, sql);
    assert.equal(row.videoObjectKey, "viral-hooks/" + state.tasks[1].downloaded!.mediaId + "/video.mp4");
    for (const key of ["code", "prompt", "productImagePrompt", "generateAudio", "referenceUrl", "version", "candidates",
      "spokenLine", "soundCue", "pilotPriority", "cutCount"]) assert.ok(!(key in row));
  });
  const raw = await readFile(join(dir, "state.json"), "utf8");
  const report = await readFile(join(dir, "qc-report.md"), "utf8");
  assert.doesNotMatch(raw + report + messages.join(""), /test-key|secret=|Expires=|Signature=/);
  assert.equal(JSON.parse(raw).productImages[first.id].publicUrlHost, "media.example.org");
  assert.equal(report.match(/商品定妆图/g)?.length, 1);
  assert.match(report, /magi-2\/video.mp4/);
  assert.match(report, /doubao-seedance-2-5-260628\/video.mp4/);
  assert.ok(report.includes(first.soundCue));
  assert.ok(report.includes(`计划切镜 ${first.cutCount} 次`));
  args[3] = second.id;
  await run("prepare-ref", "--image-model", qwen, "--execute");
  await runSeedCommand(["review-ref", ...approve.map(arg => arg === first.id ? second.id : arg)], dir);
  await assert.rejects(run("--execute"), /qwen-image/);
  await run("prepare-ref", "--public-ref-base-url", "https://static.example.org/hooks", "--execute");
  assert.equal(submits.mock.callCount(), 2);
  await run("--resolution", "720p", "--execute");
  assert.equal(calls[2].resolution, "720p");
  assert.equal(calls[2].images[0], "https://static.example.org/hooks/" + second.id + "/product.png");
});

test("Grok 预演仅要求审核通过，提交前校验本地商品图，缺少直链也能内联", async t => {
  const dir = await tempDir(t);
  const { provider, calls } = fakeProvider();
  const remote = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected HTTP"); });
  await rm(join(dir, first.id, "product-url.secret"));
  const path = join(dir, first.id, "product.png");
  await writeFile(path, "tampered");
  await withState(dir, true, async state => {
    const image = state.productImages[first.id];
    image.hasPublicUrl = false;
    const preview = plan(state, [first], owner, grok);
    assert.deepEqual(preview.blockers, []);
    assert.deepEqual(preview.resolutions, ["480p", "720p"]);
    assert.equal(preview.supports.resolution, "720p");
    const invalid = plan(state, [first], owner, grok, 2, "1080p");
    assert.equal(invalid.supports.resolution, null);
    assert.match(invalid.blockers.join(), /1080p/);
    for (const other of [wan, channel]) assert.match(plan(state, [first], owner, other).blockers.join(), /HTTPS/);
    const review = image.review;
    delete image.review;
    await assert.rejects(generate(state, [first], owner, grok, 2, provider, mockMedia), /review-ref/);
    image.review = review;
    await assert.rejects(generate(state, [first], owner, grok, 2, provider, mockMedia), /SHA-256/);
    assert.equal(calls.length, 0);
    assert.equal(state.tasks.length, 0);
    await writeFile(path, product);
    await generate(state, [first], owner, grok, 2, provider, mockMedia);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].resolution, "720p");
    assert.deepEqual(calls[0].images, [inlineProduct]);
    assert.equal(remote.mock.callCount(), 0);
  });
  assert.doesNotMatch(await readFile(join(dir, "state.json"), "utf8"), /data:image/);
});

test("Grok 已受理任务即使缺少原图也可续查，不会重新提交", async t => {
  const dir = await tempDir(t);
  const { provider, calls, queries } = fakeProvider();
  const query = provider.queryTask;
  const run = () => withState(dir, true, state => generate(state, [first], owner, grok, 1, provider, mockMedia));
  provider.queryTask = async () => { throw new Error("断网"); };
  await assert.rejects(run(), /续查/);
  await rm(join(dir, first.id, "product.png"));
  provider.queryTask = query;
  await run();
  assert.equal(calls.length, 1);
  assert.deepEqual(queries, ["task-1"]);
});

test("Grok 显式参考图和 Wan 公网直链均须校验远端字节", async t => {
  const dir = await tempDir(t);
  const { provider, calls } = fakeProvider();
  const remote = t.mock.method(globalThis, "fetch", async () => new Response(new Uint8Array(Buffer.concat([product, product]))));
  await withState(dir, true, async state => {
    await assert.rejects(generate(state, [{ ...first, referenceUrl: signedUrl }], owner, grok, 2, provider, mockMedia), /不可达或 SHA-256/);
    await assert.rejects(generate(state, [first], owner, wan, 2, provider, mockMedia), /不可达或 SHA-256/);
    assert.equal(remote.mock.callCount(), 2);
    assert.equal(calls.length, 0);
    remote.mock.restore();
    await generate(state, [{ ...first, referenceUrl: signedUrl }], owner, grok, 2, provider, mockMedia);
    await generate(state, [first], owner, wan, 2, provider, mockMedia);
    assert.deepEqual(calls.map(r => r.images), [[signedUrl], [signedUrl]]);
  });
});

test("--fail-fast 异步失败与明确未受理都停止批次，重跑不再提交，状态和报告只保留安全错误码", async t => {
  for (const [code, reason] of [
    ["input_download_failed", "上游失败: input_download_failed"], [signedUrl, "上游失败"], [channel.apiKey, "上游失败"],
    ["model_not_found", "HTTP 404 未受理"],
  ]) {
    const dir = await tempDir(t);
    const { provider } = fakeProvider();
    const submit = provider.submitTask;
    let attempts = 0;
    provider.submitTask = async request => {
      attempts++;
      if (code === "model_not_found") throw Object.assign(new VideoProviderError(code, signedUrl, 404), { confirmedUnaccepted: true });
      return submit(request);
    };
    provider.queryTask = async () => ({ status: "failed", errorCode: code, errorMessage: signedUrl + channel.apiKey });
    const run = () => withState(dir, true, state => generate(state, [first, second], owner, grok, 2, provider, mockMedia, undefined, true));
    await assert.rejects(run(), code === "model_not_found" ? /HTTP 404 未受理 \(model_not_found\)/ : new RegExp(reason));
    await assert.rejects(run(), /禁止重复提交/);
    assert.equal(attempts, 1);
    const raw = await readFile(join(dir, "state.json"), "utf8");
    const report = await readFile(join(dir, "qc-report.md"), "utf8");
    assert.equal(JSON.parse(raw).tasks[0].failureReason, reason);
    assert.ok(report.includes(reason));
    assert.doesNotMatch(raw + report, /test-key|secret=|Signature=|data:image/);
  }
});

test("预算累计跨版本、失败与历史任务，拒绝越界和并发写入", async t => {
  const dir = await tempDir(t);
  const { provider, calls } = fakeProvider();
  assert.equal(budget(), 24);
  assert.equal(budget(72), 72);
  for (const n of [73, -1, 0, NaN, 1.5, Infinity]) assert.throws(() => budget(n));
  await withState(dir, true, async state => {
    await assert.rejects(withState(dir, true, async () => {}), /已锁定/);
    await assert.rejects(generate(state, seeds, owner, channel, 1, provider, mockMedia), /预算/);
    for (const patch of [{ durations: [8] }, { aspectRatios: ["16:9"] }, { resolutions: ["480P"] }]) {
      const restricted = { ...h3, videoOptions: { ...defaultVideoOptions(h3.model), ...patch } };
      await assert.rejects(generate(state, seeds, owner, restricted, 24, provider, mockMedia), /渠道不支持/);
    }
    assert.equal(calls.length, 0);
    provider.queryTask = async () => ({ status: "failed" });
    for (let version = 1; version <= 24; version++) {
      const seed = { ...first, version };
      await generate(state, [seed], owner, channel, 24, provider, mockMedia);
      await reviewTask(state, seed, "rejected", "上游失败", "A");
    }
  });
  await withState(dir, true, async state => {
    assert.equal(plan(state, [second], owner, channel).history, 24);
    await assert.rejects(generate(state, [second], owner, channel, 24, provider, mockMedia), /预算/);
    assert.equal(calls.length, 24);
  });
});

test("提交丢失响应先对账，查询中断按同渠道原 ID 续查，下载后重跑不扣费", async t => {
  const dir = await tempDir(t);
  const { provider, calls, queries } = fakeProvider();
  const run = (user = owner) => withState(dir, true, s => generate(s, [first], user, channel, 1, provider, mockMedia));
  const query = provider.queryTask;
  provider.queryTask = async () => { throw new Error("断网"); };
  await assert.rejects(run(), /续查/);
  await assert.rejects(run("other"), /账号或渠道/);
  provider.queryTask = query;
  await run();
  await run();
  assert.equal(calls.length, 1);
  assert.deepEqual(queries, ["task-1"]);
  let attempts = 0;
  provider.submitTask = async () => { attempts++; throw new Error("断网"); };
  const unknown = () => withState(dir, true, s => generate(s, [second], owner, channel, 2, provider, mockMedia));
  await assert.rejects(unknown(), /对账/);
  await assert.rejects(unknown(), /对账/);
  await assert.rejects(withState(dir, true, s => generate(s, [seeds[2]], owner, channel, 24, provider, mockMedia)), /对账/);
  assert.equal(attempts, 1);
});

test("质检拒绝的样片不能人工放行，退回后只给新版本提交一次", async t => {
  const dir = await tempDir(t);
  const { provider, calls } = fakeProvider();
  await withState(dir, true, async state => {
    await generate(state, [first], owner, channel, 2, provider, {
      ...mockMedia, async inspectAndCover() { return { passed: false as const, frames: undefined, volume: undefined, reason: "时长过短" }; },
    });
    await assert.rejects(reviewTask(state, first, "approved", "通过", "A"), /质检合格/);
    const next = { ...first, version: first.version + 1 };
    await assert.rejects(generate(state, [next], owner, channel, 2, provider, mockMedia), /须先退回/);
    await reviewTask(state, first, "rejected", "时长过短", "A");
    await generate(state, [first], owner, channel, 2, provider, mockMedia);
    assert.equal(calls.length, 1);
    await generate(state, [next], owner, channel, 2, provider, mockMedia);
    assert.equal(calls.length, 2);
    assert.notEqual(state.tasks[0].downloaded?.mediaId, state.tasks[1].downloaded?.mediaId);
  });
});

function box(type: string, ...parts: Buffer[]) {
  const bytes = Buffer.concat([Buffer.alloc(8), ...parts]);
  bytes.writeUInt32BE(bytes.length);
  bytes.write(type, 4);
  return bytes;
}

function movie(containerMs: number, trackMs: number, width = 720, height = 1280, codec = "avc1") {
  function header(ms: number) {
    const bytes = Buffer.alloc(20);
    bytes.writeUInt32BE(1000, 12);
    bytes.writeUInt32BE(ms, 16);
    return bytes;
  }
  const tkhd = Buffer.alloc(84);
  tkhd.writeUInt32BE(width * 65536, 76);
  tkhd.writeUInt32BE(height * 65536, 80);
  const stsd = box("stsd", Buffer.alloc(8), box(codec));
  const mdia = box("mdia", box("hdlr", Buffer.alloc(8), Buffer.from("vide")), box("mdhd", header(trackMs)),
    box("minf", box("stbl", stsd)));
  return Buffer.concat([box("ftyp", Buffer.from("isom"), Buffer.alloc(4)),
    box("moov", box("mvhd", header(containerMs)), box("trak", box("tkhd", tkhd), mdia))]);
}

test("不对容器或视频轨时长取整，独立校验 3.999、4.000、6.000、6.001 秒", () => {
  for (const ms of [3999, 4000, 6000, 6001]) {
    for (const bytes of [movie(ms, 5000), movie(5000, ms)]) {
      if (ms === 4000 || ms === 6000) assert.doesNotThrow(() => inspectVideo(bytes));
      else assert.throws(() => inspectVideo(bytes), /时长/);
    }
  }
  assert.throws(() => inspectVideo(movie(5000, 5000, 719)), /720/);
  assert.throws(() => inspectVideo(movie(5000, 5000, 750)), /9:16/);
  assert.throws(() => inspectVideo(movie(5000, 5000, 720, 1280, "hvc1")), /H.264/);
  assert.throws(() => inspectVideo(Buffer.alloc(50 * 1024 ** 2 + 1)), /50 MiB/);
});

test("720p 和 1080p 严格按 9:16，768P 仅接受指定的四种竖版尺寸", () => {
  for (const [w, h] of [[720, 1280], [1080, 1920], [768, 1344], [768, 1360], [768, 1366], [768, 1376]]) {
    assert.doesNotThrow(() => inspectVideo(movie(5000, 5000, w, h)));
  }
  for (const [w, h] of [[720, 1281], [1080, 1919], [750, 1280], [768, 768], [1344, 768],
    [768, 1343], [768, 1345], [768, 1365], [768, 1377], [767, 1344], [769, 1344]]) {
    assert.throws(() => inspectVideo(movie(5000, 5000, w, h)), /9:16/);
  }
});

test("ffprobe 的旋转标签和显示矩阵都按正负 90、270 度交换宽高", () => {
  const meta = { width: 768, height: 1344 };
  function inspect(rotation: object) {
    return inspectProbe({ format: { duration: "5" },
      streams: [{ codec_type: "video", pix_fmt: "yuv420p", codec_name: "h264", duration: "5", width: 1344, height: 768, ...rotation }] }, meta, false);
  }
  for (const angle of [90, -90, 270, -270]) {
    assert.doesNotThrow(() => inspect({ tags: { rotate: String(angle) } }));
    assert.doesNotThrow(() => inspect({ side_data_list: [{ rotation: angle }] }));
  }
  for (const angle of [0, 180, 360, 89]) {
    assert.throws(() => inspect({ side_data_list: [{ rotation: angle }] }), /尺寸/);
  }
});

test("H3 分两次 --only 各取六类一条，复用历史预算，审批需人工确认无水印", async t => {
  const dir = await tempDir(t);
  const { provider, calls } = fakeProvider();
  const media = mockMedia;
  for (const batch of [0, 1]) {
    const only = seeds.filter((_, i) => i % 2 === batch).map(s => s.id).join(",");
    const selected = selectSeeds(only);
    assert.equal(new Set(selected.map(s => s.categoryCode)).size, 6);
    await withState(dir, true, async state => {
      const preview = plan(state, selected, owner, h3);
      assert.deepEqual(preview.blockers, []);
      assert.equal(preview.supports.resolution, "768P");
      assert.equal(preview.supports.audioToggle, false);
      assert.equal(preview.supports.watermarkToggle, false);
      assert.equal(preview.history, batch * 6);
      assert.equal(preview.expectedTasks, 6);
      await generate(state, selected, owner, h3, 24, provider, media);
      for (const seed of selected) {
        assert.equal(state.latest(seed, h3.model)?.downloaded?.audioStripped, false);
        assert.equal(state.latest(seed, h3.model)?.review, undefined);
      }
      assert.equal(plan(state, selected, owner, h3).expectedTasks, 0);
    });
  }
  assert.equal(calls.length, 12);
  for (const request of calls) {
    assert.equal(request.resolution, "768P");
    assert.deepEqual(buildVideoSubmitBody(request), { model: h3.model, prompt: request.prompt.replaceAll("{{IMAGE_1}}", "<Picture 1>"), aspect_ratio: "9:16", seconds: "5", image_urls: [inlineProduct] });
  }
  const review = ["review", "--id", first.id, "--status", "approved", "--reviewer", "A", "--reason", "画面干净"];
  await assert.rejects(runSeedCommand(review, dir), /confirm-no-watermark/);
  await runSeedCommand([...review, "--confirm-no-watermark"], dir);
  const storage = new MemoryStorage();
  await withState(dir, true, async state => {
    assert.equal(state.latest(first, h3.model)?.review?.noWatermark, true);
    await reviewTask(state, second, "rejected", "有水印", "B");
    const [row] = await publish(state, storage, join(dir, "seeds.ts"), join(dir, "seed.sql"));
    assert.equal((await storage.get(row.videoObjectKey!))?.bytes.toString(), "mock-video");
  });
  const report = await readFile(join(dir, "qc-report.md"), "utf8");
  assert.match(report, /审核人已确认无水印/);
  assert.match(report, /须人工检查水印和乱码/);
});

test("找不到 FFMPEG_PATH 时不提交、不占预算，处理原片中断可直接恢复", async t => {
  const dir = await tempDir(t);
  const { provider, calls, queries } = fakeProvider();
  const original = process.env;
  process.env = { ...original, FFMPEG_PATH: join(dir, "missing-ffmpeg") };
  t.after(() => { process.env = original; });
  await withState(dir, true, async state => {
    await assert.rejects(generate(state, [first], owner, h3, 24, provider), /FFMPEG_PATH/);
    assert.equal(calls.length, 0);
    assert.equal(state.tasks.length, 0);
    await assert.rejects(generate(state, [first], owner, h3, 24, provider, { ...mockMedia,
      async prepareVideo() { throw new Error("处理失败"); } }), /处理失败/);
    assert.equal(state.tasks[0].original?.sha256, sha256("mock-video"));
    assert.equal(state.tasks[0].downloaded, undefined);
  });
  await withState(dir, true, async state => {
    await generate(state, [first], owner, h3, 1, provider, mockMedia);
    assert.equal(calls.length, 1);
    assert.equal(queries.length, 1);
    assert.equal(state.tasks[0].downloaded?.audioStripped, false);
  });
});

test("PATH 缺少 ffprobe 时在提交之前停止，不占用预算", async t => {
  const dir = await tempDir(t);
  const { provider, calls } = fakeProvider();
  const env = process.env;
  await writeFile(join(dir, "ffmpeg"), "#!/bin/sh\necho 'ffmpeg version test'\n", { mode: 0o755 });
  process.env = { ...env, PATH: dir, FFMPEG_PATH: "", FFPROBE_PATH: "" };
  t.after(() => { process.env = env; });
  await withState(dir, true, async state => {
    await assert.rejects(generate(state, [first], owner, channel, 1, provider), /ffprobe/);
    assert.equal(calls.length, 0);
    assert.equal(state.tasks.length, 0);
  });
});

test("质检中途丢失 ffprobe 不落盘质检结论，恢复后只续检", async t => {
  if (spawnSync(ffmpeg, ["-version"]).error || spawnSync(ffprobe, ["-version"]).error) return t.skip("需要 ffmpeg 和 ffprobe");
  const dir = await tempDir(t);
  const file = join(dir, "fixture.mp4");
  execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=s=720x1280:r=24:d=5",
    "-f", "lavfi", "-i", "sine=duration=5", "-c:a", "aac", "-c:v", "libx264", "-preset", "ultrafast", file]);
  const { provider, calls, queries } = fakeProvider(await readFile(file));
  const env = process.env;
  t.after(() => { process.env = env; });
  const download = provider.downloadVideo;
  provider.downloadVideo = async request => {
    process.env = { ...env, FFPROBE_PATH: join(dir, "missing-ffprobe") };
    return download(request);
  };
  const run = () => withState(dir, true, state => generate(state, [first], owner, channel, 1, provider));
  await assert.rejects(run(), /ffprobe/);
  const [pending] = JSON.parse(await readFile(join(dir, "state.json"), "utf8")).tasks;
  assert.ok(pending.original);
  assert.equal(pending.qc, undefined);
  process.env = env;
  await run();
  const [done] = JSON.parse(await readFile(join(dir, "state.json"), "utf8")).tasks;
  assert.equal(done.qc.passed, true);
  assert.equal(done.qc.ffprobe.trackSeconds, 5);
  assert.equal(calls.length, 1);
  assert.equal(queries.length, 1);
});

test("旧版没有 ffprobe 结果的通过记录必须重检，不能直接发布", async t => {
  const dir = await tempDir(t);
  const { provider, calls, queries } = fakeProvider();
  const run = () => withState(dir, true, state => generate(state, [first], owner, channel, 1, provider, mockMedia));
  await run();
  const file = join(dir, "state.json");
  const legacy = JSON.parse(await readFile(file, "utf8"));
  legacy.tasks[0].qc.ffprobe = null;
  legacy.tasks[0].review = { status: "approved", reviewer: "A", reason: "旧审核", at: new Date().toISOString() };
  await writeFile(file, JSON.stringify(legacy));
  await withState(dir, false, async state => {
    assert.equal(plan(state, [first], owner, channel).resumeTasks, 1);
    await assert.rejects(publish(state, new MemoryStorage(), join(dir, "seeds.ts"), join(dir, "seed.sql")), /审核/);
  });
  await run();
  const [task] = JSON.parse(await readFile(file, "utf8")).tasks;
  assert.equal(task.qc.ffprobe.trackSeconds, 5);
  assert.equal(calls.length, 1);
  assert.equal(queries.length, 1);
});

test("模拟 H3 下载带声 MP4，纯音效及口播均保留原片音轨并抽取五帧拼图及封面", async t => {
  if (spawnSync(ffmpeg, ["-version"]).error || spawnSync(ffprobe, ["-version"]).error) return t.skip("需要 ffmpeg 和 ffprobe");
  const dir = await tempDir(t);
  const file = join(dir, "fixture.mp4");
  execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=768x1344:r=24:d=5",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=5", "-c:a", "aac", "-c:v", "libx264", "-preset", "ultrafast", file]);
  const original = await readFile(file);
  const { provider } = fakeProvider(original);
  const videoHash = (path: string) => sha256(execFileSync(ffmpeg, ["-v", "error", "-i", path, "-map", "0:v", "-c:v", "copy", "-f", "h264", "-"]));
  const audio = (path: string) => execFileSync(ffprobe, ["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_name",
    "-of", "csv=p=0", path], { encoding: "utf8" }).trim();
  await withState(dir, true, async state => {
    await generate(state, [first, seeds[10]], owner, h3, 2, provider);
    for (const task of state.tasks) {
      const path = join(dir, task.id, modelSlug(h3.model));
      const raw = join(path, `original-${task.original!.mediaId}.mp4`);
      const result = join(path, "video.mp4");
      assert.deepEqual(await readFile(raw), original);
      assert.equal(videoHash(result), videoHash(raw));
      assert.deepEqual(await readFile(result), original);
      assert.equal(task.downloaded?.videoTranscoded, false);
      const qc = task.qc;
      assert.ok(qc?.passed, JSON.stringify(qc));
      assert.equal(qc.trackSeconds, 5);
      assert.deepEqual([qc.width, qc.height], [768, 1344]);
      assert.equal(qc.ffprobe.trackSeconds, 5);
      assert.equal(audio(raw), "aac");
      assert.equal(audio(result), "aac");
      assert.deepEqual(qc.frames, [0.2, 1.3, 2.5, 3.7, 4.8]);
      for (const name of ["cover", "frame-1", "frame-2", "frame-3", "frame-4", "frame-5", "contact-sheet"]) {
        const meta = await sharp(join(path, name + ".webp")).metadata();
        assert.equal(meta.format, "webp");
        if (name === "contact-sheet") assert.deepEqual([meta.width, meta.height], [3600, 1280]);
      }
    }
  });
  assert.match(await readFile(join(dir, "qc-report.md"), "utf8"), /contact-sheet.webp/);
});

test("publish 只接收通过项，校验本地与回读哈希，种子与 SQL 全字段一致且仅删除旧内置 ID", async t => {
  const dir = await tempDir(t);
  const { provider } = fakeProvider();
  const storage = new MemoryStorage();
  const ts = join(dir, "hook-seeds.ts"), sql = join(dir, "migration.sql");
  await withState(dir, true, async state => {
    await generate(state, [first, second, seeds[2]], owner, channel, 3, provider, mockMedia);
    await reviewTask(state, first, "approved", "可见", "A");
    await reviewTask(state, second, "rejected", "有水印", "A");
    const invalid = { get: async () => null, put: async () => {} };
    await assert.rejects(publish(state, invalid, ts, sql), /上传后 SHA-256/);
    assert.equal(state.tasks[0].published, undefined);
    await publish(state, storage, ts, sql);
    assert.equal(storage.keys().length, 2);
    for (const file of [ts, sql]) assert.equal((await stat(file)).mode & 0o777, 0o644);
    assert.equal((await stat(join(dir, "state.json"))).mode & 0o777, 0o600);
    const text = await readFile(ts, "utf8");
    assert.doesNotMatch(text, /prompt|generateAudio|test-key|mixkit/i);
    const [record] = JSON.parse(text.match(/HookRecord\[\] = ([\s\S]+?);\n/)![1]);
    assert.equal(record.id, first.id);
    assert.equal(record.durationSeconds, 5.125);
    assert.equal(record.videoSourceKind, "upload");
    assert.equal(record.isBuiltin, true);
    const media = state.tasks[0].published!;
    assert.match(media.mediaId, uuid);
    assert.equal(record.videoObjectKey, `viral-hooks/${media.mediaId}/video.mp4`);
    assert.equal(record.coverObjectKey, `viral-hooks/${media.mediaId}/cover.webp`);
    assert.equal(sha256((await storage.get(record.videoObjectKey))!.bytes), state.tasks[0].downloaded?.videoSha256);
    const migration = await readFile(sql, "utf8");
    await publish(state, storage, ts, sql);
    assert.equal(storage.keys().length, 2);
    assert.equal(await readFile(sql, "utf8"), migration);
    const records = JSON.parse(migration.match(/'([\s\S]+?)'::jsonb/)![1].replaceAll("''", "'"));
    assert.deepEqual(records, [Object.fromEntries(Object.entries(record).map(([key, value]) =>
      [key.replace(/[A-Z]/g, c => "_" + c.toLowerCase()), value]))]);
    assert.match(migration, /ON CONFLICT \(id\) DO NOTHING/);
    const deletion = migration.split("DELETE FROM suite_workbench.viral_video_hooks")[1];
    assert.match(deletion, /WHERE is_builtin = true AND owner_user_id IS NULL AND id IN/);
    assert.deepEqual([...deletion.matchAll(/'([0-9a-f-]+)'/g)].map(m => m[1]), oldHookIds);
    assert.equal(oldHookIds.length, 18);
    await writeFile(join(dir, first.id, channel.model, "cover.webp"), "changed");
    await assert.rejects(publish(state, storage, ts, sql), /本地视频或封面 SHA-256/);
  });
});

test("生图提交前持久化占位，断网后不能重复扣费或越过预算", async t => {
  const dir = await tempDir(t, false);
  const imageChannel = { ...channel, protocol: "openai-images" as const };
  const submit = t.mock.method(modelChannelNetwork, "fetch", async () => {
    const raw = JSON.parse(await readFile(join(dir, "state.json"), "utf8"));
    assert.equal(raw.imageAttempts[0].status, "pending");
    throw new Error(signedUrl);
  });
  await withState(dir, true, async state => {
    assert.match(imagePlan(state, [first, second], 1).blockers.join(), /预算/);
    await assert.rejects(prepareReferences(state, [first], owner, imageChannel, 1), /对账/);
  });
  await withState(dir, true, async state => {
    await assert.rejects(prepareReferences(state, [first], owner, imageChannel, 24), /对账/);
  });
  assert.equal(submit.mock.callCount(), 1);
  assert.doesNotMatch(await readFile(join(dir, "state.json"), "utf8"), /Signature/);
});

test("公网商品图不可达或内容变动时禁止提交视频", async t => {
  const dir = await tempDir(t);
  const { provider, calls } = fakeProvider();
  await withState(dir, true, async state => {
    for (const status of [403, 200]) {
      t.mock.method(globalThis, "fetch", async () => new Response(new Uint8Array(Buffer.concat([product, product])), { status }));
      await assert.rejects(generate(state, [first], owner, channel, 1, provider, mockMedia), /不可达或 SHA-256/);
    }
    assert.equal(state.tasks.length, 0);
    assert.equal(calls.length, 0);
  });
});

test("明确 400 和 429 无任务 ID 可重试，缺少确认、非白名单或带 ID 时保留对账锁", async t => {
  const dir = await tempDir(t);
  const { provider, calls } = fakeProvider();
  const submit = provider.submitTask;
  const run = () => withState(dir, true, state => generate(state, [first], owner, channel, 1, provider, mockMedia));
  for (const status of [400, 429]) {
    provider.submitTask = async () => { throw Object.assign(new Error(signedUrl), { status, confirmedUnaccepted: true }); };
    await assert.rejects(run(), /未受理/);
    const raw = await readFile(join(dir, "state.json"), "utf8");
    assert.doesNotMatch(raw, /Signature/);
    assert.equal(JSON.parse(raw).tasks[0].failed, true);
    assert.equal(JSON.parse(raw).tasks[0].confirmedUnaccepted, true);
  }
  provider.submitTask = submit;
  await run();
  assert.equal(calls.length, 1);
  const [accepted] = JSON.parse(await readFile(join(dir, "state.json"), "utf8")).tasks;
  assert.equal(accepted.confirmedUnaccepted, undefined);
  for (const cause of [{ status: 400 }, { status: 499, confirmedUnaccepted: true },
    { status: 400, confirmedUnaccepted: true, providerTaskId: "pending" }]) {
    const folder = await tempDir(t);
    let attempts = 0;
    provider.submitTask = async () => { attempts++; throw cause; };
    for (let i = 0; i < 2; i++) {
      await assert.rejects(withState(folder, true, state => generate(state, [first], owner, channel, 1, provider, mockMedia)), /对账/);
    }
    assert.equal(attempts, 1);
  }
});

test("ffmpeg 10-bit HEVC 原片自动转 8-bit H.264，AAC 逐字节保留，五帧和音量质检通过", async t => {
  if (spawnSync(ffmpeg, ["-version"]).error || spawnSync(ffprobe, ["-version"]).error) return t.skip("需要 ffmpeg 和 ffprobe");
  const dir = await tempDir(t, false);
  const source = join(dir, "original-hevc.mp4"), target = join(dir, "video.mp4");
  const x265 = execFileSync(ffmpeg, ["-hide_banner", "-h", "encoder=libx265"], { encoding: "utf8" }).includes("yuv420p10le");
  execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=c=orange:s=1080x1920:r=12:d=5",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=5", "-c:a", "aac", "-preset", "ultrafast",
    ...(x265 ? ["-c:v", "libx265", "-pix_fmt", "yuv420p10le", "-x265-params", "log-level=error"] :
      ["-c:v", "libx264", "-pix_fmt", "yuv444p"]), source]);
  const stream = (file: string) => JSON.parse(execFileSync(ffprobe, ["-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=codec_name,pix_fmt", "-of", "json", file], { encoding: "utf8" })).streams[0];
  const audio = (file: string) => execFileSync(ffmpeg, ["-v", "error", "-i", file, "-map", "0:a:0", "-c:a", "copy", "-f", "adts", "-"]);
  const hash = sha256(await readFile(source));
  if (x265) {
    assert.equal(stream(source).codec_name, "hevc");
    assert.equal(stream(source).pix_fmt, "yuv420p10le");
  }
  const prepared = await prepareVideo(dir, { mediaId: "hevc", sha256: hash }, false);
  assert.equal(prepared.videoTranscoded, true);
  assert.equal(sha256(await readFile(source)), hash);
  assert.equal(stream(target).codec_name, "h264");
  assert.equal(stream(target).pix_fmt, "yuv420p");
  assert.deepEqual(audio(target), audio(source));
  const qc = await inspectAndCover(dir, prepared.videoSha256, first.revealAtMs);
  assert.ok(qc.passed, JSON.stringify(qc));
  assert.deepEqual([qc.width, qc.height], [1080, 1920]);
  assert.ok(qc.volume && qc.volume.max >= -42 && qc.volume.mean <= qc.volume.max);
  assert.deepEqual(qc.frames, [0.2, 1.3, 2.5, 3.7, 4.8]);
});

for (const fixture of ["无音轨", "-60 dB", "音轨过短"]) {
  test("ffmpeg 硬质检拒绝" + fixture, async t => {
    if (spawnSync(ffmpeg, ["-version"]).error || spawnSync(ffprobe, ["-version"]).error) return t.skip("需要 ffmpeg 和 ffprobe");
    const dir = await tempDir(t, false);
    const file = join(dir, "video.mp4");
    const audio = fixture === "无音轨" ? ["-an"] : ["-f", "lavfi", "-i",
      fixture === "音轨过短" ? "sine=duration=4" : "sine=duration=5,volume=-60dB", "-c:a", "aac"];
    execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=s=720x1280:r=12:d=5",
      ...audio, "-c:v", "libx264", "-preset", "ultrafast", file]);
    const qc = await inspectAndCover(dir, sha256(await readFile(file)), 500);
    assert.ok(!qc.passed);
    assert.match(qc.reason, fixture === "无音轨" ? /缺少 AAC/ : fixture === "音轨过短" ? /时长差/ : /峰值音量/);
  });
}

test("商品图拒绝低清图，退回后才重做，MinIO 上传失败可免扣费续传并私存签名", async t => {
  const dir = await tempDir(t, false);
  const imageChannel = { ...channel, protocol: "dashscope-images" as const };
  const tiny = await sharp(product).resize(767, 767).png().toBuffer();
  let bytes = tiny;
  const submit = t.mock.method(modelChannelNetwork, "fetch", async () => Response.json({ data: [{ b64_json: bytes.toString("base64") }] }));
  const storage = {
    async put({ bytes }: { bytes: Buffer }) { assert.deepEqual(bytes, product); },
    async publicMediaUrl(key: string, expiry?: number) {
      assert.match(key, /^viral-hook-refs\/.+\/product.png$/);
      assert.equal(expiry, 3600);
      return signedUrl;
    },
  };
  await withState(dir, true, async state => {
    await assert.rejects(prepareReferences(state, [first], owner, imageChannel, 3), /768/);
    assert.ok(!state.productImages[first.id]);
    bytes = product;
    await prepareReferences(state, [first], owner, imageChannel, 3);
    await reviewReference(state, first.id, "rejected", "有字", "A");
    assert.match(plan(state, [first], owner, channel).blockers.join(), /review-ref/);
    await assert.rejects(prepareReferences(state, [first], owner, imageChannel, 3, undefined, {
      ...storage, async put() { throw new Error(signedUrl); },
    }), /上传或签名失败/);
  });
  await withState(dir, true, async state => {
    await prepareReferences(state, [first], owner, imageChannel, 3, undefined, storage);
    const image = state.productImages[first.id];
    assert.equal(image.review, undefined);
    assert.equal(image.hasPublicUrl, true);
    assert.equal(image.publicUrlHost, "media.example.org");
    assert.deepEqual(await readFile(join(dir, first.id, "product-" + image.mediaId + ".png")), product);
    assert.equal(await readFile(join(dir, first.id, "product-url.secret"), "utf8"), signedUrl);
    assert.doesNotMatch(await readFile(join(dir, "state.json"), "utf8"), /Signature|secret=/);
    assert.equal(submit.mock.callCount(), 3);
  });
});

test("真实视频协议遇到模糊拒绝时锁定预算，换模型也不能绕过对账", async t => {
  const env = process.env;
  process.env = { ...env, MODEL_ARCHIVE_MODE: "off" };
  t.after(() => { process.env = env; });
  const cases: [number, string][] = [
    [400, '{"id":"pending"}'], [400, '{"task_id":"pending"}'], [400, '{"taskId":"pending"}'],
    [400, '{"data":{"id":"pending"}}'], [400, '{"error":{"task_id":"pending"}}'],
    [400, JSON.stringify({ id: "pending", message: channel.apiKey })], [400, "<html>"], [429, "<html>"],
    [400, '{"id":"pending"'], [400, "[]"], [429, "null"],
    ...[408, 409, 425, 499, 502].map((status): [number, string] => [status, '{"error":"failed"}']),
  ];
  for (const [status, text] of cases) {
    const dir = await tempDir(t);
    let attempts = 0;
    const provider = new VibeApiVideoProvider(async (_url, init) => {
      assert.equal(init?.method, "POST");
      attempts++;
      return new Response(text, { status });
    }, undefined, async () => [{ address: "1.1.1.1", family: 4 }]);
    const run = () => withState(dir, true, state => generate(state, [first], owner, channel, 1, provider, mockMedia));
    await assert.rejects(run(), /对账/);
    await withState(dir, false, async state => {
      assert.equal(state.tasks.length, 1);
      assert.equal(state.tasks[0].failed, undefined);
      assert.equal(state.tasks[0].providerTaskId, undefined);
      const preview = plan(state, [first], owner, { ...channel, model: "magi-2" }, 1);
      assert.equal(preview.history, 1);
      assert.ok(preview.blockers.some(b => b.includes(`${first.id} (${channel.model}) 提交结果未知`)));
      assert.match(preview.blockers.join(), /预算/);
    });
    await assert.rejects(run(), /对账/);
    assert.equal(attempts, 1);
  }
});

test("状态读取拒绝非法 productImages 和空模型，兼容未记录商品图的旧状态", async t => {
  const dir = await tempDir(t, false);
  const file = join(dir, "state.json");
  const base = { version: 1, tasks: [] };
  await writeFile(file, JSON.stringify(base));
  await withState(dir, false, async state => assert.deepEqual(state.productImages, {}));
  for (const productImages of [null, [], 3, "bad", false]) {
    await writeFile(file, JSON.stringify({ ...base, productImages }));
    await assert.rejects(withState(dir, false, async () => {}), /state.json 无效/);
  }
  for (const model of [undefined, null, "", "  ", 42]) {
    const tasks = [{ model, id: first.id, key: "key", submitted: "now" }];
    await writeFile(file, JSON.stringify({ ...base, tasks }));
    await assert.rejects(withState(dir, false, async () => {}), /state.json 无效/);
  }
});

test("ffmpeg 3 秒短片仍能按时间顺序抽五帧并准确报告时长不合格", async t => {
  if (spawnSync(ffmpeg, ["-version"]).error || spawnSync(ffprobe, ["-version"]).error) return t.skip("需要 ffmpeg 和 ffprobe");
  const dir = await tempDir(t, false);
  const file = join(dir, "video.mp4");
  execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=s=720x1280:r=12:d=3",
    "-c:v", "libx264", "-preset", "ultrafast", file]);
  const qc = await inspectAndCover(dir, sha256(await readFile(file)), 500);
  assert.ok(!qc.passed);
  assert.match(qc.reason, /时长 3s 不在 4.000–6.000s/);
  assert.equal(qc.frames?.length, 5);
  assert.ok(qc.frames?.every((time, i, times) => time > (times[i - 1] ?? 0) && time <= 2.95));
  assert.equal((await sharp(join(dir, "contact-sheet.webp")).metadata()).width, 3600);
});

test("旧版仅凭 HTTP 状态码判为未受理的记录重新占用预算，不能自动重发", async t => {
  const dir = await tempDir(t);
  const file = join(dir, "state.json");
  const saved = JSON.parse(await readFile(file, "utf8"));
  saved.tasks.push({ id: first.id, model: channel.model, key: taskKey(first, channel.model, sha256(product)),
    submitted: "now", ownerUserId: owner, channelId: channel.source.channelId, endpointHash: sha256(channel.baseUrl),
    failed: true, failureReason: "HTTP 429 未受理" });
  await writeFile(file, JSON.stringify(saved));
  const { provider, calls } = fakeProvider();
  await withState(dir, true, async state => {
    assert.equal(plan(state, [first], owner, channel, 1).history, 1);
    await assert.rejects(generate(state, [first], owner, channel, 1, provider, mockMedia), /对账/);
    assert.equal(calls.length, 0);
  });
});
