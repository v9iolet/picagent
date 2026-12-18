import assert from "node:assert/strict";
import test from "node:test";
import { buffer } from "node:stream/consumers";
import sharp from "sharp";
import { randomUUID } from "node:crypto";
import type { AuthService } from "@picagent/core/auth/auth-service";
import { MemoryViralVideoRepository } from "@picagent/core/repositories/memory-viral-video-repository";
import { createSuiteStudioApp } from "@picagent/api/app";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryLibraryRepository } from "@picagent/core/repositories/memory-library-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { builtinHooks } from "@picagent/core/viral-video/hook-seeds";
import { parseHookVideo } from "@picagent/core/viral-video/hook-media";
import { createRoleSessions } from "./role-sessions-fixture.js";

function box(type: string, ...data: Buffer[]) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + data.reduce((total, b) => total + b.length, 0));
  header.write(type, 4);
  return Buffer.concat([header, ...data]);
}
function track(width: number, height: number, handler: string | null, version: number, rotation = 0) {
  const tkhd = Buffer.alloc(version ? 96 : 84);
  tkhd[0] = version;
  tkhd.writeUInt32BE(width * 65536, tkhd.length - 8);
  tkhd.writeUInt32BE(height * 65536, tkhd.length - 4);
  const matrix = tkhd.length - 44;
  const quarterTurn = rotation === 90 ? 1 : rotation === 270 ? -1 : 0;
  tkhd.writeInt32BE(quarterTurn ? 0 : 65536, matrix);
  tkhd.writeInt32BE(quarterTurn * 65536, matrix + 4);
  tkhd.writeInt32BE(-quarterTurn * 65536, matrix + 12);
  tkhd.writeInt32BE(quarterTurn ? 0 : 65536, matrix + 16);
  tkhd.writeInt32BE(1 << 30, matrix + 32);
  if (!handler) return box("trak", box("tkhd", tkhd), box("mdia"));
  const hdlr = Buffer.alloc(24);
  hdlr.write(handler, 8);
  return box("trak", box("tkhd", tkhd), box("mdia", box("hdlr", hdlr)));
}
function movieHeader(seconds: number, version: number, scale: number) {
  const mvhd = Buffer.alloc(version ? 112 : 100);
  mvhd[0] = version;
  mvhd.writeUInt32BE(scale, version ? 20 : 12);
  if (version) mvhd.writeBigUInt64BE(BigInt(seconds * scale), 24);
  else mvhd.writeUInt32BE(seconds * scale, 16);
  return box("mvhd", mvhd);
}
function movie(seconds = 4.25, version = 0) {
  return boxMovie(
    version ? "qt  " : "isom",
    box(
      "moov",
      movieHeader(seconds, version, version ? 2000000000 : 1000),
      track(3000, 3000, "soun", version),
      track(720, 1280, "vide", version),
    ),
  );
}
function boxMovie(brand: string, moov: Buffer, compatible = brand) {
  return Buffer.concat([box("ftyp", Buffer.from(brand), Buffer.alloc(4), Buffer.from(compatible)), moov]);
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

test("视频轨必须明确声明 vide，timescale 必须大于零", () => {
  for (const handler of ["soun", null]) {
    const moov = box("moov", movieHeader(3, 0, 1000), track(720, 1280, handler, 0));
    assert.throws(() => parseHookVideo(boxMovie("isom", moov)), { code: "HOOK_VIDEO_INVALID" });
  }
  const zeroScale = box("moov", movieHeader(3, 1, 0), track(720, 1280, "vide", 1));
  assert.throws(() => parseHookVideo(boxMovie("qt  ", zeroScale)), { code: "HOOK_VIDEO_INVALID" });
});

test("moov 支持延伸至 EOF 和 64 位长度", () => {
  const payload = Buffer.concat([movieHeader(3, 0, 1000), track(720, 1280, "vide", 0)]);
  for (const size of [0, 1]) {
    const header = Buffer.alloc(size ? 16 : 8);
    header.writeUInt32BE(size);
    header.write("moov", 4);
    if (size) header.writeBigUInt64BE(BigInt(header.length + payload.length), 8);
    assert.deepEqual(parseHookVideo(boxMovie("isom", Buffer.concat([header, payload]))), {
      durationSeconds: 3,
      width: 720,
      height: 1280,
    });
  }
});

test("识别兼容品牌、拒绝音频品牌，并应用竖拍旋转矩阵", () => {
  for (const [rotation, version] of [
    [90, 0],
    [270, 1],
  ]) {
    const moov = box("moov", movieHeader(3, version, 1000), track(1280, 720, "vide", version, rotation));
    for (const [major, compatible] of [
      ["hvc1", "xxxx"],
      ["hev1", "xxxx"],
      ["dash", "xxxx"],
      ["xxxx", "zzzzmp42"],
    ]) {
      assert.deepEqual(parseHookVideo(boxMovie(major, moov, compatible)), {
        durationSeconds: 3,
        width: 720,
        height: 1280,
      });
    }
    assert.throws(() => parseHookVideo(boxMovie("M4A ", moov, "isom")), { code: "HOOK_VIDEO_INVALID" });
  }
});

const path = "/api/viral-video/hooks";
function setup(isPublic = false, authService?: AuthService) {
  const storage = new MemoryStorage(isPublic);
  const viralVideoRepository = new MemoryViralVideoRepository();
  return {
    storage,
    viralVideoRepository,
    app: createSuiteStudioApp({
      authService,
      viralVideoRepository,
      repository: new MemorySuiteRepository(),
      libraryRepository: new MemoryLibraryRepository(),
      storage,
    }),
  };
}
test("内存仓储更新钩子时跳过 undefined，保留显式清空和修改", async () => {
  const repo = new MemoryViralVideoRepository();
  const [seed] = await repo.listHooks("all", null, 1);
  const hook = { ...seed, id: randomUUID(), isBuiltin: false, languages: ["zh-Hans"], revealAtMs: 1200 };
  await repo.createHook(hook);
  const updated = await repo.updateHook(hook.id, { languages: undefined, revealAtMs: null, name: "新名称" });
  assert.deepEqual(updated, { ...hook, revealAtMs: null, name: "新名称" });
  assert.deepEqual(await repo.getHook(hook.id), updated);
});

test("同序钩子按 UUID 字节序分页，游标接受大写 UUID", async () => {
  const { app, viralVideoRepository } = setup();
  const [base] = await viralVideoRepository.listHooks("all", null, 1);
  const ids = ["a", "9", "b"].map((suffix) => "aaaaaaaa-0000-4000-8000-00000000000" + suffix);
  for (const id of ids)
    await viralVideoRepository.createHook({ ...base, id: id.toUpperCase(), sortOrder: -1 });
  const first = (await app.request("GET", path + "?limit=1")).body.data;
  assert.equal(first.items[0].id, ids[1]);
  const next = (await app.request("GET", path + "?limit=2&cursor=" + first.nextCursor.toUpperCase())).body
    .data;
  assert.deepEqual(
    next.items.map((row) => row.id),
    [ids[0], ids[2]],
  );
});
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
const externalHook = {
  ...fields, videoSourceKind: "external_url", externalVideoUrl: "https://cdn.example.com/a.mp4", durationSeconds: 3,
};
const metadata = {
  techniques: ["反差", "遮镜"], productCategories: ["家居", "饮具"], requiredFeatures: ["可手持"],
  markets: ["china", "north_america"], languages: ["en", "zh-Hans"], speechMode: "voiceover",
  aspectRatio: "1:1", compatibleTypes: ["demo", "modern_drama"], revealAtMs: 1500,
};

function assertMetadata(hook: Record<string, unknown>, expected: Record<string, unknown>) {
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(hook[key], value, key);
}

test("旧版创建请求使用默认标注，编辑只改指定字段并允许清空", async t => {
  const { app } = setup();
  t.after(() => app.dispose());
  const defaults = {
    techniques: [], productCategories: [], requiredFeatures: [], markets: [], languages: [],
    speechMode: "none", aspectRatio: "9:16", compatibleTypes: [], revealAtMs: null,
  };
  const legacy = await app.request("POST", path, { body: externalHook });
  assert.equal(legacy.status, 201);
  assertMetadata(legacy.body.data, defaults);

  const created = await app.request("POST", path, { body: { ...externalHook, ...metadata } });
  assert.equal(created.status, 201);
  assertMetadata(created.body.data, metadata);
  const id = created.body.data.id;
  const patch = { languages: [], speechMode: "none", revealAtMs: null };
  const updated = await app.request("PATCH", path + "/" + id, { body: patch });
  assert.equal(updated.status, 200);
  assert.deepEqual(updated.body.data, { ...created.body.data, ...patch });
  const reloaded = (await app.request("GET", path)).body.data.items.find(h => h.id === id);
  assert.deepEqual(reloaded, updated.body.data);
});

test("钩子标签每项最多 64 字、每组最多 32 项，去空白后按首次出现顺序去重", async t => {
  const { app } = setup();
  t.after(() => app.dispose());
  const techniques = Array.from({ length: 32 }, (_, i) => "手法" + i);
  const category = "杯".repeat(64);
  const created = await app.request("POST", path, {
    body: {
      ...externalHook, techniques, productCategories: [category, " 饮具 ", category, "饮具"],
      compatibleTypes: ["demo", "ugc", "demo"],
    },
  });
  assert.equal(created.status, 201);
  assertMetadata(created.body.data, { techniques, productCategories: [category, "饮具"], compatibleTypes: ["demo", "ugc"] });
  const url = path + "/" + created.body.data.id;
  const updated = await app.request("PATCH", url, { body: { languages: ["en", "zh-Hans", " en "] } });
  assert.equal(updated.status, 200);
  assert.deepEqual(updated.body.data.languages, ["en", "zh-Hans"]);
  for (const body of [{ productCategories: [category + "子"] }, { techniques: [...techniques, "手法0"] }]) {
    const invalid = await app.request("PATCH", url, { body });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error.code, "HOOK_INPUT_INVALID");
  }
});

test("语言筛选和分类计数始终包含无口播钩子，未标语言的口播不匹配", async t => {
  const { app } = setup();
  t.after(() => app.dispose());
  const silent = builtinHooks.filter(hook => hook.speechMode === "none");
  const zh = (await app.request("GET", path + "?language=zh-Hans")).body.data;
  assert.deepEqual(zh.items.map(h => h.id), builtinHooks.map(h => h.id));
  const ko = (await app.request("GET", path + "?language=ko")).body.data;
  assert.deepEqual(ko.items.map(h => h.id), silent.map(h => h.id));
  for (const page of [zh, ko]) {
    for (const category of page.categories) {
      assert.equal(category.count, page.items.filter(h => h.categoryCode === category.code).length);
    }
  }
  const create = async (speechMode: string, languages: string[]) => {
    const result = await app.request("POST", path, { body: {
      ...externalHook, productCategories: ["测试配件"], speechMode, languages,
    } });
    assert.equal(result.status, 201);
    return result.body.data.id;
  };
  const tagged = await create("none", ["en"]);
  await create("voiceover", []);
  const spokenEnglish = await create("on_camera", ["en"]);
  const query = new URLSearchParams({ language: "ko", productCategory: "测试配件" });
  const page = (await app.request("GET", path + "?" + query)).body.data;
  assert.deepEqual(page.items.map(h => h.id), [tagged]);
  assert.deepEqual(page.categories.filter(c => c.count).map(c => [c.code, c.count]), [["sensory_impact", 1]]);
  query.set("speechMode", "voiceover");
  const spoken = (await app.request("GET", path + "?" + query)).body.data;
  assert.deepEqual(spoken.items, []);
  assert.ok(spoken.categories.every(c => c.count === 0));
  query.delete("speechMode");
  query.set("language", "en");
  const english = (await app.request("GET", path + "?" + query)).body.data;
  assert.deepEqual(english.items.map(h => h.id).sort(), [tagged, spokenEnglish].sort());
  assert.equal(english.categories.find(c => c.code === "sensory_impact")?.count, 2);
});

test("语言、品类、口播和比例可组合筛选，分类计数不受当前分类和分页影响", async t => {
  const { app } = setup();
  t.after(() => app.dispose());
  async function create(sortOrder: number, patch = {}) {
    const result = await app.request("POST", path, { body: { ...externalHook, ...metadata, sortOrder, ...patch } });
    assert.equal(result.status, 201);
    return result.body.data.id;
  }
  const first = await create(1);
  await create(2, { languages: [] });
  await create(3, { productCategories: ["饮具配件"] });
  await create(4, { speechMode: "on_camera" });
  await create(5, { aspectRatio: "16:9" });
  await create(6, { categoryCode: "talking_hook" });
  const last = await create(7);
  const query = new URLSearchParams({
    language: "zh-Hans", productCategory: "饮具", speechMode: "voiceover", aspectRatio: "1:1",
    category: fields.categoryCode, limit: "1",
  });
  const page = (await app.request("GET", path + "?" + query)).body.data;
  assert.deepEqual(page.items.map(h => h.id), [first]);
  assert.ok(page.nextCursor);
  assert.deepEqual(page.categories.filter(c => c.count).map(c => [c.code, c.count]), [
    ["sensory_impact", 2], ["talking_hook", 1],
  ]);
  query.set("cursor", page.nextCursor);
  const next = (await app.request("GET", path + "?" + query)).body.data;
  assert.deepEqual(next.items.map(h => h.id), [last]);
  assert.equal(next.nextCursor, null);
  assert.deepEqual(next.categories, page.categories);
});

test("语言和品类筛选下，管理员和普通账号的个人钩子列表与分类计数相互隔离", async t => {
  const { service, admin, reader } = await createRoleSessions();
  const { app } = setup(false, service);
  t.after(() => app.dispose());
  const query = new URLSearchParams({ language: "zh-Hans", productCategory: "测试饮具" });
  const accounts = [
    { headers: admin, categoryCode: "sensory_impact" },
    { headers: reader, categoryCode: "talking_hook" },
  ];
  const hooks = [];
  for (const { headers, categoryCode } of accounts) {
    const created = await app.request("POST", path, {
      headers, body: { ...externalHook, categoryCode, languages: ["zh-Hans"], productCategories: ["测试饮具"] },
    });
    assert.equal(created.status, 201);
    hooks.push({ headers, categoryCode, id: created.body.data.id });
  }
  for (const { headers, categoryCode, id } of hooks) {
    const response = await app.request("GET", path + "?" + query, { headers });
    assert.equal(response.status, 200);
    const { items, categories } = response.body.data;
    assert.deepEqual(items.map(h => h.id), [id]);
    assert.deepEqual(categories.filter(c => c.count).map(c => [c.code, c.count]), [[categoryCode, 1]]);
  }
});

test("上传钩子按 MP4 实测时长校验揭晓时刻，忽略请求中虚报的时长", async t => {
  const { app } = setup();
  t.after(() => app.dispose());
  const upload = await app.request("POST", path + "/upload", { body: videoForm(movie(4.25)) });
  assert.equal(upload.status, 201);
  const body = { ...fields, ...upload.body.data, videoSourceKind: "upload", durationSeconds: 14 };
  const invalid = await app.request("POST", path, { body: { ...body, revealAtMs: 4251 } });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error.code, "HOOK_INPUT_INVALID");
  const valid = await app.request("POST", path, { body: { ...body, revealAtMs: 4250 } });
  assert.equal(valid.status, 201);
  assert.equal(valid.body.data.durationSeconds, 4.25);
});

test("创建、编辑和筛选拒绝非法标注，换片时按新时长校验揭晓时刻", async t => {
  const { app } = setup();
  t.after(() => app.dispose());
  const created = await app.request("POST", path, { body: { ...externalHook, revealAtMs: 3000 } });
  assert.equal(created.status, 201);
  const url = path + "/" + created.body.data.id;
  for (const patch of [
    { techniques: "反差" }, { productCategories: [" "] }, { requiredFeatures: [null] },
    { languages: [42] }, { markets: null }, { compatibleTypes: ["unknown"] },
    { speechMode: "music" }, { aspectRatio: "4:3" }, { revealAtMs: -1 }, { revealAtMs: 1.5 }, { revealAtMs: 3001 },
  ]) {
    const post = await app.request("POST", path, { body: { ...externalHook, ...patch } });
    const edit = await app.request("PATCH", url, { body: patch });
    for (const result of [post, edit]) {
      assert.equal(result.status, 400, JSON.stringify(patch));
      assert.equal(result.body.error.code, "HOOK_INPUT_INVALID");
    }
  }
  for (const filter of ["language=", "productCategory=%20", "speechMode=music", "aspectRatio=4:3"]) {
    const result = await app.request("GET", path + "?" + filter);
    assert.equal(result.status, 400);
    assert.equal(result.body.error.code, "HOOK_INPUT_INVALID");
  }
  assert.equal((await app.request("PATCH", url, { body: { durationSeconds: 2 } })).status, 400);
  const edited = await app.request("PATCH", url, { body: { durationSeconds: 2, revealAtMs: 0 } });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.data.revealAtMs, 0);
});

test("种子分页、上传和 Range 与图片库隔离，软删除撤销预览", async () => {
  for (const publicMedia of [true, false]) {
    const { app, storage, viralVideoRepository } = setup(publicMedia);
    const first = (await app.request("GET", path + "?limit=2")).body.data;
    assert.equal(first.categories.length, 6);
    assert.ok(first.categories.every((c) => c.count === 3));
    const seeds = (await app.request("GET", path + "?limit=24")).body.data.items;
    assert.equal(seeds.length, 18);
    assert.deepEqual(seeds.map(seed => seed.id), builtinHooks.map(seed => seed.id));
    for (const [index, seed] of seeds.entries()) {
      assertMetadata(seed, builtinHooks[index]);
      assert.equal(seed.videoSourceKind, "upload");
      assert.equal(seed.isBuiltin, true);
      assert.equal(seed.externalVideoUrl, null);
      assert.equal(seed.externalCoverUrl, null);
      assert.ok([[720, 1280], [1080, 1920]].some(([w, h]) => seed.width === w && seed.height === h));
      assert.ok(seed.durationSeconds >= 4 && seed.durationSeconds <= 6);
      assert.equal(seed.canPassVideoReference, publicMedia);
      assert.equal(seed.videoPreviewUrl, path + "/" + seed.id + "/video");
      assert.equal(seed.coverPreviewUrl, path + "/" + seed.id + "/cover");
      assert.ok(seed.techniques.length && seed.productCategories.length && seed.compatibleTypes.length);
      assert.ok(seed.revealAtMs > 0 && seed.revealAtMs <= 3000);
      await storage.put({ key: seed.videoObjectKey, contentType: "video/mp4", bytes: movie() });
      const range = await app.request("GET", seed.videoPreviewUrl, { headers: { range: "bytes=4-7" } });
      assert.equal(range.status, 206);
      assert.equal((await buffer(range.stream!)).toString(), "ftyp");
    }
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
    const payload = Buffer.from(await multipart.arrayBuffer());
    const padded = Buffer.concat([Buffer.from("prefix"), payload, Buffer.from("suffix")]);
    const upload = await app.request("POST", path + "/upload", {
      body: padded.subarray(6, 6 + payload.length),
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
  const body = externalHook;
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
