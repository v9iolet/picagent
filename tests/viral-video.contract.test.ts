import { createServer, get } from "node:http";
import { PassThrough } from "node:stream";
import { once } from "node:events";
import { writeResponse } from "@picagent/api/http/write-response";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buffer } from "node:stream/consumers";
import test from "node:test";
import { createSuiteStudioApp } from "@picagent/api/app";
import { storageRangeResponse } from "@picagent/api/http/storage-range";
import { MemoryPipelineRepository } from "@picagent/core/repositories/memory-pipeline-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryTaskRepository } from "@picagent/core/repositories/memory-task-repository";
import { MemoryViralVideoRepository } from "@picagent/core/repositories/memory-viral-video-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { exerciseViralBatch } from "./viral-video-repository.js";
import { parseViralPlatformRatio, validateViralVideoForm, VIRAL_DURATION_PRESETS, VIRAL_MARKET_DEFAULT_LANGUAGE, type ViralVideoForm } from "@picagent/shared/viral-video";

test("市场默认语言、平台比例与批次提交边界", () => {
  assert.deepEqual(VIRAL_MARKET_DEFAULT_LANGUAGE, { china: "zh-Hans", north_america: "en", europe: "en",
    southeast_asia: "en", global_other: "en", japan: "ja", korea: "ko", mexico: "es", brazil: "pt-BR", indonesia: "id" });
  assert.deepEqual(parseViralPlatformRatio("tiktok_reels-9:16"), { platform: "tiktok_reels", aspectRatio: "9:16" });
  assert.equal(parseViralPlatformRatio("tiktok_reels-1:1"), null);
  const form: ViralVideoForm = { productImageCount: 1, productCardId: null, sellingPoints: "轻便",
    market: "china", language: "pure_music", platformRatio: "douyin-9:16", durationSeconds: 5, resolution: "768P",
    creationMode: "viral_type", viralTypes: { ceo_drama: 1 } };
  const valid = (patch: Partial<ViralVideoForm>, durations: number[] = [5]) => validateViralVideoForm({ ...form, ...patch },
    { durations, resolutions: ["768P"], aspectRatios: ["9:16"] }).length === 0;
  assert.deepEqual(VIRAL_DURATION_PRESETS, [5, 8, 10, 15]);
  for (const durationSeconds of [1, 20, 30]) assert.ok(valid({ durationSeconds }, [durationSeconds]));
  for (const durationSeconds of [0, 1.5, 31]) assert.equal(valid({ durationSeconds }, [durationSeconds]), false);
  assert.equal(valid({ durationSeconds: 20 }), false);
  for (let count = 0; count <= 6; count++) assert.equal(valid({ viralTypes: { demo: count } }), count >= 1 && count <= 5);
  for (const patch of [{ viralTypes: { demo: 3, ugc: 3 } }, { viralTypes: { short_drama: 1 } },
    { viralTypes: { constructor: 1 } }, { viralTypes: { ugc: 1.5 } }, { sellingPoints: "  " },
    { productImageCount: 0 }, { productImageCount: 6 }, { sellingPoints: "字".repeat(1001) },
    { durationSeconds: 8 }, { resolution: "1080p" }, { platformRatio: "taobao-1:1" }]) assert.equal(valid(patch), false);
  assert.equal(valid({ sellingPoints: "", productCardId: "card" }), true);
  const custom = { creationMode: "custom_script" as const, customScript: "字".repeat(2000), customScriptCount: 5 };
  assert.equal(valid(custom), true);
  for (const patch of [{ customScript: " " }, { customScript: "字".repeat(2001) }, { customScriptCount: 0 }, { customScriptCount: 6 }]) {
    assert.equal(valid({ ...custom, ...patch }), false);
  }
});

test("视频生成记录按批次隔离、选择首图并按任务统计完成条数", async () => {
  const repository = new MemorySuiteRepository();
  const viralVideoRepository = new MemoryViralVideoRepository();
  const pipelineRepository = new MemoryPipelineRepository();
  const taskRepository = new MemoryTaskRepository();
  const storage = new MemoryStorage();
  const app = createSuiteStudioApp({ repository, storage, taskRepository, pipelineRepository, viralVideoRepository });
  const canvas = await repository.createSuite("画布", "shared-key", "canvas");
  const batch = await repository.createSuite("商品视频", "shared-key", "viral_video");
  await repository.createSuite("空视频草稿", undefined, "viral_video");
  const rendering = await repository.createSuite("正在编剧", undefined, "viral_video");
  const now = new Date().toISOString();
  await pipelineRepository.createRun({ id: randomUUID(), suiteId: rendering.id, idempotencyKey: "r", status: "running",
    currentPhase: "viral_scripting", config: {}, errorCode: null, errorMessage: null, createdAt: now, updatedAt: now, completedAt: null });
  await exerciseViralBatch(viralVideoRepository, batch.id, true);
  const feed = await app.request("GET", "/api/suites/feed?origin=viral_video");
  assert.equal(feed.status, 200);
  assert.equal(feed.body.data.total, 2);
  const item = feed.body.data.items.find((i: { suite: { id: string } }) => i.suite.id === batch.id);
  assert.equal(item.thumbnails.length, 1);
  await storage.put({ key: "thumb.png", contentType: "image/png", bytes: Buffer.from("thumbnail") });
  const cover = await app.request("GET", item.thumbnails[0]);
  assert.equal(cover.status, 200);
  assert.equal(cover.raw?.toString(), "thumbnail");
  assert.deepEqual([item.taskCount, item.completedCount], [2, 1]);
  assert.equal((await app.request("GET", "/api/suites/feed")).body.data.total, 0);
  assert.deepEqual((await app.request("GET", "/api/suites?view=canvas")).body.data.map((s: { id: string }) => s.id), [canvas.id]);
  const blocked = await app.request("GET", `/api/suites/${batch.id}/workbench`);
  assert.equal(blocked.status, 400);
  assert.equal(blocked.body.error.code, "INVALID_SUITE_ORIGIN");
  await exerciseViralBatch(viralVideoRepository, randomUUID(), false);
});

test("爆款视频批次拒绝套图生成、恢复、原图上传与删除", async () => {
  const repository = new MemorySuiteRepository();
  const pipelineRepository = new MemoryPipelineRepository();
  const storage = new MemoryStorage();
  const app = createSuiteStudioApp({ repository, pipelineRepository, storage });
  const suite = await repository.createSuite("视频", undefined, "viral_video");
  const options = { headers: { "idempotency-key": "suite-run" }, body: { suiteId: suite.id } };
  const prefix = `/api/suites/${suite.id}`;
  const imageId = randomUUID();
  await repository.createInputImage({ id: imageId, suiteId: suite.id, ordinal: 1, originalObjectKey: "original",
    thumbnailObjectKey: "thumbnail", sha256: "a".repeat(64), width: 1, height: 1, mimeType: "image/png",
    originalFilename: "product.png", currentBaseVersionId: null, createdAt: new Date().toISOString() });
  for (const response of [
    await app.request("POST", "/api/suites/one-click-generate", options),
    await app.request("POST", prefix + "/pipeline", options),
    await app.request("POST", prefix + "/one-click-generate/resume", options),
    await app.upload(suite.id, { filename: "upload.png", mimeType: "image/png", bytes: Buffer.alloc(0) }),
    await app.request("DELETE", prefix + "/input-images/" + imageId),
  ]) {
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, "INVALID_SUITE_ORIGIN");
  }
  assert.deepEqual(await pipelineRepository.listRuns(suite.id), []);
  assert.deepEqual((await repository.getInputImages(suite.id)).map(image => image.id), [imageId]);
  assert.deepEqual(storage.keys(), []);
});

test("视频流支持完整读取、闭区间、开放区间、后缀及 416", async () => {
  const storage = new MemoryStorage();
  const bytes = Buffer.alloc(2048).map((_, i) => i % 251);
  await storage.put({ key: "video", bytes, contentType: "video/mp4" });
  for (const [range, start, end] of [[undefined, 0, 2047], ["bytes=0-1023", 0, 1023],
    ["bytes=1000-", 1000, 2047], ["bytes=-100", 1948, 2047], ["bytes=2047-3000", 2047, 2047]] as const) {
    const result = await storageRangeResponse(storage, "video", range);
    assert.equal(result.status, range ? 206 : 200);
    assert.equal(result.headers?.["accept-ranges"], "bytes");
    assert.equal(result.headers?.["content-length"], String(end - start + 1));
    assert.equal(result.headers?.["content-range"], range ? `bytes ${start}-${end}/2048` : undefined);
    assert.deepEqual(await buffer(result.stream!), bytes.subarray(start, end + 1));
  }
  for (const range of ["bytes=2048-", "bytes=5-3", "bytes=-0", "bytes=0-1,4-6", "bytes=-"]) {
    const result = await storageRangeResponse(storage, "video", range);
    assert.equal(result.status, 416);
    assert.equal(result.headers?.["content-range"], "bytes */2048");
  }
  assert.equal((await storageRangeResponse(storage, "missing")).status, 404);
});

test("空视频可完整读取，任何字节范围都返回 416", async () => {
  const storage = new MemoryStorage();
  await storage.put({ key: "empty", contentType: "video/mp4", bytes: Buffer.alloc(0) });
  const full = await storageRangeResponse(storage, "empty");
  assert.equal(full.status, 200);
  assert.equal(full.headers?.["content-length"], "0");
  assert.deepEqual(full.raw, Buffer.alloc(0));
  const range = await storageRangeResponse(storage, "empty", "bytes=0-");
  assert.equal(range.status, 416);
  assert.equal(range.headers?.["content-range"], "bytes */0");
});

for (const disconnect of ["client", "storage"] as const) {
  test(`视频流由 ${disconnect} 中断时关闭响应，仅记录存储错误`, { timeout: 5000 }, async t => {
    const log = t.mock.method(console, "error", () => {});
    const source = new PassThrough();
    const finished = Promise.withResolvers<void>();
    const server = createServer((_req, res) => {
      writeResponse(res, { status: 206, body: { data: null, requestId: "video" },
        headers: { "content-range": "bytes 0-1023/2048", "content-length": "1024" }, stream: source })
        .then(finished.resolve, finished.reject);
      source.write(Buffer.alloc(128));
    });
    server.listen(0, "127.0.0.1");
    t.after(() => { server.closeAllConnections(); server.close(); });
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const req = get(`http://127.0.0.1:${address.port}/video`, { headers: { range: "bytes=0-1023" } });
    const [res] = await once(req, "response");
    await once(res, "data");
    if (disconnect === "client") req.destroy();
    else source.destroy(new Error("storage read failed"));
    await finished.promise;
    assert.equal(source.destroyed, true);
    assert.equal(log.mock.callCount(), disconnect === "client" ? 0 : 1);
    if (disconnect === "storage") assert.ok(log.mock.calls[0].arguments.includes("storage read failed"));
  });
}

test("MinIO 仅请求选中的字节并原样返回可读流", async () => {
  const { Readable } = await import("node:stream");
  const { Client } = await import("minio");
  const { MinioStorage } = await import("@picagent/core/storage/minio-storage");
  const stream = Readable.from([Buffer.alloc(1024)]);
  class FakeMinio extends Client {
    override async statObject(_bucket: string, key: string) {
      if (key === "missing") throw Object.assign(new Error("missing"), { code: "NoSuchKey" });
      if (key === "offline") throw new Error("offline");
      return { size: 100_000_000, etag: "", lastModified: new Date(), metaData: { "content-type": "video/mp4" } };
    }
    override async getPartialObject(bucket: string, key: string, offset: number, length: number) {
      assert.deepEqual([bucket, key, offset, length], ["test-bucket", "video", 1024, 1024]);
      return stream;
    }
  }
  const client = new FakeMinio({ endPoint: "localhost", useSSL: false });
  const storage = new MinioStorage(client, "test-bucket");
  assert.equal(await storage.stat("missing"), null);
  await assert.rejects(storage.stat("offline"), { message: "OBJECT_READ_FAILED" });
  const response = await storageRangeResponse(storage, "video", "bytes=1024-2047");
  assert.equal(response.status, 206);
  assert.equal(response.stream, stream);
});
