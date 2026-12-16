import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Pool } from "pg";
import sharp from "sharp";
import { workspaceOwnerId } from "@picagent/core/auth/request-actor";
import { buildVideoSubmitBody } from "@picagent/core/providers/video-protocol";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import type { VideoChannel, VideoProvider, VideoSubmitRequest } from "@picagent/core/types";
import { hookLibraryManifest as seeds } from "@picagent/core/viral-video/hook-library-manifest";
import { VIRAL_HOOK_CATEGORIES } from "@picagent/shared/viral-video";
import { defaultVideoOptions } from "@picagent/shared/model-settings";
import { hookMetadataPatchSchema } from "@picagent/shared/viral-video-hooks";
import { runSeedCommand } from "../scripts/generate-viral-hook-seeds.js";
import { budget, generate, plan } from "../scripts/viral-hook-seeds/generate.js";
import { inspectProbe, inspectVideo, prepareVideo, sha256 } from "../scripts/viral-hook-seeds/media.js";
import { oldHookIds, publish } from "../scripts/viral-hook-seeds/publish.js";
import { reviewTask, selectSeeds, taskKey, withState } from "../scripts/viral-hook-seeds/state.js";

const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
const [first, second] = seeds;
const owner = "test-owner";
const source = { baseUrl: "https://video.example.com/v1", channelId: "test-channel", channelName: "Vibe" };
const channel: VideoChannel = { protocol: "openai-videos", source, model: "doubao-seedance-2-0-fast", apiKey: "test-key", baseUrl: source.baseUrl };
const h3 = { ...channel, model: "MiniMax-H3" };
const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
const ffprobe = process.env.FFPROBE_PATH || "ffprobe";

test("首轮清单六类各两条，标题、说明、手法与口播符合钩子契约", () => {
  assert.equal(seeds.length, 12);
  for (const category of Object.keys(VIRAL_HOOK_CATEGORIES)) assert.equal(seeds.filter(s => s.categoryCode === category).length, 2);
  assert.equal(new Set(seeds.map(s => s.id)).size, 12);
  for (const seed of seeds) {
    assert.match(seed.id, uuid);
    assert.ok(!oldHookIds.includes(seed.id));
    assert.ok(seed.name.trim() && seed.name.length <= 40 && seed.intro.length <= 200);
    assert.match(seed.intro, /前三秒/);
    assert.ok(seed.prompt.length > 50);
    assert.doesNotMatch(seed.prompt, /秒|\d+[:：]\d+/);
    assert.ok(Number.isSafeInteger(seed.version) && seed.version >= 1);
    assert.equal(seed.candidates, 1);
    hookMetadataPatchSchema.parse(seed);
    assert.ok(seed.revealAtMs && seed.revealAtMs <= 3000);
    assert.equal(seed.generateAudio, seed.categoryCode === "talking_hook");
    assert.deepEqual(seed.languages, seed.generateAudio ? ["zh-Hans"] : []);
    assert.equal(seed.speechMode, seed.generateAudio ? "on_camera" : "none");
    assert.equal(seed.aspectRatio, "9:16");
  }
  assert.deepEqual(selectSeeds(first.id + "," + first.id), [first]);
  assert.throws(() => selectSeeds(first.id + ",typo"));
  for (const patch of [{ version: first.version + 1 }, { prompt: "new" }, { referenceUrl: "https://example.com/image.png" }]) {
    assert.notEqual(taskKey(first, "a"), taskKey({ ...first, ...patch }, "a"));
  }
  assert.notEqual(taskKey(first, "a"), taskKey(first, "b"));
});

async function tempDir(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "hook-seed-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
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
  prepareVideo,
  async inspectAndCover(dir: string) {
    const cover = Buffer.from("mock-cover");
    await writeFile(join(dir, "cover.webp"), cover);
    return { passed: true as const, width: 720, height: 1280, durationSeconds: 5.125, trackSeconds: 5,
      size: 10, frames: [0.2, 1.5, 2.9, 4.8], frameSeconds: 2, coverSha256: sha256(cover),
      ffprobe: { durationSeconds: 5.125, trackSeconds: 5 } };
  },
};

test("CLI 默认预览，--execute 按指定账号组装付费请求，review 记录审核人和理由", async t => {
  const dir = await tempDir(t);
  const { provider, calls } = fakeProvider();
  const original = process.env;
  process.env = { ...original, PG_HOST: "localhost", PG_USER: "demo", PG_PASSWORD: "test", PG_DATABASE: "test",
    MINIO_ENDPOINT: "http://localhost:9000", MINIO_BUCKET: "test", MINIO_ACCESS_KEY: "test", MINIO_SECRET_KEY: "test" };
  t.after(() => { process.env = original; });
  const email = "test@example.com";
  t.mock.method(Pool.prototype, "query", async (sql: string, params: string[]) => {
    if (sql.includes("auth_users")) {
      assert.deepEqual(params, [email]);
      return { rows: [{ id: owner, username: "tester", role: "admin" }] };
    }
    assert.match(sql, /user_model_settings/);
    assert.equal(workspaceOwnerId(), owner);
    assert.deepEqual(params, [owner]);
    return { rows: [{ state: {
      preferences: { video: { channelId: source.channelId, modelId: channel.model } },
      channels: [{ ...channel, id: source.channelId, name: source.channelName, models: [{ id: channel.model, capabilities: ["video"] }] }],
    } }] };
  });
  const messages: string[] = [];
  t.mock.method(console, "log", (message: string) => messages.push(message));
  const args = ["--owner", email, "--only", [first.id, seeds[10].id].join(",")];
  const run = (...flags: string[]) => runSeedCommand([...args, ...flags], dir, provider, mockMedia);
  await run();
  assert.equal(JSON.parse(messages[0]).expectedTasks, 2);
  assert.equal(calls.length, 0);
  assert.deepEqual(await readdir(dir), []);
  await assert.rejects(run("--execute", "--dry-run"), /不能同时/);
  await assert.rejects(run("--execute", "--max-tasks", "30"), /1–24/);
  await run("--execute");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(r => buildVideoSubmitBody(r)), [first, seeds[10]].map(s => ({
    model: channel.model, prompt: s.prompt, aspect_ratio: "9:16", duration: 5, resolution: "720p",
    generate_audio: s.generateAudio, watermark: false,
  })));
  await runSeedCommand(["review", "--id", first.id, "--status", "approved", "--reviewer", "A", "--reason", "露出清晰"], dir);
  const raw = await readFile(join(dir, "state.json"), "utf8");
  assert.doesNotMatch(raw + messages.join(""), /test-key|secret=temporary/);
  assert.equal(JSON.parse(raw).tasks[0].review.reason, "露出清晰");
  assert.match(await readFile(join(dir, "qc-report.md"), "utf8"), /cover.webp/);
});

test("预算累计跨版本、失败与历史任务，拒绝越界和并发写入", async t => {
  const dir = await tempDir(t);
  const { provider, calls } = fakeProvider();
  assert.equal(budget(), 24);
  for (const n of [25, -1, 0, NaN, 1.5, Infinity]) assert.throws(() => budget(n));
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
      ...mockMedia, async inspectAndCover() { return { passed: false as const, frames: undefined, reason: "时长过短" }; },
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
    return inspectProbe(JSON.stringify({ format: { duration: "5" },
      streams: [{ codec_name: "h264", duration: "5", width: 1344, height: 768, ...rotation }] }), meta);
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
  const media = {
    ...mockMedia,
    async prepareVideo(path: string, original: { mediaId: string; sha256: string }, stripAudio: boolean) {
      if (!stripAudio) return prepareVideo(path, original, false);
      await writeFile(join(path, "video.mp4"), "silent");
      return sha256("silent");
    },
  };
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
        assert.equal(state.latest(seed)?.downloaded?.audioStripped, seed.speechMode === "none");
        assert.equal(state.latest(seed)?.review, undefined);
      }
      assert.equal(plan(state, selected, owner, h3).expectedTasks, 0);
    });
  }
  assert.equal(calls.length, 12);
  for (const request of calls) {
    assert.equal(request.resolution, "768P");
    assert.deepEqual(buildVideoSubmitBody(request), { model: h3.model, prompt: request.prompt, aspect_ratio: "9:16", seconds: "5" });
  }
  const review = ["review", "--id", first.id, "--status", "approved", "--reviewer", "A", "--reason", "画面干净"];
  await assert.rejects(runSeedCommand(review, dir), /confirm-no-watermark/);
  await runSeedCommand([...review, "--confirm-no-watermark"], dir);
  const storage = new MemoryStorage();
  await withState(dir, true, async state => {
    assert.equal(state.latest(first)?.review?.noWatermark, true);
    await reviewTask(state, second, "rejected", "有水印", "B");
    const [row] = await publish(state, storage, join(dir, "seeds.ts"), join(dir, "seed.sql"));
    assert.equal((await storage.get(row.videoObjectKey!))?.bytes.toString(), "silent");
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
    await assert.rejects(generate(state, [first], owner, h3, 24, provider, mockMedia), /去音轨失败/);
    assert.equal(state.tasks[0].original?.sha256, sha256("mock-video"));
    assert.equal(state.tasks[0].downloaded, undefined);
  });
  await withState(dir, true, async state => {
    await generate(state, [first], owner, h3, 1, provider, { ...mockMedia, async prepareVideo() { return sha256("silent"); } });
    assert.equal(calls.length, 1);
    assert.equal(queries.length, 1);
    assert.ok(state.tasks[0].downloaded?.audioStripped);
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
  execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=s=720x1280:r=24:d=5", "-c:v", "libx264", "-preset", "ultrafast", file]);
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
  assert.ok(pending.downloaded);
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

test("模拟 H3 下载带声 MP4，保留原片和口播，无损去音轨并抽取四帧拼图及封面", async t => {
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
      const path = join(dir, task.id);
      const raw = join(path, `original-${task.original!.mediaId}.mp4`);
      const result = join(path, "video.mp4");
      assert.deepEqual(await readFile(raw), original);
      assert.equal(videoHash(result), videoHash(raw));
      if (task.id !== first.id) assert.deepEqual(await readFile(result), original);
      const qc = task.qc;
      assert.ok(qc?.passed, JSON.stringify(qc));
      assert.equal(qc.trackSeconds, 5);
      assert.deepEqual([qc.width, qc.height], [768, 1344]);
      assert.equal(qc.ffprobe.trackSeconds, 5);
      assert.equal(audio(raw), "aac");
      assert.equal(audio(result), task.id === first.id ? "" : "aac");
      assert.deepEqual(qc.frames, [0.2, 1.5, 2.9, 4.8]);
      for (const name of ["cover", "frame-1", "frame-2", "frame-3", "frame-4", "contact-sheet"]) {
        const meta = await sharp(join(path, name + ".webp")).metadata();
        assert.equal(meta.format, "webp");
        if (name === "contact-sheet") assert.deepEqual([meta.width, meta.height], [2880, 1280]);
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
    await writeFile(join(dir, first.id, "cover.webp"), "changed");
    await assert.rejects(publish(state, storage, ts, sql), /本地视频或封面 SHA-256/);
  });
});
