import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import test, { type TestContext } from "node:test";
import { createFastifyApp } from "@picagent/api/app";
import { createImageEditorApi } from "@picagent/api/image-editor-api";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryTaskRepository } from "@picagent/core/repositories/memory-task-repository";
import { MemoryPipelineRepository } from "@picagent/core/repositories/memory-pipeline-repository";
import { MemoryPlanRepository } from "@picagent/core/repositories/memory-plan-repository";
import { MemoryReverseRepository } from "@picagent/core/repositories/memory-reverse-repository";
import { ImageEditorService, MemoryImageEditorRepository } from "@picagent/core/image-editor";
import { MemoryViralVideoRepository } from "@picagent/core/repositories/memory-viral-video-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { seedDemoShowcase } from "@picagent/core/seed-demo";
import { builtinHooks } from "@picagent/core/viral-video/hook-seeds";
import { readZipEntries } from "@picagent/core/zip";
import { createRoleSessions } from "./role-sessions-fixture.js";
import { exerciseViralBatch } from "./viral-video-repository.js";

const MiB = 1024 ** 2;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");

function host(t: TestContext, overrides: Partial<StudioDependencies> = {}) {
  const app = createFastifyApp({
    repository: new MemorySuiteRepository(), storage: new MemoryStorage(), taskRepository: new MemoryTaskRepository(), ...overrides,
  });
  t.after(async () => { await app.close(); await app.dispose(); });
  return app;
}

function error(result: { statusCode: number; json(): any }, status: number, code: string) {
  assert.equal(result.statusCode, status);
  assert.equal(result.json().error.code, code);
  assert.ok(result.json().requestId);
}

test("OpenAPI 保留所有创作和媒体路径、方法及历史别名", async t => {
  const { paths } = (await host(t).inject("/api/openapi.json")).json();
  const contract = `
post /api/suites/one-click-generate
post /api/suites/{suiteId}/pipeline
post /api/suites/{suiteId}/one-click-generate/resume
get /api/suites/{suiteId}/studio-state
get /api/suites/feed
post,get /api/suites
get /api/suites/{suiteId}/video-cover
get,post /api/suites/{suiteId}/library/references
get,delete /api/suites/{suiteId}/library/references/{referenceId}
post /api/viral-video/{suiteId}/versions/{versionId}/sync
delete /api/suites/{suiteId}/input-images/{inputImageId}
post /api/suites/{suiteId}/input-images/{inputImageId}/base-generation
get /api/suites/{suiteId}/input-images/{inputImageId}/base-versions
post /api/suites/{suiteId}/input-images/{inputImageId}/base-versions/{versionId}/select
get,patch,delete /api/suites/{suiteId}
get /api/suites/{suiteId}/input-images/{imageId}/original
get /api/suites/{suiteId}/input-images/{imageId}/preview/original
get /api/suites/{suiteId}/input-images/{imageId}/preview/thumbnail
get /api/suites/{suiteId}/input-images/{imageId}/base-versions/{versionId}/preview
get /api/plan-attempts/{attemptId}
get,post /api/suites/{suiteId}/structure-plan
post /api/suites/{suiteId}/structure-plan/confirm
get /api/category-prompt-requests/{requestId}
get,post /api/suites/{suiteId}/category-prompts
post /api/suites/{suiteId}/category-prompts/{category}/retry
get,post /api/suites/{suiteId}/plan/category-prompts
post /api/suites/{suiteId}/plan/category-prompts/{category}/retry
get,post,patch /api/suites/{suiteId}/plan
post /api/suites/{suiteId}/start-creation-check
get /api/suites/{suiteId}/workbench
post /api/suites/{suiteId}/tasks/custom
post /api/suites/{suiteId}/tasks/batch-params
post /api/suites/{suiteId}/tasks
patch /api/suite-tasks/{taskId}
post /api/suite-tasks/{taskId}/white-resource
get,patch /api/suites/{suiteId}/workbench/layout
post /api/suites/{suiteId}/generation
post /api/suite-tasks/{taskId}/generation
post /api/generation-attempts/{attemptId}/retry
get /api/generation-batches/{batchId}
get /api/suite-tasks/{taskId}/versions
post /api/suite-tasks/{taskId}/versions/{versionId}/select
get /api/suite-tasks/{taskId}/versions/{versionId}/preview
get /api/suite-tasks/{taskId}/versions/{versionId}/preview/delivery
patch /api/suites/{suiteId}/style-override
get /api/suites/{suiteId}/delivery/export
post,get /api/reverse-plans
patch,get /api/reverse-plans/{planId}
post /api/reverse-plans/{planId}/references
patch,delete /api/reverse-plans/{planId}/references/{referenceId}
post /api/reverse-plans/{planId}/references/{referenceId}/run
post /api/reverse-plans/{planId}/references/{referenceId}/retry
post /api/reverse-plans/{planId}/attempts
patch /api/reverse-plans/{planId}/references/{referenceId}/prompt
get /api/reverse-plans/{planId}/attempts/{attemptId}
post /api/reverse-plans/{planId}/references/{referenceId}/asset
post /api/reverse-plans/{planId}/canvas-imports
get /api/reverse-plans/{planId}/references/{referenceId}/preview
get /api/reverse-plans/{planId}/references/{referenceId}/preview/original
get /api/reverse-plans/{planId}/references/{referenceId}/preview/thumbnail
get,post /api/listing-copies
get,delete,put /api/listing-copies/{jobId}
post /api/listing-copies/{jobId}/generate
post /api/listing-copies/{jobId}/regenerate
delete /api/listing-copies/{jobId}/input-images/{imageId}
get /api/listing-copies/{jobId}/input-images/{imageId}/preview/{kind}
post /api/replicas
get /api/replicas/{suiteId}/studio-state
post /api/replicas/{suiteId}/resume
post /api/replicas/{suiteId}/tasks/{taskId}/reverse-asset
get /api/replicas/{suiteId}/references/{referenceId}/preview
get /api/replicas/{suiteId}/references/{referenceId}/preview/{kind}
post /api/aplus/ai-write
post /api/aplus
get /api/aplus/{suiteId}/studio-state
patch /api/aplus/{suiteId}/plan
post /api/aplus/{suiteId}/replan
post /api/aplus/{suiteId}/confirm
post /api/aplus/{suiteId}/resume
patch /api/aplus/{suiteId}/order
get /api/aplus/{suiteId}/long-image
get /api/aplus/{suiteId}/export
get /api/image-editor/capabilities
get /api/image-editor/tasks
get /api/image-editor/tasks/{taskId}
get /api/image-editor/source-cards/{sourceCardId}/tasks
get /api/image-editor/sessions/{sessionId}
get /api/image-editor/sessions/{sessionId}/versions/{versionId}/restore-inputs/{key}/thumbnail
get,post /api/image-editor/sessions/{sessionId}/ocr
post /api/image-editor/sessions/{sessionId}/operations
delete /api/image-editor/sessions/{sessionId}/operations/{operationId}
post /api/image-editor/sessions/{sessionId}/submit
post /api/image-editor/attempts/{attemptId}/retry
post /api/image-editor/tasks/{taskId}/regenerate
post /api/image-editor/translate-text
get /api/image-editor/tasks/{taskId}/versions/{versionId}/preview
get /api/image-editor/tasks/{taskId}/versions/{versionId}/preview/delivery
post /api/image-editor/tasks/{taskId}/versions/{versionId}/select
get /api/viral-video/creators
get /api/viral-video/creators/{creatorId}/thumbnail
get /api/viral-video/creators/{creatorId}/image
post /api/viral-video/creators/upload
post /api/viral-video/creators/system
post /api/viral-video/creators/generate
delete /api/viral-video/creators/{creatorId}
post /api/viral-video/ai-write
post /api/viral-video
get /api/viral-video/{suiteId}
get /api/viral-video/{suiteId}/creator-thumbnail
get /api/viral-video/{suiteId}/product-images/{imageId}/{kind}
get /api/viral-video/{suiteId}/tasks/{taskId}/versions/{versionId}/video
post /api/viral-video/{suiteId}/retry-script
post /api/viral-video/{suiteId}/retry-failed
post /api/viral-video/{suiteId}/tasks/{taskId}/sync
post /api/viral-video/{suiteId}/tasks/{taskId}/retry
post /api/viral-video/{suiteId}/tasks/{taskId}/regenerate
patch /api/viral-video/{suiteId}/tasks/{taskId}/current-version
get /api/viral-video/{suiteId}/export.zip
get,post /api/viral-video/hooks
get /api/viral-video/hooks/{hookId}/{kind}
patch,delete /api/viral-video/hooks/{hookId}
post /api/suites/{suiteId}/input-images
post /api/listing-copies/{jobId}/input-images
post /api/image-editor/sessions/{sessionId}/versions/{versionId}/restore-inputs
post /api/viral-video/hooks/upload
`;
  for (const line of contract.trim().split("\n")) {
    const [methods, path] = line.split(" ");
    for (const method of methods.split(",")) assert.ok(paths[path]?.[method], line);
  }
  assert.ok(paths["/api/replicas"].post.requestBody.content["application/json"].schema.properties.references);
  assert.ok(paths["/api/suites/{suiteId}/generation"].post.parameters.some(
    (p: { name: string; required: boolean }) => p.name === "idempotency-key" && p.required));
});

const headers = { "content-type": "multipart/form-data; boundary=picagent" };
function form(disposition: string, bytes: Buffer, name = "file") {
  return Buffer.concat([
    Buffer.from(`--picagent\r\nContent-Disposition: form-data; name="${name}"; ${disposition}\r\nContent-Type: image/png\r\n\r\n`),
    bytes, Buffer.from('\r\n--picagent\r\nContent-Disposition: form-data; name="ordinal"\r\n\r\n4\r\n--picagent--\r\n'),
  ]);
}

test("官方 multipart 解析 UTF-8 filename*、latin1 头字节与文件后的 ordinal", async t => {
  const repository = new MemorySuiteRepository();
  const app = host(t, { repository });
  for (const disposition of ["filename*=UTF-8'zh'" + encodeURIComponent("耳机.png"), 'filename="耳机.png"',
    "filename=\"fallback.png\"; filename*=UTF-8''" + encodeURIComponent("耳机.png"),
    "filename*=UTF-8''" + encodeURIComponent("耳机.png") + '; filename="fallback.png"']) {
    const suite = await repository.createSuite("耳机");
    const url = "/api/suites/" + suite.id + "/input-images";
    const upload = await app.inject({ method: "POST", url, headers, payload: form(disposition, png) });
    assert.equal(upload.statusCode, 201, upload.payload);
    const { originalFilename, originalPreviewUrl, ordinal } = upload.json().data;
    assert.equal(originalFilename, "耳机.png");
    assert.equal(ordinal, 4);
    assert.deepEqual((await app.inject(originalPreviewUrl)).rawPayload, png);
  }
  const listing = await app.inject({ method: "POST", url: "/api/listing-copies/draft/input-images", headers,
    payload: form('filename="鼠标.png"', png) });
  assert.equal(listing.statusCode, 201, listing.payload);
  assert.equal(listing.json().data.inputImages[0].originalFilename, "鼠标.png");
});

test("编辑器接收正好 12 MiB 的还原图，编码后的完整对象键可用于缩略图预览", async t => {
  const storage = new MemoryStorage();
  const editor = new ImageEditorService(new MemoryImageEditorRepository(), async () => null, storage,
    async () => ({ bytes: png, width: 1, height: 1, mimeType: "image/png" }));
  const app = host(t, { storage, imageEditorApi: createImageEditorApi(editor) });
  const url = `/api/image-editor/sessions/${randomUUID()}/versions/${randomUUID()}/restore-inputs`;
  const bytes = Buffer.alloc(12 * MiB);
  png.copy(bytes);
  const uploaded = await app.inject({ method: "POST", url, headers, payload: form('filename="依据图.png"', bytes) });
  assert.equal(uploaded.statusCode, 201, uploaded.payload);
  const { thumbnailUrl, objectKey } = uploaded.json().data;
  assert.ok(objectKey.length > 100);
  assert.equal((await storage.stat(objectKey))?.size, bytes.length);
  const preview = await app.inject(thumbnailUrl);
  assert.equal(preview.statusCode, 200);
  assert.equal(preview.headers["content-type"], "image/webp");
  assert.equal(preview.headers["cache-control"], "private, max-age=300");
  assert.equal(preview.rawPayload.toString("ascii", 8, 12), "WEBP");
});

const imageRoutes = [
  "/api/suites/" + randomUUID() + "/input-images", "/api/listing-copies/draft/input-images",
  "/api/image-editor/sessions/s/versions/v/restore-inputs",
];
const hookUpload = "/api/viral-video/hooks/upload";

test("缺文件、缺 boundary、截断表单都返回 INVALID_MULTIPART，纯 JSON 路由拒绝 multipart", async t => {
  const app = host(t);
  for (const url of [...imageRoutes, hookUpload]) {
    for (const [type, payload] of [
      ["multipart/form-data", Buffer.from("abc")],
      [headers["content-type"], Buffer.from('--picagent\r\nContent-Disposition: form-data; name="ordinal"\r\n\r\n1\r\n--picagent--\r\n')],
      [headers["content-type"], form('filename="photo.png"', png).subarray(0, 125)],
    ] as const) {
      error(await app.inject({ method: "POST", url, headers: { "content-type": type }, payload }), 400, "INVALID_MULTIPART");
    }
  }
  error(await app.inject({ method: "POST", url: "/api/suites", headers, payload: form('filename="a.png"', png) }),
    415, "UNSUPPORTED_MEDIA_TYPE");
});

test("按路由拦截超限声明和无 Content-Length 的超限 multipart 请求", async t => {
  const app = host(t);
  const encoded = 4 * Math.ceil(20 * MiB / 3);
  for (const [url, limit] of [
    ["/api/image-editor/sessions/s/operations", 4 * MiB],
    ...imageRoutes.map(url => [url, 16 * MiB] as const), [hookUpload, 61 * MiB],
    ["/api/viral-video/creators/upload", encoded + MiB], ["/api/viral-video/creators/system", encoded + MiB],
    ["/api/viral-video", 5 * encoded + MiB], ["/api/viral-video/ai-write", 5 * encoded + MiB],
    ["/api/replicas", 200 * MiB],
  ] as const) {
    const type = imageRoutes.includes(url) || url === hookUpload ? headers["content-type"] : "application/json";
    error(await app.inject({ method: "POST", url, headers: { "content-length": String(limit + 1), "content-type": type },
      payload: "{}" }), 413, "PAYLOAD_TOO_LARGE");
  }
  for (const [url, limit] of [[imageRoutes[0], 16], [hookUpload, 61]] as const) {
    const payload = Readable.from([...Array(limit).fill(Buffer.alloc(MiB)), Buffer.from("x")]);
    error(await app.inject({ method: "POST", url, headers: { ...headers, "transfer-encoding": "chunked" }, payload }),
      413, "PAYLOAD_TOO_LARGE");
  }
});

test("单图 12 MiB、钩子封面 10 MiB、视频 50 MiB 各自独立限制", async t => {
  const app = host(t);
  for (const [url, name, size] of [[imageRoutes[0], "file", 12], [hookUpload, "cover", 10], [hookUpload, "video", 50]] as const) {
    error(await app.inject({ method: "POST", url, headers, payload: form('filename="test.mp4"', Buffer.alloc(size * MiB + 1), name) }),
      413, "PAYLOAD_TOO_LARGE");
  }
});

test("工作区守卫先于字段校验，跨账号与非 UUID 标识符返回同一 404", async t => {
  const { service, reader, admin } = await createRoleSessions();
  const app = host(t, { authService: service });
  const suite = await app.inject({ url: "/api/suites", method: "POST", headers: reader, payload: { name: "商品" } });
  const path = "/api/suites/" + suite.json().data.id;
  const task = await app.inject({ url: path + "/tasks/custom", method: "POST", headers: reader,
    payload: { title: "主图", promptDraft: "白底" } });
  const card = "/api/suite-tasks/" + task.json().data.id;
  for (const url of [path, "/api/suites/not-a-uuid"]) error(await app.inject({ url, headers: admin }), 404, "INVALID_SUITE_ID");
  for (const url of [card, "/api/suite-tasks/not-a-uuid"]) {
    error(await app.inject({ method: "PATCH", url, headers: admin, payload: {} }), 404, "INVALID_SUITE_TASK");
  }
  for (const url of [card + "/generation", path + "/structure-plan", "/api/aplus", "/api/replicas"]) {
    error(await app.inject({ method: "POST", url, headers: reader, payload: {} }), 400, "MISSING_IDEMPOTENCY_KEY");
  }
  error(await app.inject({ method: "POST", url: "/api/viral-video/creators/system", headers: reader, payload: {} }), 403, "FORBIDDEN");
  error(await app.inject("/api/viral-video/creators?scope=mine"), 401, "UNAUTHORIZED");
  assert.equal((await app.inject("/api/viral-video/creators?scope=system")).statusCode, 200);
});

test("视频成片和钩子直接读取对象范围，200、206、416 字节和响应头一致", async t => {
  const storage = new MemoryStorage();
  const repository = new MemorySuiteRepository();
  const pipelineRepository = new MemoryPipelineRepository();
  const viralVideoRepository = new MemoryViralVideoRepository();
  const app = host(t, { storage, repository, pipelineRepository, viralVideoRepository });
  const { id: suiteId } = await repository.createSuite("视频", undefined, "viral_video");
  const now = new Date().toISOString();
  await pipelineRepository.createRun({ id: randomUUID(), suiteId, idempotencyKey: "video", status: "completed",
    currentPhase: "video_generating", config: {}, createdAt: now, updatedAt: now, completedAt: now, errorCode: null, errorMessage: null });
  const { task, version } = await exerciseViralBatch(viralVideoRepository, suiteId, false);
  const id = randomUUID();
  const videoObjectKey = "viral-hooks/" + id + "/video.mp4";
  await viralVideoRepository.createHook({ ...builtinHooks[0], id, videoObjectKey });
  const versionId = randomUUID();
  await viralVideoRepository.addVersion({ ...version, id: versionId, versionNo: 3, videoObjectKey: "movie" });
  const bytes = Buffer.from("0123456789");
  for (const key of ["movie", videoObjectKey]) await storage.put({ key, bytes, contentType: "video/mp4" });
  t.mock.method(storage, "get", () => assert.fail("不应读取整文件"));
  const ranges = t.mock.method(storage, "getRange");
  for (const [url, key] of [
    [`/api/viral-video/${suiteId}/tasks/${task.id}/versions/${versionId}/video`, "movie"],
    [`/api/viral-video/hooks/${id}/video`, videoObjectKey],
  ]) {
    for (const [range, status, expected, contentRange] of [
      [undefined, 200, "0123456789", undefined], ["bytes=2-5", 206, "2345", "bytes 2-5/10"], ["bytes=11-", 416, "", "bytes */10"],
    ] as const) {
      const result = await app.inject({ url, headers: range ? { range } : {}, payloadAsStream: true });
      assert.equal(result.statusCode, status);
      assert.equal(result.headers["accept-ranges"], "bytes");
      assert.equal(result.headers["content-range"], contentRange);
      assert.equal(result.headers["content-length"], String(expected.length));
      assert.equal((await buffer(result.stream())).toString(), expected);
    }
    assert.deepEqual(ranges.mock.calls.slice(-2).map(call => call.arguments), [[key, 0, 9], [key, 2, 5]]);
  }
  assert.equal(ranges.mock.callCount(), 4);
});

test("交付 ZIP 流包含完整中央目录、校验和、清单和对应成品", async t => {
  const deps = {
    repository: new MemorySuiteRepository(), storage: new MemoryStorage(), taskRepository: new MemoryTaskRepository(),
    planRepository: new MemoryPlanRepository(), reverseRepository: new MemoryReverseRepository(),
    imageEditorRepository: new MemoryImageEditorRepository(),
  };
  const { suiteId } = await seedDemoShowcase(deps);
  const app = host(t, deps);
  const result = await app.inject({ url: "/api/suites/" + suiteId + "/delivery/export", payloadAsStream: true });
  assert.equal(result.statusCode, 200);
  assert.equal(result.headers["content-type"], "application/zip");
  assert.equal(result.headers["cache-control"], "no-store");
  const zip = await buffer(result.stream());
  const entries = readZipEntries(zip);
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.equal(zip.readUInt16LE(zip.length - 12), entries.size);
  const manifest = JSON.parse(entries.get("manifest.json")!.toString());
  assert.ok(manifest.items.length > 0);
  for (const item of manifest.items) assert.equal(entries.get(item.exportPath)?.length, item.byteLength);
});
