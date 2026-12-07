import assert from "node:assert/strict";
import test from "node:test";
import { buffer } from "node:stream/consumers";
import sharp from "sharp";
import { randomUUID } from "node:crypto";
import { MemoryViralVideoRepository } from "../server/repositories/memory-viral-video-repository.js";
import { createSuiteStudioApp } from "../server/app.js";
import { MemorySuiteRepository } from "../server/repositories/memory-suite-repository.js";
import { MemoryLibraryRepository } from "../server/repositories/memory-library-repository.js";
import { MemoryStorage } from "../server/storage/memory-storage.js";
import { parseHookVideo } from "../server/viral-video/hook-media.js";

function box(type: string, ...data: Buffer[]) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + data.reduce((total, b) => total + b.length, 0));
  header.write(type, 4);
  return Buffer.concat([header, ...data]);
}
function track(width: number, height: number, handler: string, version: number) {
  const tkhd = Buffer.alloc(version ? 96 : 84);
  tkhd[0] = version;
  tkhd.writeUInt32BE(width * 65536, tkhd.length - 8);
  tkhd.writeUInt32BE(height * 65536, tkhd.length - 4);
  const hdlr = Buffer.alloc(24);
  hdlr.write(handler, 8);
  return box("trak", box("tkhd", tkhd), box("mdia", box("hdlr", hdlr)));
}
function movie(seconds = 4.25, version = 0) {
  const mvhd = Buffer.alloc(version ? 112 : 100);
  mvhd[0] = version;
  const scale = version ? 2000000000 : 1000;
  mvhd.writeUInt32BE(scale, version ? 20 : 12);
  if (version) mvhd.writeBigUInt64BE(BigInt(seconds * scale), 24);
  else mvhd.writeUInt32BE(seconds * scale, 16);
  return boxMovie(
    version ? "qt  " : "isom",
    box("moov", box("mvhd", mvhd), track(3000, 3000, "soun", version), track(720, 1280, "vide", version)),
  );
}
function boxMovie(brand: string, moov: Buffer) {
  return Buffer.concat([box("ftyp", Buffer.from(brand), Buffer.alloc(4), Buffer.from(brand)), moov]);
}
test("MP4 v0 与 MOV v1 解析真实时长与视频轨尺寸", () => {
  for (const version of [0, 1])
    for (const durationSeconds of [2, 4.25, 15]) {
      assert.deepEqual(parseHookVideo(movie(durationSeconds, version)), {
        durationSeconds,
        width: 720,
        height: 1280,
      });
    }
});

const path = "/api/viral-video/hooks";
function setup(isPublic = false) {
  const storage = new MemoryStorage(isPublic);
  const viralVideoRepository = new MemoryViralVideoRepository();
  return {
    storage,
    viralVideoRepository,
    app: createSuiteStudioApp({
      viralVideoRepository,
      repository: new MemorySuiteRepository(),
      libraryRepository: new MemoryLibraryRepository(),
      storage,
    }),
  };
}
function videoForm(bytes: Buffer, name = "hook.mp4") {
  const form = new FormData();
  form.append("video", new Blob([new Uint8Array(bytes)]), name);
  return form;
}
test("上传拒绝越界时长、伪造文件、错误后缀、超限视频和无效封面", async () => {
  const { app, storage } = setup();
  const badCover = videoForm(movie());
  badCover.set("cover", new Blob(["oops"]), "cover.png");
  for (const [form, code] of [
    [videoForm(movie(1.999)), "HOOK_VIDEO_DURATION_INVALID"],
    [videoForm(movie(15.001)), "HOOK_VIDEO_DURATION_INVALID"],
    [videoForm(Buffer.from("fake")), "HOOK_VIDEO_INVALID"],
    [videoForm(boxMovie("heic", box("moov"))), "HOOK_VIDEO_INVALID"],
    [videoForm(movie(), "clip.avi"), "HOOK_VIDEO_INVALID"],
    [videoForm(Buffer.alloc(50 * 1024 ** 2 + 1)), "HOOK_VIDEO_TOO_LARGE"],
    [badCover, "HOOK_COVER_INVALID"],
  ] as const) {
    const response = await app.request("POST", path + "/upload", { body: form });
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, code);
  }
  assert.deepEqual(storage.keys(), []);
});
const fields = { name: "测试钩子", intro: "桌面近景推入。", categoryCode: "sensory_impact" };
test("种子分页、上传和 Range 与图片库隔离，软删除撤销预览", async () => {
  for (const publicMedia of [true, false]) {
    const { app, storage, viralVideoRepository } = setup(publicMedia);
    const first = (await app.request("GET", path + "?limit=2")).body.data;
    assert.equal(first.categories.length, 6);
    assert.ok(first.categories.every((c) => c.count > 0));
    assert.ok(first.items.every((h) => !h.canPassVideoReference && h.coverPreviewUrl && !h.videoPreviewUrl));
    const next = (await app.request("GET", path + "?limit=2&cursor=" + encodeURIComponent(first.nextCursor)))
      .body.data;
    assert.equal(new Set([...first.items, ...next.items].map((h) => h.id)).size, 4);
    const assets = () => app.request("GET", "/api/library/resources?scope=image");
    const before = (await assets()).body.data;
    assert.ok(before);
    const bytes = movie();
    const form = videoForm(bytes);
    const png = await sharp({ create: { width: 2, height: 3, channels: 3, background: "red" } })
      .png()
      .toBuffer();
    form.set("cover", new Blob([new Uint8Array(png)]), "cover.png");
    const multipart = new Response(form);
    const upload = await app.request("POST", path + "/upload", {
      body: Buffer.from(await multipart.arrayBuffer()),
      headers: { "content-type": multipart.headers.get("content-type")! },
    });
    assert.equal(upload.status, 201);
    assert.ok(storage.keys().every((key) => key.startsWith("viral-hooks/")));
    assert.equal(
      (await sharp((await storage.get(upload.body.data.coverObjectKey))!.bytes).metadata()).format,
      "webp",
    );
    const created = await app.request("POST", path, {
      body: { ...fields, videoSourceKind: "upload", ...upload.body.data, durationSeconds: 14 },
    });
    assert.equal(created.status, 201);
    const hook = created.body.data;
    const suiteId = randomUUID();
    await viralVideoRepository.createBatch(
      {
        suiteId,
        inputSnapshot: {},
        hookSnapshot: hook,
        creatorSnapshot: null,
        productCardSnapshot: null,
        planSnapshot: null,
      },
      [],
    );
    const unregisteredId = upload.body.data.videoObjectKey.split("/")[1];
    assert.equal((await app.request("GET", path + "/" + unregisteredId + "/video")).status, 404);
    assert.equal(hook.durationSeconds, 4.25);
    assert.equal(hook.canPassVideoReference, publicMedia);
    const part = await app.request("GET", hook.videoPreviewUrl, { headers: { range: "bytes=4-7" } });
    assert.equal(part.status, 206);
    assert.equal((await buffer(part.stream!)).toString(), "ftyp");
    assert.equal((await app.request("GET", hook.coverPreviewUrl)).headers?.["content-type"], "image/webp");
    assert.equal(
      (await app.request("PATCH", path + "/" + hook.id, { body: { name: "已编辑", sortOrder: -1 } })).body
        .data.name,
      "已编辑",
    );
    assert.equal(
      (
        await app.request("POST", path, {
          body: { ...fields, videoSourceKind: "upload", videoObjectKey: "assets/other.mp4" },
        })
      ).status,
      400,
    );
    assert.equal((await app.request("DELETE", path + "/" + hook.id)).status, 200);
    assert.equal((await app.request("GET", hook.videoPreviewUrl)).status, 404);
    assert.deepEqual((await viralVideoRepository.getBatch(suiteId))?.hookSnapshot, hook);
    assert.deepEqual((await assets()).body.data, before);
  }
});
test("公网链接创建、编辑、分类筛选与字段校验", async () => {
  const { app } = setup();
  const body = {
    ...fields,
    videoSourceKind: "external_url",
    externalVideoUrl: "https://cdn.example.com/a.mp4",
    durationSeconds: 3,
  };
  for (const url of [
    "http://example.com",
    "https://10.0.0.1",
    "https://127.0.0.1",
    "https://100.64.0.1",
    "https://[::1]",
    "https://[::ffff:10.0.0.2]",
    "https://u:p@example.com",
    "https://localhost",
  ]) {
    for (const key of ["externalCoverUrl", "externalVideoUrl"])
      assert.equal((await app.request("POST", path, { body: { ...body, [key]: url } })).status, 400);
  }
  for (const patch of [
    { name: " " },
    { name: "字".repeat(41) },
    { intro: "" },
    { intro: "字".repeat(201) },
    { categoryCode: "unknown" },
    { durationSeconds: 1 },
  ])
    assert.equal((await app.request("POST", path, { body: { ...body, ...patch } })).status, 400);
  const result = await app.request("POST", path, { body });
  assert.equal(result.status, 201);
  assert.equal(result.body.data.canPassVideoReference, true);
  const edit = await app.request("PATCH", path + "/" + result.body.data.id, {
    body: { categoryCode: "talking_hook", externalVideoUrl: "https://cdn.example.com/b.mov" },
  });
  assert.equal(edit.body.data.videoPreviewUrl, "https://cdn.example.com/b.mov");
  const filtered = (await app.request("GET", path + "?category=talking_hook")).body.data;
  assert.ok(filtered.items.every((h) => h.categoryCode === "talking_hook"));
  assert.ok(filtered.items.some((h) => h.id === result.body.data.id));
});
