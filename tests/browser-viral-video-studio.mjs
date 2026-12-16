import { fixture } from "./offline-auth-browser-fixture.mjs";
import { createRoleSessions } from "./role-sessions-fixture.js";
import { watchDesktop } from "./product-viewport.mjs";
import { fulfillApi } from "./offline-http.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright";
import { createServer } from "./offline-vite.mjs";
import sharp from "sharp";
import { createSuiteStudioApp } from "@picagent/api/app";
import { MemoryViralVideoRepository } from "@picagent/core/repositories/memory-viral-video-repository";
import { ModelSettings } from "@picagent/core/model-settings";
import { DashScopeLlmClient } from "@picagent/core/providers/dashscope-llm-client";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryProductCardRepository } from "@picagent/core/repositories/memory-product-card-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { mockMixkitMedia } from "./viral-hook-media-fixture.mjs";
import { builtinHooks } from "@picagent/core/viral-video/hook-seeds";
import { emptyProductCardFields } from "@picagent/shared/product-card";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";

test("爆款视频时长滑块支持拖动、刻度和键盘，提交实际秒数并随模型收敛", async t => {
  let modelId = "magi-2";
  const { page, url } = await fixture(t, {
    authService: undefined,
    viralVideoRepository: new MemoryViralVideoRepository(),
    modelSettings: new ModelSettings({ read: async () => ({
      channels: [{ id: "offline", name: "离线", apiKey: "fixture", baseUrl: "https://offline.invalid",
        models: [{ id: "vision", capability: "vision", protocol: "openai-chat" },
          { id: modelId, capability: "video", protocol: "openai-videos" }] }],
      preferences: { vision: { channelId: "offline", modelId: "vision" }, video: { channelId: "offline", modelId }, image: null },
    }) }),
  }, "node_modules/.vite-viral-duration");
  await mockMixkitMedia(page, await readFile(new URL("./fixtures/viral-video-vertical.mp4", import.meta.url)));
  await page.route("**/api/health", route => route.fulfill({ json: { data: { publicMediaStorageEnabled: true } } }));
  const panel = page.getByLabel("爆款视频配置");
  const original = panel.locator('img[alt="gan65-product.jpg"][src]');
  const slider = panel.getByRole("slider", { name: "视频时长" });
  const ticks = panel.getByRole("button", { name: /^\d+s$/ });
  const heading = panel.getByRole("heading", { name: "视频时长" }).locator("..");
  const submit = seconds => panel.getByRole("button", { name: `生成 1 条爆款视频（${seconds}s）` });
  async function checkDuration(seconds) {
    assert.equal(await slider.getAttribute("aria-valuenow"), String(seconds));
    assert.equal(await slider.getAttribute("aria-valuetext"), seconds + "s");
    assert.ok(await heading.getByText(seconds + "s", { exact: true }).isVisible());
    assert.ok(await submit(seconds).isEnabled());
  }
  async function screenshot(name) {
    if (!process.env.VIDEO_SCREENSHOTS) return;
    await panel.locator("fieldset").evaluate(el => el.scrollTop = 0);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: process.env.VIDEO_SCREENSHOTS + "/" + name + ".png", animations: "disabled" });
  }
  await page.goto(new URL("/create/viral-video", url).href);
  await panel.getByText(/magi-2 · 1080p/).waitFor();
  await page.getByRole("tab", { name: "当前结果" }).click();
  await panel.getByLabel("上传商品原图").setInputFiles("apps/web/public/assets/gan65-product.jpg");
  await original.evaluate(image => image.decode());
  await panel.getByLabel(/商品卖点 & 视频要求/).fill("展示充电器的折叠插脚");
  await panel.getByRole("checkbox", { name: "产品演示" }).check();
  await slider.scrollIntoViewIfNeeded();
  await checkDuration(10);
  assert.equal(await slider.getAttribute("aria-valuemin"), "4");
  assert.equal(await slider.getAttribute("aria-valuemax"), "30");
  assert.equal(await slider.getAttribute("max"), "26");
  assert.deepEqual(await ticks.allTextContents(), ["4s", "13s", "21s", "30s"]);
  const boxes = await ticks.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()));
  assert.ok(boxes.every((box, i) => box.top === boxes[0].top && (!i || boxes[i - 1].right <= box.left)));
  await ticks.last().click();
  await checkDuration(30);
  const { x, y, width, height } = await slider.boundingBox();
  await page.mouse.move(x + width - 8, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2, y + height / 2, { steps: 8 });
  await page.mouse.up();
  await checkDuration(17);
  await slider.press("ArrowRight");
  await checkDuration(18);
  await slider.blur();
  await screenshot("slider-4-30s");

  const request = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/api/viral-video"));
  const pending = Promise.withResolvers();
  t.after(() => pending.resolve());
  await page.route("**/api/viral-video", async route => {
    await pending.promise;
    await route.fulfill({ status: 400, json: { error: { message: "离线拦截提交" } } });
  }, { times: 1 });
  await submit(18).click();
  assert.equal((await request).postDataJSON().durationSeconds, 18);
  assert.ok(await slider.isDisabled());
  assert.ok(await ticks.first().isDisabled());
  pending.resolve();
  await panel.getByText("离线拦截提交").waitFor();

  modelId = "MiniMax-H3";
  await page.reload();
  await panel.getByText("768P · 原生音画同步").waitFor();
  await page.getByRole("tab", { name: "当前结果" }).click();
  await original.evaluate(image => image.decode());
  await checkDuration(10);
  assert.deepEqual(await ticks.allTextContents(), ["5s", "8s", "10s", "15s"]);
  await slider.press("ArrowLeft");
  await checkDuration(8);
  await screenshot("slider-discrete");
});

test("首页、商品库与创作栏入口共享工作台，模型与市场联动，草稿保留原图、引用和条数", async t => {
  const mini = "MiniMax-H3", seed = "Seedance";
  const reference = modelId => ({ channelId: "offline", modelId });
  let settings = { channels: [{ id: "offline", name: "离线", baseUrl: "http://127.0.0.1:1", apiKey: "fake",
    models: [{ id: "vision", capability: "vision", protocol: "openai-chat" }, { id: mini, capability: "video", protocol: "openai-videos" },
      { id: seed, capability: "video", protocol: "openai-videos" }] }],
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
  await viralVideoRepository.createHook({ ...builtin, id: randomUUID(), name: "中文开场",
    languages: ["zh-Hans"], speechMode: "on_camera", isBuiltin: false, sortOrder: -2, externalCoverUrl: null });
  await viralVideoRepository.createHook({ ...builtin, id: randomUUID(), name: "日语开场", externalCoverUrl: null,
    videoSourceKind: "external_url", externalVideoUrl: "https://cdn.example.com/ja.mp4", videoObjectKey: null, coverObjectKey: null,
    languages: ["ja"], speechMode: "on_camera", isBuiltin: false, sortOrder: -1 });
  await viralVideoRepository.createHook({ ...builtin, id: randomUUID(), name: "本地上传开头", videoSourceKind: "upload",
    externalVideoUrl: null, externalCoverUrl: null, videoObjectKey: "offline/clip.mp4", isBuiltin: false, sortOrder: 999 });
  const clip = await readFile(new URL("./fixtures/viral-video-vertical.mp4", import.meta.url));
  const storage = new MemoryStorage();
  await storage.put({ key: "offline/clip.mp4", contentType: "video/mp4", bytes: clip });
  const deps = { viralVideoRepository, productCardRepository, promptRepository: prompts, repository: new MemorySuiteRepository(), storage,
    llmClient: { isFake: true, model: "mock", provider: "offline", async generateViralAiWrite() { return "展示杯盖开合"; },
      async generatePlan() { return { schemaVersion: "viral-video-plan-v1", batchTitle: "随行杯演示", items: [{
        slotIndex: 0, scriptType: "demo", title: "开合", storyboardSummary: "近景", videoPrompt: "{{IMAGE_1}} 开合",
        postCopy: { title: "开合", description: "随行杯", hashtags: ["#杯子"] } }] }; } } };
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
  const hookQueries = [];
  page.on("pageerror", err => errors.push(err.message));
  await page.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname === "/api/viral-video/hooks" && req.method() === "GET") hookQueries.push(url.search);
    const service = url.pathname.endsWith("/ai-write") ? writer : app;
    return fulfillApi(service, route);
  });
  await mockMixkitMedia(page, clip);
  const btn = name => page.getByRole("button", { name, exact: true });
  const tab = name => page.getByRole("tab", { name, exact: true });
  const choose = async (label, name) => {
    await page.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  const videoPath = "/create/viral-video";
  const nav = href => page.locator('[aria-label=主导航] a[href="' + href + '"]').click();
  const tool = () => page.getByRole("navigation", { name: "创作功能" }).getByRole("link", { name: "爆款视频" }).click();
  const settingsSelect = async model => {
    await page.getByLabel("默认视频模型", { exact: true }).click();
    await page.getByRole("option", { name: "离线 · " + model, exact: true }).click();
    await btn("保存偏好").click();
    await page.getByRole("status").filter({ hasText: "偏好设置已保存" }).waitFor();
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
  assert.equal(await page.getByLabel("商品原图列表").getByRole("group").count(), 0);
  await upload.setInputFiles(["正面.png", "背面.png"].map(name => ({ name, mimeType: "image/png", buffer: png })));
  await btn("AI 帮写").click();
  await page.waitForFunction(() => document.querySelector("#vv-selling")?.value === "展示杯盖开合");
  await selling.fill("手动补充动态展示");
  await btn("撤销帮写").click();
  assert.equal(await selling.inputValue(), "");
  await selling.fill("重点展示杯盖");
  const thumbs = page.getByLabel("商品原图列表").getByRole("group");
  await thumbs.last().dragTo(thumbs.first());
  assert.equal(await thumbs.first().locator("img").getAttribute("alt"), "背面.png");
  await btn("移除 正面.png").click();
  await btn("林青").waitFor();
  assert.ok(await page.getByLabel("出镜达人列表").getByRole("article").filter({ visible: true }).count() >= 4);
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
  const grid = page.getByLabel("钩子列表");
  const chinese = grid.getByText("中文开场", { exact: true });
  const japanese = grid.getByText("日语开场", { exact: true });
  await chinese.waitFor();
  await japanese.waitFor();
  await choose("目标市场", "韩国");
  assert.equal(await page.getByLabel("视频语言").innerText(), "韩语");
  await choose("目标市场", "日本");
  assert.equal(await page.getByLabel("视频语言").innerText(), "日语");
  await choose("视频语言", "纯音乐无口播");
  await choose("目标市场", "韩国");
  assert.equal(await page.getByLabel("视频语言").innerText(), "纯音乐无口播");
  assert.ok(await chinese.isVisible());
  assert.ok(await japanese.isVisible());
  assert.deepEqual([...new Set(hookQueries)], ["?category=all"]);
  await page.getByRole("button", { name: /^带货短剧/ }).click();
  await page.getByRole("checkbox", { name: "霸总反转", exact: true }).check();
  for (let i = 0; i < 4; i++) await btn("增加霸总反转").click();
  assert.ok(await page.getByLabel("产品演示", { exact: true }).isDisabled());
  assert.ok(await btn("增加霸总反转").isDisabled());
  await page.getByText("单次最多生成 5 条视频").waitFor();
  async function checkViewTabs(selected, other) {
    const active = tab(selected);
    assert.equal(await active.getAttribute("aria-selected"), "true");
    assert.equal(await tab(other).getAttribute("aria-selected"), "false");
    const element = await active.elementHandle();
    for (const [hover, background] of [[false, "rgb(24, 24, 27)"], [true, "rgb(39, 39, 42)"]]) {
      if (hover) await active.hover();
      else await page.mouse.move(0, 0);
      await page.waitForFunction(([button, expected]) => {
        const style = getComputedStyle(button);
        return style.color === "rgb(255, 255, 255)" && style.backgroundColor === expected;
      }, [element, background]);
    }
    assert.deepEqual(await tab(other).evaluate(button => {
      const style = getComputedStyle(button);
      return [style.color, style.backgroundColor];
    }), ["rgb(82, 82, 91)", "rgba(0, 0, 0, 0)"]);
  }
  await tab("当前结果").click();
  await checkViewTabs("当前结果", "开头钩子库");
  await page.getByText("提交后可在这里查看批次进度。", { exact: true }).waitFor();
  assert.equal(await page.getByLabel("视频生成指引").getByRole("listitem").count(), 3);
  await btn("选择开头钩子").click();
  await checkViewTabs("开头钩子库", "当前结果");
  await page.getByLabel("钩子列表").getByRole("article").last().waitFor();
  await checkPressedHover(page.getByLabel("钩子分类").getByRole("button", { pressed: true }), activePillColors);
  assert.ok(await japanese.isVisible());
  const sources = await grid.locator("video").evaluateAll(videos => videos.map(video => video.src));
  for (const { externalVideoUrl } of builtinHooks) {
    assert.ok(sources.includes(externalVideoUrl));
  }
  for (const [index, { externalCoverUrl }] of builtinHooks.slice(0, 2).entries()) {
    const size = await grid.locator(`video[poster="${externalCoverUrl}"]`).evaluate(async video => {
      const image = new Image();
      image.src = video.poster;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    });
    assert.deepEqual(size, index === 1 ? [320, 180] : [180, 320]);
  }
  const cardSizes = await grid.getByRole("article").evaluateAll(cards => cards.map(card => {
    const cover = card.querySelector('button[aria-label^="预览"]').getBoundingClientRect();
    return { coverHeight: cover.height, ratio: cover.width / cover.height, cardHeight: card.getBoundingClientRect().height };
  }));
  for (const size of cardSizes) {
    assert.ok(size.ratio > 0.50 && size.ratio < 0.62, JSON.stringify(size));
    assert.ok(Math.abs(size.coverHeight - cardSizes[0].coverHeight) <= 1, JSON.stringify(size));
    assert.ok(size.cardHeight < 520, JSON.stringify(size));
  }
  const gaps = await grid.evaluate(grid => {
    const cards = Array.from(grid.children, card => card.getBoundingClientRect());
    const library = grid.closest('section[aria-label="开头钩子库"]');
    const right = grid.getBoundingClientRect().right;
    const firstRow = cards.filter(card => Math.abs(card.top - cards[0].top) < 2);
    return [
      right - firstRow.at(-1).right,
      library.getBoundingClientRect().right - right,
      right - library.querySelector('header button:not([role="switch"])').getBoundingClientRect().right,
    ];
  });
  assert.ok(gaps.every(gap => Math.abs(gap) <= 2), JSON.stringify(gaps));
  await page.getByLabel("钩子列表").getByRole("article").filter({ hasText: "本地上传开头" }).getByRole("button", { name: "使用此开头" }).click();
  await page.getByText(/所选钩子需要公网 HTTPS 直链/).waitFor();
  assert.ok(await btn("生成 5 条爆款视频（10s）").isDisabled());
  await grid.getByRole("article").filter({ hasText: builtin.name }).getByRole("button", { name: "使用此开头" }).click();
  await nav("/products"); await nav("/create/suite"); await tool();
  await page.reload();
  await page.getByRole("button", { name: "生成 5 条爆款视频（10s）" }).waitFor();
  assert.equal(await selling.inputValue(), "重点展示杯盖");
  assert.equal(await btn("林青").getAttribute("aria-pressed"), "true");
  await btn("替换").waitFor();
  await page.waitForFunction(() => document.querySelector('[aria-label="商品原图列表"] img')?.naturalWidth > 0);
  await nav("/settings"); await page.getByRole("tab", { name: "偏好设置" }).click();
  await settingsSelect(seed);
  await nav("/create/suite"); await tool();
  await btn("1080p").click();
  assert.equal(await btn("1080p").getAttribute("aria-pressed"), "true");
  assert.equal(await page.getByLabel("平台与比例").innerText(), "抖音 · 9:16");
  await page.getByText(/当前视频模型需要公网 HTTPS 直链/).waitFor();
  assert.ok(await btn("生成 5 条爆款视频（10s）").isDisabled());
  await nav("/settings"); await page.getByRole("tab", { name: "偏好设置" }).click(); await settingsSelect(mini);
  await nav("/create/suite"); await tool();
  await page.getByRole("checkbox", { name: "霸总反转", exact: true }).uncheck();
  await page.getByLabel("产品演示", { exact: true }).check();
  await page.getByLabel("参考开头钩子").getByRole("button", { name: "移除" }).click();
  await btn("林青").click();
  await choose("平台与比例", "抖音 · 9:16");
  const warning = page.getByRole("status").filter({ hasText: "引用的开头含口播" });
  assert.equal(await warning.count(), 0);
  await grid.getByRole("article").filter({ hasText: "日语开场" }).getByRole("button", { name: "使用此开头" }).click();
  await warning.waitFor();
  await choose("视频语言", "日语");
  await warning.waitFor({ state: "hidden" });
  await choose("视频语言", "纯音乐无口播");
  await warning.waitFor();
  assert.ok(await btn("生成 1 条爆款视频（10s）").isEnabled());
  await btn("生成 1 条爆款视频（10s）").click();
  await page.waitForURL(/\/create\/viral-video\/[0-9a-f-]+$/);
  await btn("原样重试").waitFor();
  assert.equal(await btn("同步上游结果").count(), 0);
  const failedId = new URL(page.url()).pathname.split("/").at(-1);
  await btn("＋ 新建").click();
  await tab("当前结果").click();
  const guide = page.getByRole("region", { name: "视频生成指引" }).locator("ol");
  assert.equal(await guide.evaluate(el => getComputedStyle(el).listStyleType), "decimal");
  await btn("生成记录").click();
  const record = page.locator(`[data-history-item="${failedId}"]`);
  await record.getByText("失败", { exact: true }).click();
  const retryFailed = btn("一键重试失败视频（1 条）");
  await retryFailed.waitFor();
  await btn("原样重试").click();
  await btn("同步上游结果").waitFor();
  assert.ok(await btn("原样重试").isVisible());
  ready = true;
  const batchAccepted = page.waitForResponse(res => res.url().endsWith("/retry-failed"));
  await retryFailed.click();
  assert.equal((await batchAccepted).status(), 202);
  await page.getByText("已完成 1 / 1 条").waitFor();
  assert.equal(submitAttempts, 3);
  await btn("生成记录").click();
  await record.getByText("完成", { exact: true }).click();
  assert.equal(await retryFailed.count(), 0);

  // Simulate a later failed render to keep exercising upstream synchronization.
  ready = false;
  const [task] = await viralVideoRepository.listTasks(failedId);
  const regenerate = await app.request("POST", `/api/viral-video/${failedId}/tasks/${task.id}/regenerate`, { body: { videoPrompt: "开合" } });
  assert.equal(regenerate.status, 202);
  await page.reload();
  await btn("同步上游结果").waitFor();
  ready = true;
  const accepted = page.waitForResponse(res => res.request().method() === "POST" && res.url().endsWith("/sync"));
  await btn("同步上游结果").click();
  assert.equal((await accepted).status(), 202);
  await page.getByText("已完成 1 / 1 条").waitFor();
  assert.equal(submitAttempts, 4);
  const singleCard = page.getByLabel("视频结果列表").getByRole("article");
  assert.equal(await singleCard.count(), 1);
  const media = singleCard.getByLabel("成片画面");
  assert.equal(await media.evaluate(el => el.style.aspectRatio), "9 / 16");
  assert.ok((await media.boundingBox()).height <= 422);
  assert.ok((await singleCard.boundingBox()).width <= 340);
  const cardFooter = await singleCard.locator("footer").boundingBox();
  const copySummary = await singleCard.getByLabel("社媒文案摘要").boundingBox();
  assert.ok(copySummary.y >= 0 && cardFooter.y + cardFooter.height <= page.viewportSize().height,
    JSON.stringify({ copySummary, cardFooter }));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForFunction(() => document.querySelector('[aria-label="成片画面"] video')?.videoWidth > 0);
  const video = media.locator("video");
  await video.evaluate(el => el.play());
  await page.waitForFunction(() => document.querySelector('[aria-label="成片画面"] video')?.currentTime > 0);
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
  await tab("开头钩子库").click();
  await page.getByLabel("钩子列表").getByRole("button", { name: /^预览/ }).first().waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
});

test("1440×900 爆款视频访客预览、登录认领、出镜达人、钩子抽屉与成片播放", async t => {
  const roles = await createRoleSessions();
  const prompts = new MemoryPromptRepository();
  for (const key of ["script-plan", "rule-demo"]) {
    const path = "prompt/normalized/viral-video-" + key + ".md";
    const [row] = await prompts.importRecords([parseNormalizedPromptMarkdown(await readFile(path, "utf8"), path)]);
    await prompts.publishVersion(row.templateVersionId);
  }
  const clip = await readFile(new URL("./fixtures/viral-video-vertical.mp4", import.meta.url));
  // Authenticated requests resolve the account's vision client instead of the offline actor's llmClient.
  t.mock.method(DashScopeLlmClient.prototype, "generatePlan", async () => ({
    schemaVersion: "viral-video-plan-v1", batchTitle: "随行杯演示", items: [{
      slotIndex: 0, scriptType: "demo", title: "杯盖特写", storyboardSummary: "展示杯盖开合",
      videoPrompt: "{{IMAGE_1}} 展示杯盖开合", postCopy: { title: "随行杯", description: "轻便", hashtags: ["#随行杯"] },
    }],
  }));
  const { page, url, calls } = await fixture(t, {
    storage: new MemoryStorage(),
    authService: roles.service, viralVideoRepository: new MemoryViralVideoRepository(), promptRepository: prompts,
    modelSettings: new ModelSettings({ read: async () => ({
      channels: [{ id: "offline", name: "离线", apiKey: "fixture", baseUrl: "https://offline.invalid",
        models: [{ id: "vision", capability: "vision", protocol: "openai-chat" }, { id: "MiniMax-H3", capability: "video", protocol: "openai-videos" }] }],
      preferences: { vision: { channelId: "offline", modelId: "vision" }, video: { channelId: "offline", modelId: "MiniMax-H3" }, image: null },
    }) }),
    videoPollIntervalMs: 5, videoProvider: {
      submitTask: async () => ({ providerTaskId: "desktop", renderedPrompt: "展示杯盖", rawStatus: "submitted" }),
      queryTask: async () => ({ status: "completed" }),
      downloadVideo: async () => ({ bytes: clip, mimeType: "video/mp4" }),
    },
  }, "node_modules/.vite-viral-desktop");
  const watch = watchDesktop(page);
  const check = async (state, ...controls) => {
    if (process.env.VIDEO_SCREENSHOTS) await page.screenshot({ path: process.env.VIDEO_SCREENSHOTS + "/" + state + ".png" });
    await watch.check(state, ...controls);
  };
  const button = name => page.getByRole("button", { name, exact: true });
  const path = new URL("/create/viral-video", url).href;
  const submit = button("生成 1 条爆款视频（10s）");
  const privateRequests = [];
  page.on("request", request => {
    const { pathname, searchParams } = new URL(request.url());
    if (pathname.startsWith("/api/viral-video/hooks") || searchParams.get("scope") === "mine") privateRequests.push(pathname);
  });
  await mockMixkitMedia(page, clip);
  await page.goto(path);
  const creator = button("陈默");
  await creator.locator("img").evaluate(image => image.decode());
  await creator.scrollIntoViewIfNeeded();
  await check("guest", creator, button("我的达人"), page.getByText("登录后查看开头钩子库"));
  await creator.click();
  await button("我的达人").click();
  await page.getByText("登录后查看我的达人").waitFor();
  await page.getByRole("tab", { name: "当前结果" }).click();
  await page.getByRole("tab", { name: "开头钩子库" }).click();
  await page.getByText("登录后查看开头钩子库").waitFor();
  await page.getByLabel(/商品卖点 & 视频要求/).fill("轻便随行杯");
  await page.getByLabel("上传商品原图").setInputFiles("apps/web/public/assets/gan65-product.jpg");
  await page.getByAltText("gan65-product.jpg").waitFor();
  await page.getByRole("checkbox", { name: "产品演示" }).check();
  await page.reload();
  await page.getByAltText("gan65-product.jpg").evaluate(image => image.decode());
  await submit.click();
  await page.waitForURL(new URL("/login?next=%2Fcreate%2Fviral-video&reason=action", url).href);
  assert.deepEqual(privateRequests, []);
  assert.ok(calls.some(call => {
    const params = new URLSearchParams(call.query);
    return call.path === "/api/viral-video/creators" && params.get("scope") === "system" && params.get("market") === "china";
  }));
  await page.locator('[name="username"]').fill("reader");
  await page.locator('[name="password"]').fill("fixture-password");
  await page.locator('[name="captchaCode"]').fill("AB2Z");
  await button("登录工作台").click();
  await page.waitForURL(path);
  await page.getByAltText("gan65-product.jpg").evaluate(image => image.decode());
  await page.getByText("768P · 原生音画同步").waitFor();
  assert.equal(await creator.getAttribute("aria-pressed"), "true");
  assert.equal(await button("管理预设").count(), 0);
  assert.equal(await page.getByLabel(/商品卖点 & 视频要求/).inputValue(), "轻便随行杯");
  assert.equal(calls.filter(call => call.method === "POST" && call.path.startsWith("/api/viral-video")).length, 0);
  const grid = page.getByLabel("钩子列表");
  for (const hook of builtinHooks) await grid.getByText(hook.name, { exact: true }).waitFor();
  const panel = page.getByRole("region", { name: "开头钩子库" });
  assert.equal(await panel.getByText(/钩子语言|口播模式|适用品类|跟随语言设置|清空筛选|无口播钩子适用于所有语言/).count(), 0);
  assert.equal(await grid.getByRole("article").count(), 18);
  assert.equal(await grid.getByText("无口播", { exact: true }).count(), 18);
  assert.equal(await grid.getByText("出镜口播", { exact: true }).count(), 0);
  await check("config", submit, page.getByRole("combobox", { name: "目标市场" }), button("＋ 管理/新增钩子"));
  await button("查看全部出镜达人").click();
  const dialog = page.getByRole("dialog");
  await check("creators", dialog.getByRole("button", { name: "陈默" }), button("关闭"));
  await button("关闭").click();
  await button("＋ 管理/新增钩子").click();
  await check("hooks", dialog.getByLabel("名称", { exact: true }), button("保存钩子"));
  await button("关闭").click();
  await button("清除选中").click();
  await submit.click();
  await page.getByText("已完成 1 / 1 条").waitFor();
  await check("result", button("刷新状态"), button("播放预览"), button("查看发布文案"));
  await button("播放预览").click();
  const player = dialog.locator("video");
  await page.waitForFunction(() => document.querySelector('[aria-label="视频播放器"] video')?.readyState >= 2);
  const editor = dialog.getByLabel("最终视频提示词");
  await check("player", editor, button("关闭预览"), button("按修改生成新版本（v2）"));
  const seek = await player.evaluate(async video => {
    video.pause();
    const target = video.duration / 2;
    const done = new Promise(resolve => video.addEventListener("seeked", resolve, { once: true }));
    video.currentTime = target;
    await done;
    return video.controls && target > 0 && Math.abs(video.currentTime - target) < 0.1;
  });
  assert.ok(seek);
  assert.ok(calls.some(call => call.status === 206 && call.path.startsWith("/api/viral-video/")));
  for (const version of [2, 3]) {
    const prompt = "{{IMAGE_1}} 展示杯盖开合，切换机位 " + version;
    await editor.fill(prompt);
    await button("按修改生成新版本（v" + version + "）").click();
    await dialog.getByRole("button", { name: "v" + version, pressed: true, exact: true }).waitFor();
    assert.equal(await editor.inputValue(), prompt);
  }
  await dialog.getByRole("button", { name: "v1", exact: true }).click();
  await dialog.getByRole("button", { name: "v1", pressed: true, exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "{{IMAGE_1}} 展示杯盖开合");
  watch.stop();
});
