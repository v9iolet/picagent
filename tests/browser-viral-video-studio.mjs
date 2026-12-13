import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { buffer } from "node:stream/consumers";
import test from "node:test";
import { chromium } from "playwright";
import { createServer } from "./offline-vite.mjs";
import sharp from "sharp";
import { createSuiteStudioApp } from "@picagent/api/app";
import { MemoryViralVideoRepository } from "@picagent/core/repositories/memory-viral-video-repository";
import { ModelSettings } from "@picagent/core/model-settings";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryProductCardRepository } from "@picagent/core/repositories/memory-product-card-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { emptyProductCardFields } from "@picagent/shared/product-card";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { defaultVideoOptions } from "@picagent/shared/model-settings";

test("首页、商品库与创作栏入口共享工作台，模型与市场联动，草稿保留原图、引用和条数", async t => {
  const mini = "MiniMax-H3", seed = "Seedance";
  const reference = modelId => ({ channelId: "offline", modelId });
  let settings = { channels: [{ id: "offline", name: "离线", baseUrl: "http://127.0.0.1:1", apiKey: "fake",
    protocol: "openai-compatible", models: [{ id: "vision", capabilities: ["vision"] }, { id: mini, capabilities: ["video"] },
      { id: seed, capabilities: ["video"], videoOptions: { ...defaultVideoOptions(seed), durations: [5, 8], aspectRatios: ["1:1"] } }] }],
    preferences: { video: null, vision: reference("vision"), image: null } };
  const productCardRepository = new MemoryProductCardRepository();
  const id = randomUUID(), name = "随行水杯", now = new Date().toISOString();
  await productCardRepository.create({ id, fields: { ...emptyProductCardFields(), name }, status: "published",
    revision: 1, images: [], sourceSessionId: null, createdAt: now, updatedAt: now });
  const prompts = new MemoryPromptRepository();
  for (const key of ["ai-write", "script-plan", "rule-demo"]) {
    const file = "prompt/normalized/viral-video-" + key + ".md";
    const [row] = await prompts.importRecords([parseNormalizedPromptMarkdown(await readFile(file, "utf8"), file)]);
    await prompts.publishVersion(row.templateVersionId);
  }
  const viralVideoRepository = new MemoryViralVideoRepository();
  const [builtin] = await viralVideoRepository.listHooks("all", null, 1);
  await viralVideoRepository.createHook({ ...builtin, id: randomUUID(), name: "本地上传开头", videoSourceKind: "upload",
    externalVideoUrl: null, externalCoverUrl: null, videoObjectKey: "offline/clip.mp4", isBuiltin: false, sortOrder: 999 });
  const deps = { viralVideoRepository, productCardRepository, promptRepository: prompts, repository: new MemorySuiteRepository(), storage: new MemoryStorage(),
    llmClient: { isFake: true, model: "mock", provider: "offline", async generateViralAiWrite() { return "展示杯盖开合"; },
      async generatePlan() { return { schemaVersion: "viral-video-plan-v1", batchTitle: "随行杯演示", items: [{
        slotIndex: 0, scriptType: "demo", title: "开合", storyboardSummary: "近景", videoPrompt: "{{IMAGE_1}} 开合",
        postCopy: { title: "开合", description: "随行杯", hashtags: ["#杯子"] } }] }; } } };
  const clip = await readFile(new URL("./fixtures/viral-video-vertical.mp4", import.meta.url));
  const writer = createSuiteStudioApp(deps);
  let submitAttempts = 0;
  let ready = false;
  const app = createSuiteStudioApp({ ...deps, modelSettings: new ModelSettings({
    read: async () => settings, update: async change => settings = change(settings),
  }), videoPollIntervalMs: 5, videoProvider: {
    submitTask: async () => {
      if (++submitAttempts === 1) throw new Error("离线提交失败");
      return { providerTaskId: "mock", renderedPrompt: "开合", rawStatus: "submitted" };
    },
    queryTask: async () => ({ status: ready ? "completed" : "failed" }),
    downloadVideo: async () => ({ bytes: clip, mimeType: "video/mp4" }),
  } });
  t.after(() => { app.dispose(); writer.dispose(); });
  const vite = await createServer({ cacheDir: "node_modules/.vite-test-viral-studio", server: { host: "127.0.0.1", port: 0 } });
  await vite.listen(); t.after(() => vite.close());
  const origin = new URL(vite.resolvedUrls.local[0]).origin;
  const browser = await chromium.launch(); t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  const posters = [
    { id: 5096, width: 180, height: 320 },
    { id: 40275, width: 320, height: 180 },
  ];
  const offlinePosters = new Map();
  for (const { id, width, height } of posters) {
    const url = `https://assets.mixkit.co/videos/${id}/${id}-thumb-720-0.jpg`;
    offlinePosters.set(url, await sharp({ create: { width, height, channels: 3, background: "brown" } }).jpeg().toBuffer());
  }
  await page.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (offlinePosters.has(url.href)) return route.fulfill({ contentType: "image/jpeg", body: offlinePosters.get(url.href) });
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const service = url.pathname.endsWith("/ai-write") ? writer : app;
    const res = await service.request(req.method(), url.pathname + url.search, { body: req.postDataJSON(), headers: req.headers() });
    if (res.stream) return route.fulfill({ status: res.status, headers: res.headers, body: await buffer(res.stream) });
    await route.fulfill({ status: res.status, headers: res.headers, ...(res.raw ? { body: res.raw } : { json: res.body }) });
  });
  const btn = name => page.getByRole("button", { name, exact: true });
  const videoPath = "/create/viral-video";
  const nav = href => page.locator('.pa-rail-item[href="' + href + '"]').click();
  const tool = () => page.getByRole("navigation", { name: "创作功能" }).getByRole("link", { name: "爆款视频" }).click();
  const settingsSelect = async model => {
    await page.getByLabel("默认视频模型", { exact: true }).selectOption({ label: "离线 · " + model });
    await btn("保存偏好").click();
    await page.locator(".settings-notice").filter({ hasText: "偏好设置已保存" }).waitFor();
  };
  await page.goto(origin);
  await page.locator('[data-quick-entry="viral-video"]').click();
  await page.waitForURL(origin + videoPath);
  await page.getByRole("link", { name: "前往偏好设置" }).click();
  await settingsSelect(mini);
  await nav("/create/suite");
  await tool();
  await page.getByText("768P · 原生音画同步").waitFor();
  assert.equal(await btn("AI 帮写").count(), 0);
  await nav("/products");
  await page.locator(`[data-product-card-id="${id}"]`).getByRole("button", { name: "生成爆款视频" }).click();
  await page.waitForURL(origin + videoPath + "?productCardId=" + id);
  const selling = page.getByLabel("补充卖点 & 本次视频要求（选填）");
  await selling.waitFor();
  assert.ok(await btn("AI 帮写").isDisabled());
  const png = await sharp({ create: { width: 48, height: 32, channels: 3, background: "green" } }).png().toBuffer();
  const upload = page.getByLabel("上传商品原图");
  await upload.setInputFiles(Array.from({ length: 6 }, (_, i) => ({ name: i + ".png", mimeType: "image/png", buffer: png })));
  await page.getByText("最多上传 5 张图片。").waitFor();
  assert.equal(await page.locator(".ss-thumb").count(), 0);
  await upload.setInputFiles(["正面.png", "背面.png"].map(name => ({ name, mimeType: "image/png", buffer: png })));
  await btn("AI 帮写").click();
  await page.waitForFunction(() => document.querySelector("#vv-selling")?.value === "展示杯盖开合");
  await selling.fill("手动补充动态展示");
  await btn("撤销帮写").click();
  assert.equal(await selling.inputValue(), "");
  await selling.fill("重点展示杯盖");
  const thumbs = page.locator(".ss-thumb");
  await thumbs.last().dragTo(thumbs.first());
  assert.equal(await thumbs.first().locator("img").getAttribute("alt"), "背面.png");
  await btn("移除 正面.png").click();
  await btn("林青").waitFor();
  assert.ok(await page.locator(".creator-card:visible").count() >= 4);
  async function checkPressedHover(button, expectedStyles) {
    assert.equal(await button.getAttribute("aria-pressed"), "true");
    await button.hover();
    const actualStyles = await button.evaluate(async (el, properties) => {
      await Promise.all(el.getAnimations().map(animation => animation.finished));
      const style = getComputedStyle(el);
      return Object.fromEntries(properties.map(property => [property, style[property]]));
    }, Object.keys(expectedStyles));
    assert.deepEqual(actualStyles, expectedStyles);
  }
  const activePillColors = { color: "rgb(255, 255, 255)", backgroundColor: "rgb(24, 24, 27)" };
  for (const tab of ["达人库", "系统推荐"]) {
    assert.deepEqual(await btn(tab).evaluate(el => {
      const style = getComputedStyle(el);
      return [style.backgroundColor, style.color];
    }), ["rgb(24, 24, 27)", "rgb(255, 255, 255)"]);
    await checkPressedHover(btn(tab), activePillColors);
  }
  await btn("林青").click();
  await checkPressedHover(btn("林青"), { borderTopColor: "rgb(34, 115, 84)", backgroundColor: "rgb(243, 250, 246)" });
  await page.getByLabel("目标市场", { exact: true }).selectOption("japan");
  assert.equal(await page.getByLabel("视频语言").inputValue(), "ja");
  await page.getByLabel("视频语言").selectOption("pure_music");
  await page.getByLabel("目标市场", { exact: true }).selectOption("korea");
  assert.equal(await page.getByLabel("视频语言").inputValue(), "pure_music");
  await page.getByRole("button", { name: /^带货短剧/ }).click();
  await page.getByRole("checkbox", { name: "霸总反转", exact: true }).check();
  for (let i = 0; i < 4; i++) await btn("增加霸总反转").click();
  assert.ok(await page.getByLabel("产品演示", { exact: true }).isDisabled());
  assert.ok(await btn("增加霸总反转").isDisabled());
  await page.getByText("单次最多生成 5 条视频").waitFor();
  async function checkViewTabs(selected, other) {
    const active = btn(selected);
    assert.equal(await active.getAttribute("aria-pressed"), "true");
    assert.equal(await btn(other).getAttribute("aria-pressed"), "false");
    const element = await active.elementHandle();
    for (const [hover, background] of [[false, "rgb(24, 24, 27)"], [true, "rgb(39, 39, 42)"]]) {
      if (hover) await active.hover();
      else await page.mouse.move(0, 0);
      await page.waitForFunction(([button, expected]) => {
        const style = getComputedStyle(button);
        return style.color === "rgb(255, 255, 255)" && style.backgroundColor === expected;
      }, [element, background]);
    }
    assert.deepEqual(await btn(other).evaluate(button => {
      const style = getComputedStyle(button);
      return [style.color, style.backgroundColor];
    }), ["rgb(82, 82, 91)", "rgba(0, 0, 0, 0)"]);
  }
  await btn("当前结果").click();
  await checkViewTabs("当前结果", "开头钩子库");
  await page.getByText("提交后可在这里查看批次进度。", { exact: true }).waitFor();
  assert.equal(await page.locator(".vv-empty li").count(), 3);
  await btn("选择开头钩子").click();
  await checkViewTabs("开头钩子库", "当前结果");
  await page.locator(".hook-card").last().waitFor();
  await checkPressedHover(page.locator(".hook-filters button[aria-pressed=true]"), activePillColors);
  const grid = page.locator(".hook-grid");
  const sources = await grid.locator("video").evaluateAll(videos => videos.map(video => video.src));
  assert.equal(sources.filter(src => /^https:\/\/assets\.mixkit\.co\/videos\/(\d+)\/\1-720\.mp4$/.test(src)).length, 18);
  for (const { id, width, height } of posters) {
    const size = await grid.locator(`video[poster$="/${id}-thumb-720-0.jpg"]`).evaluate(async video => {
      const image = new Image();
      image.src = video.poster;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    });
    assert.deepEqual(size, [width, height]);
  }
  const cardSizes = await grid.locator(".hook-card").evaluateAll(cards => cards.map(card => {
    const cover = card.querySelector(".hook-cover").getBoundingClientRect();
    return { coverHeight: cover.height, ratio: cover.width / cover.height, cardHeight: card.getBoundingClientRect().height };
  }));
  for (const size of cardSizes) {
    assert.ok(size.ratio > 0.50 && size.ratio < 0.62, JSON.stringify(size));
    assert.ok(Math.abs(size.coverHeight - cardSizes[0].coverHeight) <= 1, JSON.stringify(size));
    assert.ok(size.cardHeight < 520, JSON.stringify(size));
  }
  const gaps = await grid.evaluate(grid => {
    const cards = Array.from(grid.children, card => card.getBoundingClientRect());
    const library = grid.closest(".hook-library");
    const right = grid.getBoundingClientRect().right;
    const firstRow = cards.filter(card => Math.abs(card.top - cards[0].top) < 2);
    return [
      right - firstRow.at(-1).right,
      library.getBoundingClientRect().right - right,
      right - library.querySelector("header button").getBoundingClientRect().right,
    ];
  });
  assert.ok(gaps.every(gap => Math.abs(gap) <= 2), JSON.stringify(gaps));
  await page.locator(".hook-card").filter({ hasText: "本地上传开头" }).getByRole("button", { name: "使用此开头" }).click();
  await page.getByText(/所选钩子需要公网 HTTPS 直链/).waitFor();
  assert.ok(await btn("生成 5 条爆款视频（10s）").isDisabled());
  await btn("使用此开头").first().click();
  await nav("/products"); await nav("/create/suite"); await tool();
  await page.reload();
  await page.getByRole("button", { name: "生成 5 条爆款视频（10s）" }).waitFor();
  assert.equal(await selling.inputValue(), "重点展示杯盖");
  assert.equal(await btn("林青").getAttribute("aria-pressed"), "true");
  await btn("替换").waitFor();
  await page.waitForFunction(() => document.querySelector(".ss-thumb img")?.naturalWidth > 0);
  await nav("/settings"); await page.getByRole("link", { name: "偏好设置" }).click();
  await settingsSelect(seed);
  await nav("/create/suite"); await tool();
  await btn("1080p").click();
  assert.equal(await btn("1080p").getAttribute("aria-pressed"), "true");
  assert.equal(await page.getByLabel("平台与比例").inputValue(), "taobao-1:1");
  await page.getByText(/当前视频模型需要公网 HTTPS 直链/).waitFor();
  assert.ok(await btn("生成 5 条爆款视频（8s）").isDisabled());
  await nav("/settings"); await page.getByRole("link", { name: "偏好设置" }).click(); await settingsSelect(mini);
  await nav("/create/suite"); await tool();
  await page.getByRole("checkbox", { name: "霸总反转", exact: true }).uncheck();
  await page.getByLabel("产品演示", { exact: true }).check();
  await page.getByLabel("参考开头钩子").getByRole("button", { name: "移除" }).click();
  await btn("林青").click();
  await page.getByLabel("平台与比例").selectOption("douyin-9:16");
  await btn("生成 1 条爆款视频（10s）").click();
  await page.waitForURL(/\/create\/viral-video\/[0-9a-f-]+$/);
  await btn("原样重试").waitFor();
  assert.equal(await btn("同步上游结果").count(), 0);
  await btn("原样重试").click();
  await btn("同步上游结果").waitFor();
  assert.ok(await btn("原样重试").isVisible());
  ready = true;
  const accepted = page.waitForResponse(res => res.request().method() === "POST" && res.url().endsWith("/sync"));
  await btn("同步上游结果").click();
  assert.equal((await accepted).status(), 202);
  await page.getByText("已完成 1 / 1 条").waitFor();
  assert.equal(submitAttempts, 2);
  const singleCard = page.locator(".vv-grid > .vv-card:only-child");
  const media = singleCard.locator(".vv-media");
  assert.equal(await media.evaluate(el => el.style.aspectRatio), "9 / 16");
  assert.ok((await media.boundingBox()).height <= 422);
  assert.ok((await singleCard.boundingBox()).width <= 340);
  const cardFooter = await singleCard.locator("footer").boundingBox();
  const copySummary = await singleCard.locator(".vv-copy").boundingBox();
  assert.ok(copySummary.y >= 0 && cardFooter.y + cardFooter.height <= page.viewportSize().height,
    JSON.stringify({ copySummary, cardFooter }));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForFunction(() => document.querySelector(".vv-media video")?.videoWidth > 0);
  const video = media.locator("video");
  await video.evaluate(el => el.play());
  await page.waitForFunction(() => document.querySelector(".vv-media video")?.currentTime > 0);
  await video.evaluate(el => el.pause());
  assert.deepEqual(await video.evaluate(el => [el.videoWidth, el.videoHeight]), [90, 160]);
  const stage = await media.boundingBox();
  const frame = await video.boundingBox();
  assert.ok(frame.height <= stage.height + 1 && frame.y >= stage.y - 1 &&
    frame.y + frame.height <= stage.y + stage.height + 1, JSON.stringify({ frame, stage }));
  assert.ok(stage.height >= 240, JSON.stringify(stage));
  await page.setViewportSize({ width: 1440, height: 900 });
  const suiteId = new URL(page.url()).pathname.split("/").at(-1);
  await page.goto(origin + videoPath + "?suite=" + suiteId);
  await page.getByText("已完成 1 / 1 条").waitFor();
  await btn("＋ 新建").click();
  await page.getByLabel("商品卖点 & 视频要求（必填）").waitFor();
  assert.equal(await thumbs.count(), 0);
  assert.ok(await btn("生成 0 条爆款视频（10s）").isDisabled());
  await btn("自定义脚本").click();
  await page.getByRole("textbox", { name: "自定义脚本" }).fill("开头展示商品，演示使用，邀请下单");
  await btn("增加生成条数").click();
  await btn("生成 2 条爆款视频（10s）").waitFor();
  await page.setViewportSize({ width: 375, height: 844 });
  await btn("开头钩子库").click();
  await page.locator(".hook-cover").first().waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
});
