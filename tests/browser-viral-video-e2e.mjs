import { forwardApi } from "./offline-http.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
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
import { builtinHooks } from "@picagent/core/viral-video/hook-seeds";
import { hookMediaStorage } from "./viral-hook-media-fixture.mjs";
import { emptyProductCardFields } from "@picagent/shared/product-card";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { readZipEntries } from "@picagent/core/zip";

async function recordClip(page) {
  return Buffer.from(
    await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 96;
      const context = canvas.getContext("2d");
      const stream = canvas.captureStream(10);
      const recorder = new MediaRecorder(stream, { mimeType: "video/mp4;codecs=vp9" });
      const chunks = [];
      recorder.ondataavailable = (event) => chunks.push(event.data);
      const finished = new Promise((resolve) => {
        recorder.onstop = resolve;
      });
      recorder.start();
      context.fillRect(0, 0, 64, 96);
      await new Promise((resolve) => setTimeout(resolve, 200));
      context.clearRect(0, 0, 64, 96);
      recorder.stop();
      await finished;
      stream.getTracks().forEach((track) => track.stop());
      return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
    }),
  );
}

test("从商品卡到爆款视频成片、改词对比、下载与删除批次", async (t) => {
  const id = randomUUID(),
    time = new Date().toISOString();
  const productCardRepository = new MemoryProductCardRepository();
  await productCardRepository.create({
    id,
    fields: { ...emptyProductCardFields(), name: "随行杯" },
    status: "published",
    revision: 1,
    images: [],
    sourceSessionId: null,
    createdAt: time,
    updatedAt: time,
  });
  const prompts = new MemoryPromptRepository();
  for (const key of ["ai-write", "creator-prompt", "script-plan", "rule-demo", "rule-ceo_drama"]) {
    const file = "prompt/normalized/viral-video-" + key + ".md";
    const [row] = await prompts.importRecords([
      parseNormalizedPromptMarkdown(await readFile(file, "utf8"), file),
    ]);
    await prompts.publishVersion(row.templateVersionId);
  }
  const png = await sharp({ create: { width: 320, height: 400, channels: 3, background: "teal" } })
    .png()
    .toBuffer();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ permissions: ["clipboard-read", "clipboard-write"] });
  page.setDefaultTimeout(12000);
  const clip = await recordClip(page);
  // Exercise the in-memory original-image fallback for the whole generation flow.
  await page.addInitScript(() => Object.defineProperty(window, "indexedDB", { value: undefined }));
  let healthAvailable = false;
  const scriptGate = Promise.withResolvers();
  t.after(() => scriptGate.resolve());
  let scripts = 0,
    submits = 0,
    imageCalls = 0;
  const deps = {
    repository: new MemorySuiteRepository(),
    productCardRepository,
    promptRepository: prompts,
    viralVideoRepository: new MemoryViralVideoRepository(),
    storage: await hookMediaStorage(clip, true),
    provider: {
      async edit() {
        imageCalls++;
        return { bytes: png, mimeType: "image/png" };
      },
    },
    llmClient: {
      isFake: true,
      model: "mock",
      provider: "offline",
      async generateViralAiWrite() {
        return "展示杯盖开合";
      },
      async generatePlan(req) {
        if (req.flow === "viral-video-creator") return { prompt: "portrait", summary: "圆眼镜达人" };
        if (++scripts === 1) {
          await scriptGate.promise;
          return {};
        }
        return {
          schemaVersion: "viral-video-plan-v1",
          batchTitle: "随行杯演示",
          items: ["demo", "ceo_drama"].map((scriptType, slotIndex) => ({
            scriptType,
            slotIndex,
            title: ["开合演示", "剧情反转"][slotIndex],
            storyboardSummary: "展示杯盖",
            videoPrompt: "{{IMAGE_1}} 开合 " + slotIndex,
            postCopy: { title: "开合", description: "看杯盖", hashtags: ["#杯子"] },
          })),
        };
      },
    },
  };
  const settings = {
    channels: [
      {
        id: "offline",
        name: "离线渠道",
        baseUrl: "http://127.0.0.1:1",
        apiKey: "offline-only",
        models: [
          { id: "vision", capability: "vision", protocol: "openai-chat" },
          { id: "MiniMax-H3", capability: "video", protocol: "openai-videos" },
        ],
      },
    ],
    preferences: {
      image: null,
      video: { channelId: "offline", modelId: "MiniMax-H3" },
      vision: { channelId: "offline", modelId: "vision" },
    },
  };
  const writer = createSuiteStudioApp(deps);
  const submittedVideos = [];
  const app = createSuiteStudioApp({
    ...deps,
    modelSettings: new ModelSettings({ read: async () => settings }),
    videoPollIntervalMs: 450,
    videoProvider: {
      async submitTask(req) {
        submittedVideos.push(req.videos);
        return { providerTaskId: String(++submits), rawStatus: "queued", renderedPrompt: req.prompt };
      },
      async queryTask({ providerTaskId }) {
        if (Number(providerTaskId) > 4) return { status: "pending" };
        return providerTaskId === "2"
          ? { status: "failed", errorMessage: "参考素材格式错误" }
          : { status: "completed" };
      },
      async downloadVideo() {
        return { bytes: clip, mimeType: "video/mp4" };
      },
    },
  });
  t.after(async () => {
    await app.dispose();
    await writer.dispose();
  });
  const requests = [];
  let pendingDelete = null;
  const vite = await createServer({
    cacheDir: "node_modules/.vite-viral-e2e",
    server: { host: "127.0.0.1", port: 0 },
    plugins: [
      {
        name: "offline-api",
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            if (!req.url.startsWith("/api/")) return next();
            try {
              requests.push(req.method + " " + req.url);
              if (pendingDelete && req.method === "DELETE" && req.url === pendingDelete.url) {
                pendingDelete.started();
                await pendingDelete.release;
                pendingDelete = null;
              }
              if (req.url === "/api/health" && !healthAvailable) {
                res.writeHead(503, { "content-type": "application/json" });
                res.end(JSON.stringify({ error: { message: "暂时不可用" } }));
                return;
              }
              const service = /\/(ai-write|creators\/generate)$/.test(req.url) ? writer : app;
              await forwardApi(service, req, res);
            } catch (err) {
              next(err);
            }
          });
        },
      },
    ],
  });
  await vite.listen();
  t.after(() => vite.close());
  const origin = new URL(vite.resolvedUrls.local[0]).origin;
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const tab = (name, scope = page) => scope.getByRole("tab", { name, exact: true });
  const btn = (name, scope = page) => scope.getByRole("button", { name, exact: true });
  await page.goto(origin + "/products");
  await page
    .locator('[data-product-card-id="' + id + '"]')
    .getByRole("button", { name: "生成爆款视频" })
    .click();
  await btn("重新检查存储").waitFor();
  healthAvailable = true;
  await btn("重新检查存储").click();
  const healthReads = () => requests.filter((r) => r === "GET /api/health").length;
  await btn("重新检查存储").waitFor({ state: "hidden" });
  await page
    .getByLabel("上传商品原图")
    .setInputFiles({ name: "实拍.png", mimeType: "image/png", buffer: png });
  await btn("AI 帮写").click();
  await btn("撤销帮写").waitFor();
  assert.equal(await page.getByRole("textbox", { name: /视频要求/ }).inputValue(), "展示杯盖开合");
  await btn("撤销帮写").click();
  assert.equal(await page.getByRole("textbox", { name: /视频要求/ }).inputValue(), "");
  assert.equal(await tab("开头钩子库").getAttribute("aria-selected"), "true");
  await tab("开头钩子库").click();
  await btn("使用此开头").first().click();
  await btn("AI 生成达人").click();
  await page.getByLabel("外貌细节").fill("圆眼镜");
  await btn("AI 生成达人").last().click();
  await btn("圆眼镜达人").waitFor();
  assert.equal(await btn("圆眼镜达人").getAttribute("aria-pressed"), "true");
  await page.getByLabel("产品演示", { exact: true }).check();
  await page.getByRole("button", { name: /^带货短剧/ }).click();
  await page.getByLabel("霸总反转", { exact: true }).check();
  const initialHealthReads = healthReads();
  await btn("生成 2 条爆款视频（10s）").click();
  await page.waitForURL(/\/viral-video\/[a-f0-9-]+$/);
  const suiteId = new URL(page.url()).pathname.split("/").pop();
  assert.equal(await tab("当前结果").getAttribute("aria-selected"), "true");
  await page.getByText("正在规划第 2 条分镜…").waitFor();
  assert.equal(await page.getByText(/^正在规划第 \d+ 条分镜…$/).count(), 2);
  assert.ok(await btn("打包下载 ZIP").isDisabled());
  scriptGate.resolve();
  await btn("重试编剧规划").click();
  await page.getByText("部分失败", { exact: true }).waitFor();
  assert.equal(submittedVideos.length, 2);
  for (const urls of submittedVideos) {
    assert.equal(urls.length, 1);
    assert.equal(decodeURIComponent(urls[0]), "https://public-storage.test/media/" + builtinHooks[0].videoObjectKey);
  }
  await page.getByText(/生成失败 · 参考素材格式错误/).waitFor();
  const modal = page.getByRole("dialog", { name: "视频预览与改词" });
  const failedCard = page.getByLabel("视频结果列表").getByRole("article").filter({ has: btn("原样重试") });
  await btn("查看发布文案", failedCard).click();
  const empty = modal.getByRole("region", { name: "视频播放器" });
  await empty.getByText("视频生成失败", { exact: true }).waitFor();
  await empty.getByText("参考素材格式错误", { exact: true }).waitFor();
  assert.equal(await empty.getByText("等待成片").count(), 0);
  await btn("关闭预览", modal).click();
  await btn("原样重试").click();
  await page.getByText("已完成 2 / 2 条").waitFor();
  const card = page.getByLabel("视频结果列表").getByRole("article").first();
  await btn("查看发布文案", card).click();
  assert.deepEqual(await modal.getByRole("heading", { level: 3 }).allTextContents(), ["标题", "正文描述", "#话题标签"]);
  assert.deepEqual(await modal.getByRole("group", { name: "话题标签列表" }).locator("span").allTextContents(), ["#杯子"]);
  const copyAll = btn("一键复制完整发布文案", modal);
  async function copyColors() {
    return copyAll.evaluate(async el => {
      await Promise.all(el.getAnimations().map(animation => animation.finished));
      const { color, backgroundColor } = getComputedStyle(el);
      return [color, backgroundColor];
    });
  }
  await page.mouse.move(0, 0);
  assert.deepEqual(await copyColors(), ["rgb(255, 255, 255)", "rgb(24, 24, 27)"]);
  await copyAll.hover();
  assert.deepEqual(await copyColors(), ["rgb(255, 255, 255)", "rgb(39, 39, 42)"]);
  await btn("复制标题", modal).click();
  await modal.getByText("已复制标题", { exact: true }).waitFor();
  await btn("一键复制完整发布文案", modal).click();
  await modal.getByText("已复制完整发布文案").waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "开合\n\n看杯盖\n\n#杯子");
  await btn("下一条", modal).click();
  await modal.getByRole("heading", { name: "2 · 剧情反转" }).waitFor();
  await page.keyboard.press("ArrowLeft");
  await modal.getByRole("heading", { name: "1 · 开合演示" }).waitFor();
  await tab("生成参数快照", modal).click();
  await modal.getByText("随行杯 · v1").waitFor();
  await modal.getByText("离线渠道").waitFor();
  await modal.getByRole("img", { name: "圆眼镜达人" }).evaluate((img) => img.decode());
  await page.keyboard.press("Escape");
  await btn("改提示词重出", card).click();
  const editor = modal.getByLabel("最终视频提示词");
  assert.ok(await editor.evaluate((el) => el === document.activeElement));
  const originalPrompt = await editor.inputValue();
  assert.ok(originalPrompt.startsWith("{{IMAGE_1}} 开合 0"));
  assert.ok(originalPrompt.includes("{{VIDEO_1}}"));
  await editor.press("ArrowRight");
  await editor.fill("{{IMAGE_1}} 拉近镜头");
  await btn("按修改生成新版本（v2）", modal).click();
  await modal.getByRole("button", { name: /v2 · 生成中/ }).waitFor();
  await modal.locator("button[aria-pressed=true]").filter({ hasText: /^v2$/ }).waitFor();
  assert.equal(await editor.inputValue(), "{{IMAGE_1}} 拉近镜头");
  const newUrl = await modal.locator("video").getAttribute("src");
  await btn("v1", modal).click();
  await modal.locator("button[aria-pressed=true]").filter({ hasText: /^v1$/ }).waitFor();
  assert.notEqual(await modal.locator("video").getAttribute("src"), newUrl);
  assert.equal(await editor.inputValue(), originalPrompt);
  await page.waitForFunction(() => document.querySelector('[aria-label="视频播放器"] video')?.videoWidth > 0);
  await page.keyboard.press("Escape");
  async function download(link) {
    const [result] = await Promise.all([page.waitForEvent("download"), link.click()]);
    return readFile(await result.path());
  }
  const mp4 = card.getByRole("link", { name: "下载 MP4" });
  assert.match(await mp4.getAttribute("href"), /\?download=1$/);
  assert.deepEqual(await download(mp4), clip);
  const zip = readZipEntries(await download(page.getByRole("link", { name: "打包下载 ZIP" })));
  assert.ok(zip.has("post-copy.txt"));
  const videos = [...zip.keys()].filter((name) => name.endsWith(".mp4"));
  assert.equal(videos.length, 2);
  for (const name of videos) assert.deepEqual(zip.get(name), clip);
  assert.equal(JSON.parse(zip.get("manifest.json")).tasks[0].versions.length, 2);
  const reads = () => requests.filter((r) => r === "GET /api/viral-video/" + suiteId).length;
  const settledReads = reads();
  await delay(3700);
  assert.equal(reads(), settledReads);
  const manualRefresh = page.waitForResponse(response => response.url().endsWith("/api/viral-video/" + suiteId));
  await btn("刷新状态").click();
  assert.equal((await manualRefresh).status(), 200);
  assert.equal(reads(), settledReads + 1);
  await btn("随行杯演示").click();
  await page.getByLabel("批次名称").fill("重命名随行杯");
  await btn("保存").click();
  await btn("重命名随行杯").waitFor();
  // Switch away from another batch while it is actively rendering.
  await btn("生成 2 条爆款视频（10s）").click();
  await page.waitForURL(
    (url) => !url.pathname.endsWith(suiteId) && /\/viral-video\/[a-f0-9-]+$/.test(url.pathname),
  );
  const secondId = new URL(page.url()).pathname.split("/").pop();
  await page.getByText(/正在渲染视频（已完成/).waitFor();
  const secondReads = () => requests.filter((r) => r === "GET /api/viral-video/" + secondId).length;
  // Chromium headless keeps tabs visible. Exercise Query's visibility listener explicitly.
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const hiddenReads = secondReads();
  await delay(3700);
  assert.equal(secondReads(), hiddenReads);
  const resumed = page.waitForResponse(response => response.url().endsWith("/api/viral-video/" + secondId));
  await page.evaluate(() => {
    delete document.visibilityState;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  assert.equal((await resumed).status(), 200);
  assert.equal(secondReads(), hiddenReads + 1);
  await tab("开头钩子库").click();
  await btn("生成记录").click();
  await page.getByRole("button", { name: /重命名随行杯/ }).click();
  await btn("重命名随行杯").waitFor();
  assert.equal(await tab("当前结果").getAttribute("aria-selected"), "true");
  const beforeLeaving = secondReads();
  await delay(3700);
  assert.equal(secondReads(), beforeLeaving);
  assert.equal(healthReads(), initialHealthReads);
  await page.getByRole("textbox", { name: /视频要求/ }).fill("未提交草稿卖点保留");
  page.once("dialog", (dialog) => dialog.accept());
  await btn("删除批次").click();
  await page.waitForURL(origin + "/create/viral-video");
  assert.equal(await tab("开头钩子库").getAttribute("aria-selected"), "true");
  assert.equal(await page.getByRole("textbox", { name: /视频要求/ }).inputValue(), "未提交草稿卖点保留");
  assert.equal(await page.getByLabel("商品原图列表").getByRole("img").count(), 1);
  await btn("生成记录").click();
  await page.locator('[data-history-item="' + secondId + '"]').waitFor();
  assert.equal(await page.locator('[data-history-item="' + suiteId + '"]').count(), 0);
  assert.equal((await app.request("GET", "/api/viral-video/" + suiteId)).status, 404);
  // Navigating away before DELETE finishes must still clear the deleted suiteId pointer and keep uncommitted draft.
  await page.locator('[data-history-item="' + secondId + '"]').click();
  await page.waitForURL(origin + "/create/viral-video/" + secondId);
  await page.getByText(/正在渲染视频（已完成/).waitFor();
  let startDelete, releaseDelete;
  const deleteStarted = new Promise((resolve) => {
    startDelete = resolve;
  });
  pendingDelete = {
    url: "/api/suites/" + secondId,
    started: startDelete,
    release: new Promise((resolve) => {
      releaseDelete = resolve;
    }),
  };
  page.once("dialog", (dialog) => dialog.accept());
  await btn("删除批次").click();
  await deleteStarted;
  await page.getByRole("link", { name: "商品库" }).click();
  await page.waitForURL(origin + "/products");
  const readsBeforeRelease = secondReads();
  releaseDelete();
  await page.waitForFunction(() => {
    const raw = localStorage.getItem("picagent:viral-video:v1:offline");
    return Boolean(raw) && !JSON.parse(raw).suiteId;
  });
  await page.getByRole("link", { name: "创建" }).click();
  await page.getByRole("link", { name: "爆款视频" }).click();
  await page.waitForURL(origin + "/create/viral-video");
  assert.equal(await tab("开头钩子库").getAttribute("aria-selected"), "true");
  assert.equal(await page.getByRole("textbox", { name: /视频要求/ }).inputValue(), "未提交草稿卖点保留");
  assert.equal(await page.getByLabel("商品原图列表").getByRole("img").count(), 1);
  assert.equal(secondReads(), readsBeforeRelease);
  await btn("＋ 新建").click();
  assert.equal(await page.getByRole("textbox", { name: /视频要求/ }).inputValue(), "");
  assert.equal(await page.getByLabel("商品原图列表").getByRole("img").count(), 0);
  assert.equal(scripts, 3);
  assert.equal(submits, 6);
  assert.equal(imageCalls, 1);
  assert.deepEqual(errors, []);
});
