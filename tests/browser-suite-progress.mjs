import { injectApi } from "./offline-http.mjs";
// Run with: pnpm exec tsx --conditions=development --test tests/browser-suite-progress.mjs (offline, in-memory only)
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright";
import { createServer } from "./offline-vite.mjs";
import { createSuiteStudioApp } from "@picagent/api/app";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { MemoryCategoryPromptRepository } from "@picagent/core/repositories/memory-category-prompt-repository";
import { MemoryLibraryRepository } from "@picagent/core/repositories/memory-library-repository";
import { MemoryPlanRepository } from "@picagent/core/repositories/memory-plan-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryTaskRepository } from "@picagent/core/repositories/memory-task-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { DETAIL_CATEGORIES } from "@picagent/shared/suite-categories";

const PHOTO_PATH = "apps/web/public/assets/gan65-product.jpg";
const LAST_SUITE_STORAGE_KEY = "picagent:suite-studio:last-suite-id:offline";

async function offlineProgressFixture(t, { imageGate, copyGate, beforeCategory, providerEdit, imageRetryDelayMs = 0, interceptApi, missingSellingFacts = false } = {}) {
  const sample = await readFile(PHOTO_PATH);
  const prompts = new MemoryPromptRepository();
  const library = new MemoryLibraryRepository();
  for (const name of [
    "general-listing-copy.md",
    "general-structure-plan-groups.md",
    "general-category-prompt-groups.md",
  ]) {
    const [version] = await prompts.importRecords([
      parseNormalizedPromptMarkdown(await readFile(`prompt/normalized/${name}`, "utf8"), name),
    ]);
    await prompts.publishVersion(version.templateVersionId);
    library.addResource({
      id: version.templateVersionId,
      resourceVersionId: version.templateVersionId,
      templateVersionId: version.templateVersionId,
      title: version.name,
      stage: version.stage,
      summary: "离线测试模板",
      resourceType: "prompt_template",
      status: "published",
      createdAt: "2026-11-23T00:00:00Z",
      updatedAt: "2026-11-23T00:00:00Z",
      source: { versionNo: version.versionNo },
    });
  }
  const platforms = [
    {
      code: "amazon",
      name: "Amazon",
      marketScope: "overseas",
      mainImageBackground: "flexible",
      mainImageStrategy: "",
      galleryStrategy: "",
      textStrategy: "",
      modelStrategy: "",
      sourceNote: "",
      sortOrder: 1,
      listingCopyRules: {
        titleMaxLength: 150,
        maxBulletPoints: 5,
        supportsSearchTerms: true,
        itemHighlightsMaxLength: 125,
        searchTermsMaxBytes: 250,
        forbiddenWords: [],
      },
    },
  ];
  const calls = [];
  let imageCalls = 0;
  const app = createSuiteStudioApp({
    repository: new MemorySuiteRepository(),
    storage: new MemoryStorage(),
    promptRepository: prompts,
    libraryRepository: library,
    taskRepository: new MemoryTaskRepository(),
    planRepository: new MemoryPlanRepository(),
    categoryPromptRepository: new MemoryCategoryPromptRepository(),
    imageRetryDelayMs,
    platformRepository: {
      listEnabled: async () => platforms,
      find: async (code) => platforms.find((p) => p.code === code),
    },
    provider: {
      async edit() {
        imageCalls += 1;
        if (providerEdit) return providerEdit(imageCalls, { bytes: sample, mimeType: "image/jpeg" });
        if (imageGate) await imageGate;
        return { bytes: sample, mimeType: "image/jpeg" };
      },
    },
    llmClient: {
      provider: "fake",
      model: "offline",
      isFake: true,
      async generatePlan(input) {
        if (input.flow === "listing-copy") {
          if (copyGate) await copyGate;
          return {
            schemaVersion: "listing-copy-v1",
            title: "Insulated Travel Bottle",
            bulletPoints: ["Long-lasting insulation", "Leak-proof lid"],
            description: "Compact insulated travel bottle for daily commuting.",
            searchTerms: ["travel bottle", "insulated flask"],
            missingFacts: [],
          };
        }
        const id = input.inputImageIds[0];
        const groups = input.dynamicInput.category_groups
          ? JSON.parse(input.dynamicInput.category_groups)
          : { main: { count: 1 }, selling_points: { count: 1 }, lifestyle: { count: 0 }, other: { count: 0 } };
        const selected = JSON.parse(input.dynamicInput.selected_detail_categories);
        const missing = missingSellingFacts && selected.includes("feature_benefit");
        const counts = {
          feature_benefit: selected.includes("feature_benefit") ? groups.selling_points.count : 0,
          lifestyle_use: groups.lifestyle.count,
          comparison: groups.other.count,
        };
        return {
          schemaVersion: "suite-structure-plan-v2",
          status: missing ? "NEEDS_HUMAN_INPUT" : "READY_FOR_REVIEW",
          mainAllocation: {
            category: "main",
            count: groups.main.count,
            reason: "商品全貌",
            sourceImageIds: [id],
            factRefs: [],
            missingFacts: [],
          },
          detailImageCount: Object.values(counts).reduce((a, b) => a + b, 0),
          categoryAllocations: DETAIL_CATEGORIES.filter(([category]) => selected.includes(category)).map(([category]) => ({
            category,
            count: counts[category] ?? 0,
            requirement: "optional",
            reason: "展示商品",
            sourceImageIds: [id],
            factRefs: [],
            missingFacts: missing && category === "feature_benefit" ? ["缺少材质"] : [],
          })),
          globalStyleCard: { promptPrefix: "统一棚拍" },
        };
      },
      async generateCategoryPrompt(input) {
        await beforeCategory?.(input.categoryCode);
        return {
          schemaVersion: "suite-category-prompt-v1",
          category: input.categoryCode,
          items: Array.from({ length: input.requestedCount }, (_, i) => ({
            stableId: `${input.categoryCode}-${i}`,
            category: input.categoryCode,
            title: input.categoryCode === "main" ? "便携保温杯主图" : "长效保温卖点图",
            purpose: "展示商品",
            prompt: "展示商品实拍",
            sourceImageIds: input.inputImageIds,
            referenceImageIds: input.inputImageIds,
            factRefs: [],
            allowsTextOverlay: "no",
            textContent: [],
            aspectRatio: "1:1",
            suggestedParams: {},
          })),
        };
      },
    },
  });

  const vite = await createServer({
    cacheDir: "node_modules/.vite-browser-suite-progress",
    configFile: false,
    server: { host: "127.0.0.1", port: 0 },
    esbuild: { jsx: "automatic" },
    plugins: [
      {
        name: "offline-suite-progress-api",
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            const path = req.url ?? "/";
            if (!path.startsWith("/api/")) return next();
            try {
              const chunks = [];
              for await (const chunk of req) chunks.push(chunk);
              const buf = Buffer.concat(chunks);
              let response;
              if (path.includes("/preview/") || path.endsWith("/preview") || path.endsWith("/input-images")) {
                response = await injectApi(app, req, buf);
              } else {
                const body = buf.length ? JSON.parse(buf.toString()) : undefined;
                calls.push({ method: req.method, path, body });
                const execute = async () =>
                  path === "/api/model-settings"
                    ? { status: 200, body: { data: { channels: [], preferences: { image: null, vision: null, video: null } } } }
                    : injectApi(app, req, buf);
                response = interceptApi ? await interceptApi({ method: req.method, path, body, next: execute }) : await execute();
              }
              res.writeHead(
                response.status,
                response.raw ? response.headers : { "Content-Type": "application/json" },
              );
              res.end(response.raw ?? JSON.stringify(response.body));
            } catch (error) {
              res.writeHead(500);
              res.end(String(error));
            }
          });
        },
      },
    ],
  });
  await vite.listen();
  t.after(() => vite.close());
  const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(10000);
  const url = vite.resolvedUrls.local[0];
  await page.route("**/*", (route) =>
    route.request().url().startsWith(url) ? route.continue() : route.abort(),
  );
  return { app, calls, page, url, sample };
}

test("商品套图：切到生图画布再切回自动恢复记录、展示多阶段与并行文案进度、持续轮询至终态并支持新建重置", async (t) => {
  const imageGate = Promise.withResolvers();
  const copyGate = Promise.withResolvers();
  const { calls, page, url } = await offlineProgressFixture(t, {
    imageGate: imageGate.promise,
    copyGate: copyGate.promise,
  });
  try {
    await page.goto(url + "create/suite");
    await page.getByLabel("上传商品原图").setInputFiles(PHOTO_PATH);
    await page.waitForURL(/\/create\/suite\/[^/]+$/);
    const suiteId = new URL(page.url()).pathname.split("/").pop();
    const sellingPoints = "产品名称：便携保温杯\n核心卖点：长效保温";
    await page.getByLabel("商品卖点与生成要求").fill(sellingPoints);
    await page.getByRole("button", { name: "自定义配置", exact: true }).click();
    for (const [group, times] of [
      ["卖点图", 2],
      ["场景图", 2],
      ["其他", 1],
    ]) {
      for (let i = 0; i < times; i++) {
        await page.getByRole("button", { name: new RegExp(`^减少${group}`) }).click();
      }
    }
    await page.getByLabel("商品上架文案生成").check();
    await page.getByRole("button", { name: "一键生成套图与商品上架文案（2 张）", exact: true }).click();

    const batch = page.getByRole("region", { name: "生成批次" });
    await batch.locator('[data-copy-status="running"]').waitFor({ timeout: 10000 });
    await batch.locator('[data-status="running"]').filter({ hasText: "生成图片中" }).waitFor();
    assert.equal(await batch.locator('[data-copy-status="running"]').textContent(), "生成文案中…");

    const progressBar = batch.getByRole("progressbar", { name: "套图生成进度" });
    await progressBar.waitFor();
    const initialPercent = Number(await progressBar.getAttribute("aria-valuenow"));
    assert.ok(initialPercent > 0, `期望进度条非静止 0%，实际为 ${initialPercent}`);
    const steps = batch.getByRole("list", { name: "生成阶段进度" });
    assert.match(await steps.textContent(), /规划结构.*生成提示词.*生成图片.*上架文案 · 生成文案中…/);

    // 切到「生图画布」再切回「商品套图」
    const tools = page.getByRole("navigation", { name: "创作功能" });
    await tools.getByRole("link", { name: "生图画布", exact: true }).click();
    await page.waitForURL("**/create/canvas");
    await page.getByRole("navigation", { name: "创作功能" }).getByRole("link", { name: "商品套图", exact: true }).click();

    // 自动恢复原套图 URL 与左侧配置记录
    await page.waitForURL(`**/create/suite/${suiteId}`);
    assert.equal(await page.getByLabel("商品卖点与生成要求").inputValue(), sellingPoints);
    assert.equal(await page.getByLabel("商品上架文案生成").isChecked(), true);
    await page.getByText("1 / 6", { exact: true }).waitFor();

    // 放行生图，确认轮询持续推进到套图完成，同时文案仍处于运行态
    imageGate.resolve();
    await batch.locator('[data-status="completed"]').waitFor({ timeout: 12000 });
    assert.equal(await batch.locator("[data-result-card] img").count(), 2);
    await batch.locator('[data-copy-status="running"]').waitFor();
    await batch.getByText("套图已生成，正在并行生成商品上架文案…").waitFor();

    // 放行并行文案，确认继续轮询直至文案 succeeded 且进度面板收起
    copyGate.resolve();
    await batch.locator('[data-copy-status="succeeded"]').waitFor({ timeout: 12000 });
    assert.equal(await batch.locator('[data-copy-status="succeeded"]').textContent(), "文案已生成");
    await batch.getByRole("progressbar", { name: "套图生成进度" }).waitFor({ state: "detached" });

    // 点击「文案已生成」胶囊可打开文案抽屉
    await batch.locator('[data-copy-status="succeeded"]').click();
    const drawer = page.getByRole("dialog", { name: "商品上架文案" });
    await drawer.getByText("文案生成成功", { exact: true }).waitFor();
    await drawer.getByRole("button", { name: "关闭", exact: true }).click();
    await drawer.waitFor({ state: "hidden" });

    // 终态后不得继续轮询
    const pollCount = () => calls.filter((c) => c.path === `/api/suites/${suiteId}/studio-state`).length;
    const afterTerminal = pollCount();
    await page.waitForTimeout(3200);
    assert.equal(pollCount(), afterTerminal, "套图与文案均终态后不得继续轮询");

    // 点击「＋ 新建套图」清除 localStorage 并回到空白 /create/suite
    await page.getByRole("button", { name: "＋ 新建套图", exact: true }).click();
    await page.waitForURL(url + "create/suite");
    assert.equal(
      await page.evaluate((key) => window.localStorage.getItem(key), LAST_SUITE_STORAGE_KEY),
      null,
    );
    await page.getByText("0 / 6", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("商品卖点与生成要求").inputValue(), "");
  } finally {
    imageGate.resolve();
    copyGate.resolve();
  }
});

test("干净会话无 localStorage 直接访问 /create/suite 时，后端运行中批次仍持续自动轮询至完成", async (t) => {
  const imageGate = Promise.withResolvers();
  const { app, calls, page, url, sample } = await offlineProgressFixture(t, {
    async providerEdit(call, result) {
      if (call === 2) await imageGate.promise;
      return result;
    },
  });
  try {
    // 直接通过后端接口创建一个正在运行的套图批次
    const created = await app.request("POST", "/api/suites", { body: { name: "后台运行中批次" } });
    assert.equal(created.status, 201);
    const suiteId = created.body.data.id;
    const uploaded = await app.upload(suiteId, {
      filename: "gan65-product.jpg",
      mimeType: "image/jpeg",
      bytes: sample,
    });
    assert.equal(uploaded.status, 201);
    const started = await app.request("POST", "/api/suites/one-click-generate", {
      headers: { "idempotency-key": "bg-running-suite" },
      body: {
        suiteId,
        config: {
          platform: "amazon",
          targetMarket: "美国",
          outputLanguage: "英文",
          aspectRatio: "1:1",
          size: "1K",
          mode: "custom",
          counts: { main: 1, selling_points: 1, lifestyle: 0, other: 0 },
          sellingPoints: "产品名称：便携保温杯\n核心卖点：长效保温",
          listingCopy: false,
        },
      },
    });
    assert.equal(started.status, 202);

    // 干净会话直接打开无 :suiteId 的 /create/suite
    await page.goto(url + "create/suite");
    assert.equal(new URL(page.url()).pathname, "/create/suite");
    const batch = page.getByRole("region", { name: "生成批次" });
    await batch.locator('[data-status="running"]').waitFor();
    await batch.getByRole("progressbar", { name: "套图生成进度" }).waitFor();

    const ready = batch.locator("[data-result-card]").filter({ has: page.locator("img") });
    await ready.waitFor();
    assert.equal(await ready.count(), 1);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      ready.getByRole("button", { name: "下载", exact: true }).click(),
    ]);
    assert.equal(await download.failure(), null);
    assert.ok(await batch.locator('[data-status="running"]').isVisible());
    await ready.getByRole("button", { name: /^放大/ }).click();
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    // 放行生图，无需刷新或切换 URL，结果区应自动轮询推进至 completed
    imageGate.resolve();
    await batch.locator('[data-status="completed"]').waitFor({ timeout: 12000 });
    assert.equal(await batch.locator("[data-result-card] img").count(), 2);
    assert.equal(new URL(page.url()).pathname, "/create/suite");

    const pollCount = () => calls.filter((c) => c.path === `/api/suites/${suiteId}/studio-state`).length;
    const afterCompletion = pollCount();
    await page.waitForTimeout(3200);
    assert.equal(pollCount(), afterCompletion, "无 suiteId 路由下终态后同样不得继续轮询");
  } finally {
    imageGate.resolve();
  }
});

test("localStorage 指向已删除的 suiteId 时静默清除并停留在空白 /create/suite", async (t) => {
  const { page, url } = await offlineProgressFixture(t);
  await page.addInitScript((key) => {
    window.localStorage.setItem(key, "deleted-or-missing-suite-id");
  }, LAST_SUITE_STORAGE_KEY);
  await page.goto(url + "create/suite");
  await page.getByRole("heading", { name: "AI 商品套图", exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/create/suite");
  assert.equal(await page.getByRole("alert").count(), 0);
  assert.equal(
    await page.evaluate((key) => window.localStorage.getItem(key), LAST_SUITE_STORAGE_KEY),
    null,
  );
});

async function seedSuiteBatch(app, sample, { name, idempotencyKey, counts, mode = "custom", expectedStatuses = ["completed"] }) {
  const created = await app.request("POST", "/api/suites", { body: { name } });
  assert.equal(created.status, 201);
  const suiteId = created.body.data.id;
  const uploaded = await app.upload(suiteId, {
    filename: "gan65-product.jpg",
    mimeType: "image/jpeg",
    bytes: sample,
  });
  assert.equal(uploaded.status, 201);
  const started = await app.request("POST", "/api/suites/one-click-generate", {
    headers: { "idempotency-key": idempotencyKey },
    body: {
      suiteId,
      config: {
        platform: "amazon",
        targetMarket: "美国",
        outputLanguage: "英文",
        aspectRatio: "1:1",
        size: "1K",
        mode,
        counts,
        sellingPoints: `产品名称：${name}\n核心卖点：长效保温`,
        listingCopy: false,
      },
    },
  });
  assert.equal(started.status, 202);
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const state = await app.request("GET", `/api/suites/${suiteId}/studio-state`);
    const status = state.body?.data?.pipeline?.status;
    if (expectedStatuses.includes(status)) return suiteId;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`Suite ${suiteId} did not reach ${expectedStatuses.join(" or ")}`);
}

test("冷进入无运行中批次时展示空态真实套图示例，抽屉点选 500 批次呈现可重试错误态且不弹全局告警，再切正常批次恢复", async (t) => {
  let brokenSuiteId = "";
  let brokenHits = 0;
  const { app, page, url, sample } = await offlineProgressFixture(t, {
    interceptApi: async ({ method, path, next }) => {
      const match = method === "GET" ? path.match(/^\/api\/suites\/([^/]+)\/studio-state$/) : null;
      if (!match) return next();
      if (match[1] === brokenSuiteId) {
        brokenHits += 1;
        return { status: 500, body: { error: { code: "INTERNAL_ERROR", message: "服务暂时不可用，请重试" } } };
      }
      return await next();
    },
  });

  const seeded = [];
  for (let i = 1; i <= 6; i += 1) {
    const name = `历史套图批次-${i}`;
    const id = await seedSuiteBatch(app, sample, {
      name,
      idempotencyKey: `feed-history-${i}`,
      counts: { main: 1, selling_points: 0, lifestyle: 0, other: 0 },
    });
    seeded.push({ id, name });
  }
  brokenSuiteId = seeded[2].id;
  const target = seeded[1];

  await page.goto(url + "create/suite");
  await page.getByRole("heading", { name: "AI 商品套图", exact: true }).waitFor({ timeout: 10000 });
  const regions = page.getByRole("region", { name: "生成批次" });
  assert.equal(await regions.count(), 0, "冷进入遇到已完成历史批次时不应自动挂载旧批次");
  assert.equal(await page.getByRole("button", { name: "加载更多历史批次" }).count(), 0);
  assert.equal(await page.getByRole("alert").count(), 0);

  const showcaseBoard = page.getByRole("group", { name: "AI 商品套图生成实例" });
  await showcaseBoard.waitFor({ state: "visible" });
  await page.waitForFunction(
    () => {
      const imgs = Array.from(document.querySelectorAll('[aria-label="AI 商品套图生成实例"] img'));
      return imgs.length === 5 && imgs.every((img) => img.complete && img.naturalWidth > 0);
    },
    undefined,
    { timeout: 8000 },
  );

  await page.getByRole("button", { name: "生成记录", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "生成记录" });
  await drawer.waitFor({ state: "visible" });
  await drawer.getByText("共 6 条", { exact: true }).waitFor();
  assert.equal(await drawer.locator("[data-history-item]").count(), 6);

  // 实际点击 brokenSuiteId 触发 500 分支：结果区展示可重试错误态，且不弹全局 alert
  await drawer.locator(`[data-history-item="${brokenSuiteId}"]`).click();
  await drawer.waitFor({ state: "hidden" });
  await page.waitForURL(`**/create/suite/${brokenSuiteId}`);
  const batchError = page.locator("[data-batch-error]");
  await batchError.waitFor({ state: "visible" });
  await batchError.getByText("服务暂时不可用，请重试", { exact: true }).waitFor();
  assert.equal(brokenHits, 1, "500 拦截分支应真实被触发");
  assert.equal(await regions.count(), 0);
  assert.equal(await page.getByRole("alert").count(), 0, "单条 studio-state 500 不应弹出全局告警");

  // 点击「重试加载」应再次请求 studio-state
  const retryResponse = page.waitForResponse(
    (res) => res.url().includes(`/api/suites/${brokenSuiteId}/studio-state`) && res.status() === 500,
  );
  await batchError.getByRole("button", { name: "重试加载", exact: true }).click();
  await retryResponse;
  assert.equal(brokenHits, 2, "点击重试应重新触发 studio-state 请求");
  await batchError.waitFor({ state: "visible" });
  assert.equal(await page.getByRole("alert").count(), 0);

  // 再次打开抽屉不受单条 500 阻断，切换到正常批次后恢复展示该批次
  await page.getByRole("button", { name: "生成记录", exact: true }).click();
  await drawer.waitFor({ state: "visible" });
  await drawer.getByText("共 6 条", { exact: true }).waitFor();
  await drawer.locator(`[data-history-item="${target.id}"]`).click();
  await drawer.waitFor({ state: "hidden" });
  await page.waitForURL(`**/create/suite/${target.id}`);
  await regions.getByRole("heading", { name: target.name, exact: true }).waitFor({ timeout: 10000 });
  assert.equal(await regions.count(), 1, "切换回正常批次后结果区应只渲染所选批次");
  assert.equal(await batchError.count(), 0);
  assert.equal(await page.getByRole("alert").count(), 0);
});

test("会话内切页缓存：未上传草稿、已上传未生成草稿、生成中与生成完成后切页均保留配置与结果，直至点击新建重置", async (t) => {
  const imageGate = Promise.withResolvers();
  const { page, url } = await offlineProgressFixture(t, {
    imageGate: imageGate.promise,
  });
  try {
    // (a) 未上传原图草稿：填卖点 + 改自定义张数 -> 切到生图画布 -> 切回套图 -> 配置保留且展示空态示例
    await page.goto(url + "create/suite");
    await page.getByRole("heading", { name: "AI 商品套图", exact: true }).waitFor();
    const preUploadSellingPoints = "产品名称：无线降噪耳机\n核心卖点：45小时续航";
    await page.getByLabel("商品卖点与生成要求").fill(preUploadSellingPoints);
    await page.getByRole("button", { name: "自定义配置", exact: true }).click();
    for (const [group, times] of [
      ["卖点图", 2],
      ["场景图", 2],
      ["其他", 1],
    ]) {
      for (let i = 0; i < times; i += 1) {
        await page.getByRole("button", { name: new RegExp(`^减少${group}`) }).click();
      }
    }
    assert.equal(await page.getByLabel("卖点图张数", { exact: true }).textContent(), "1");
    await page.getByRole("button", { name: "＋ 新建套图", exact: true }).waitFor({ state: "visible" });

    await page.getByRole("navigation", { name: "创作功能" }).getByRole("link", { name: "生图画布", exact: true }).click();
    await page.waitForURL("**/create/canvas");
    await page.getByRole("navigation", { name: "创作功能" }).getByRole("link", { name: "商品套图", exact: true }).click();
    await page.waitForURL(url + "create/suite");

    await page.getByRole("heading", { name: "AI 商品套图", exact: true }).waitFor();
    assert.equal(await page.getByLabel("商品卖点与生成要求").inputValue(), preUploadSellingPoints);
    assert.equal(await page.getByLabel("卖点图张数", { exact: true }).textContent(), "1");
    assert.equal(await page.getByLabel("场景图张数", { exact: true }).textContent(), "0");

    // (b) 已上传未生成草稿：上传原图 + 更新卖点 -> 切到商品库(/products) -> 经顶部导航「创建」返回 -> 原图与配置均保留
    await page.getByLabel("上传商品原图").setInputFiles(PHOTO_PATH);
    await page.waitForURL(/\/create\/suite\/[^/]+$/);
    const draftSuiteId = new URL(page.url()).pathname.split("/").pop();
    const postUploadSellingPoints = "产品名称：无线降噪耳机 Pro\n核心卖点：记忆海绵耳罩、可拆卸麦";
    await page.getByLabel("商品卖点与生成要求").fill(postUploadSellingPoints);
    await page.getByText("1 / 6", { exact: true }).waitFor();

    await page.getByRole("link", { name: "商品库", exact: true }).click();
    await page.waitForURL("**/products");
    await page.getByRole("link", { name: "创建", exact: true }).click();
    await page.waitForURL(`**/create/suite/${draftSuiteId}`);

    await page.getByText("1 / 6", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("商品卖点与生成要求").inputValue(), postUploadSellingPoints);
    assert.equal(await page.getByLabel("卖点图张数", { exact: true }).textContent(), "1");
    await page.getByRole("heading", { name: "AI 商品套图", exact: true }).waitFor();

    // (c) 生成中切页 + 完成后切页均保留，直至点击「＋ 新建套图」
    await page.getByRole("button", { name: "一键生成套图（2 张）", exact: true }).click();
    const batch = page.getByRole("region", { name: "生成批次" });
    await batch.locator('[data-status="running"]').waitFor();

    await page.getByRole("link", { name: "商品库", exact: true }).click();
    await page.waitForURL("**/products");
    await page.getByRole("link", { name: "创建", exact: true }).click();
    await page.waitForURL(`**/create/suite/${draftSuiteId}`);
    await batch.locator('[data-status="running"]').waitFor();
    assert.equal(await page.getByLabel("商品卖点与生成要求").inputValue(), postUploadSellingPoints);

    imageGate.resolve();
    await batch.locator('[data-status="completed"]').waitFor({ timeout: 12000 });
    assert.equal(await batch.locator("[data-result-card] img").count(), 2);

    // 生成完成后切去生图画布再切回，同会话仍保留已完成结果与左侧配置
    await page.getByRole("navigation", { name: "创作功能" }).getByRole("link", { name: "生图画布", exact: true }).click();
    await page.waitForURL("**/create/canvas");
    await page.getByRole("navigation", { name: "创作功能" }).getByRole("link", { name: "商品套图", exact: true }).click();
    await page.waitForURL(`**/create/suite/${draftSuiteId}`);
    await batch.locator('[data-status="completed"]').waitFor();
    assert.equal(await batch.locator("[data-result-card] img").count(), 2);
    assert.equal(await page.getByLabel("商品卖点与生成要求").inputValue(), postUploadSellingPoints);

    // 点击「＋ 新建套图」重置回空态与清空草稿
    await page.getByRole("button", { name: "＋ 新建套图", exact: true }).click();
    await page.waitForURL(url + "create/suite");
    await page.getByRole("heading", { name: "AI 商品套图", exact: true }).waitFor();
    await page.getByText("0 / 6", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("商品卖点与生成要求").inputValue(), "");
    assert.equal(await page.getByRole("region", { name: "生成批次" }).count(), 0);
  } finally {
    imageGate.resolve();
  }
});

test("partial_failed 批次单卡点击失败重试成功后，批次徽标立即收敛为已完成且清除失败告警", async (t) => {
  const redrawGate = Promise.withResolvers();
  t.after(() => redrawGate.resolve());
  const { app, page, url, sample } = await offlineProgressFixture(t, {
    imageRetryDelayMs: 0,
    providerEdit: async (call, defaultResult) => {
      if (call === 2) throw new Error("IMAGE_PROVIDER_FAILED");
      if (call === 3) await redrawGate.promise;
      return defaultResult;
    },
  });

  const suiteId = await seedSuiteBatch(app, sample, {
    name: "部分失败重试收敛批次",
    idempotencyKey: "partial-failed-browser-retry",
    counts: { main: 1, selling_points: 1, lifestyle: 0, other: 0 },
    expectedStatuses: ["partial_failed"],
  });

  await page.goto(url + `create/suite/${suiteId}`);
  const batch = page.getByRole("region", { name: "生成批次" });
  await batch.locator('[data-status="partial_failed"]').waitFor();
  assert.equal(await batch.locator('[data-status="partial_failed"]').textContent(), "部分失败");
  assert.equal(await batch.getByText("套图图片生成失败", { exact: true }).count(), 2);
  assert.equal(await batch.locator("[data-result-card] img").count(), 1);

  const failedCard = batch.locator("[data-result-card]").filter({ hasNot: page.locator("img") });
  await failedCard.getByText("生成失败", { exact: true }).waitFor();
  await failedCard.getByText("套图图片生成失败", { exact: true }).waitFor();
  assert.equal(await failedCard.getByRole("button", { name: "下载", exact: true }).isDisabled(), true);
  await failedCard.getByRole("button", { name: "重绘", exact: true }).click();
  await page.getByRole("dialog", { name: "重绘图片" }).getByRole("button", { name: "确认重绘" }).click();
  await page.getByRole("dialog", { name: "重绘图片" }).waitFor({ state: "hidden" });
  const other = batch.locator("[data-result-card]").filter({ has: page.locator("img") });
  for (const name of ["重绘", "图片编辑", "下载"]) {
    assert.equal(await other.getByRole("button", { name, exact: true }).isEnabled(), true);
  }
  assert.equal(await failedCard.getByRole("button", { name: "重绘", exact: true }).isDisabled(), true);
  await page.reload();
  assert.equal(await failedCard.getByRole("button", { name: "删除", exact: true }).isDisabled(), true);
  assert.equal(await failedCard.getByRole("button", { name: "重绘", exact: true }).isDisabled(), true);
  redrawGate.resolve();
  await batch.locator('[data-status="completed"]').waitFor({ timeout: 12000 });
  assert.equal(await batch.locator('[data-status="completed"]').textContent(), "已完成");
  assert.equal(await batch.getByText("套图图片生成失败", { exact: true }).count(), 0);
  assert.equal(await batch.locator("[data-result-card] img").count(), 2);
});

test("1440×900 套图工作台：访客预览、补录恢复、后台暂停、历史与文案抽屉", async t => {
  const { app, page, sample, url, calls } = await offlineProgressFixture(t);
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push([message.text(), message.location().url]); });
  async function checkView(name, control) {
    await control.waitFor();
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(Array.from(document.images, image => image.decode()));
    });
    const issues = await control.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const center = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      const overflow = [...document.querySelectorAll("html, main, fieldset, [role=dialog], [role=tooltip], [role=region]")]
        .filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.getAttribute("aria-label") || node.tagName);
      return { overflow, covered: !element.contains(center), transparent: +style.opacity === 0 || style.color === "rgba(0, 0, 0, 0)" };
    });
    assert.deepEqual(issues, { overflow: [], covered: false, transparent: false }, name);
    await page.screenshot({ path: "tests/browser/suite-studio-1440-" + name + ".png", animations: "disabled" });
  }

  await page.route("**/api/auth/session", route => route.fulfill({
    json: { data: { authEnabled: true, authenticated: false, user: null } },
  }));
  await page.goto(url + "create/suite");
  await page.getByText("预览模式", { exact: true }).waitFor();
  await checkView("guest", page.getByRole("heading", { name: "AI 商品套图" }));
  const guide = page.getByRole("button", { name: "商品原图上传说明" });
  await guide.focus();
  await guide.press("Enter");
  await checkView("guide", page.getByRole("tooltip").getByText(/^1\.可上传/));
  await page.keyboard.press("Escape");
  await page.getByRole("tooltip").waitFor({ state: "hidden" });
  await page.getByLabel("商品卖点与生成要求").fill("磨砂杯身，容量 350 ml");
  await page.getByLabel("上传商品原图").setInputFiles(PHOTO_PATH);
  await page.getByAltText("gan65-product.jpg").waitFor();
  await checkView("config", page.getByRole("button", { name: /^一键生成套图/ }));
  assert.ok(calls.every(call => call.path === "/api/platforms"));
  await page.unroute("**/api/auth/session");

  const id = await seedSuiteBatch(app, sample, {
    name: "便携保温杯", idempotencyKey: "desktop-resume",
    counts: { main: 1, selling_points: 1, lifestyle: 0, other: 0 },
  });
  const completed = (await app.request("GET", "/api/suites/" + id + "/studio-state")).body.data;
  completed.cards[0].visualQc = { status: "repaired", repairDirective: "保持原接口位置" };
  let status = "waiting_human_input";
  let requests = 0;
  let resume;
  await page.route("**/api/suites/" + id + "/studio-state", route => {
    requests++;
    const data = structuredClone(completed);
    if (status !== "completed") {
      data.pipeline.status = status;
      data.pipeline.currentPhase = "structure_planning";
      data.cards = [];
      data.progress.completed = 0;
      data.planning.snapshot.structure.mainAllocation.missingFacts = ["请补充杯身材质"];
    }
    return route.fulfill({ json: { data } });
  });
  await page.route("**/api/suites/" + id + "/one-click-generate/resume", route => {
    resume = route.request().postDataJSON();
    status = "running";
    return route.fulfill({ status: 202, json: { data: { suiteId: id } } });
  });
  await page.goto(url + "create/suite/" + id);
  const supplement = page.getByLabel("补充商品事实", { exact: true });
  await supplement.fill("杯身材质为不锈钢");
  await page.reload();
  assert.equal(await supplement.inputValue(), "杯身材质为不锈钢");
  const submit = page.getByRole("button", { name: "提交补录并继续" });
  await checkView("paused", submit);
  const paused = requests;
  await page.waitForTimeout(2800);
  assert.equal(requests, paused, "补录前暂停轮询");
  await submit.click();
  const progress = page.getByRole("progressbar", { name: "套图生成进度" });
  await checkView("running", progress);
  assert.deepEqual(resume, { action: "submit_missing_facts", supplementText: "杯身材质为不锈钢" });

  // Headless Chromium keeps all open tabs visible. Exercise the same visibility event Query observes.
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const hidden = requests;
  status = "completed";
  await page.waitForTimeout(2800);
  assert.equal(requests, hidden, "切到后台不应继续轮询");
  await page.evaluate(() => {
    delete document.visibilityState;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.locator('[data-status="completed"]').waitFor();
  assert.equal(await page.locator("[data-result-card] img").count(), 2);
  await checkView("results", page.getByRole("button", { name: "上架文案", exact: true }));
  assert.equal(await page.getByText("已自动纠偏", { exact: true }).getAttribute("title"), "保持原接口位置");
  await page.getByRole("button", { name: "生成记录", exact: true }).click();
  const history = page.getByRole("dialog", { name: "生成记录" });
  await checkView("history", history.getByText("便携保温杯", { exact: true }));
  await history.getByRole("button", { name: "关闭" }).click();
  await page.getByRole("button", { name: "上架文案", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "商品上架文案" });
  await drawer.getByRole("button", { name: "一键生成上架文案" }).click();
  await drawer.getByText("文案生成成功").waitFor();
  await checkView("listing", drawer.getByLabel("标题", { exact: true }));
  await drawer.getByRole("button", { name: "关闭", exact: true }).click();
  await page.unroute("**/api/suites/" + id + "/studio-state");
  const menu = page.getByRole("button", { name: "批次菜单" });
  await menu.click();
  await page.getByRole("menuitem", { name: "重命名" }).click();
  await page.getByLabel("新的批次名称").fill("改名后的保温杯");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("heading", { name: "改名后的保温杯" }).waitFor();
  await page.getByRole("button", { name: "生成记录", exact: true }).click();
  await history.getByText("改名后的保温杯", { exact: true }).waitFor();
  await history.getByRole("button", { name: "关闭" }).click();
  await menu.click();
  await page.getByRole("menuitem", { name: "删除", exact: true }).click();
  await page.getByRole("button", { name: "确认删除" }).click();
  await page.getByRole("heading", { name: "AI 商品套图" }).waitFor();
  await page.getByRole("button", { name: "生成记录", exact: true }).click();
  await history.getByText("暂无生成记录").waitFor();
  assert.deepEqual(errors, []);
});

test("智能模式跳过缺资料的卖点组后只生成主图", async t => {
  const { app, page, url, sample, calls } = await offlineProgressFixture(t, { missingSellingFacts: true });
  const id = await seedSuiteBatch(app, sample, {
    name: "智能匹配缺资料", idempotencyKey: "smart-skip", mode: "smart", expectedStatuses: ["waiting_human_input"],
  });
  await page.goto(url + "create/suite/" + id);
  const batch = page.getByRole("region", { name: "生成批次" });
  await batch.getByRole("button", { name: "将卖点图改为 0 张并继续" }).click();
  await batch.locator('[data-status="completed"]').waitFor({ timeout: 12000 });
  const resume = calls.find(call => call.path.endsWith("/one-click-generate/resume"));
  assert.deepEqual(resume.body.counts, { selling_points: 0 });
  assert.deepEqual(resume.body.removedCategories, ["feature_benefit", "material_detail"]);
  const state = await app.request("GET", `/api/suites/${id}/studio-state`);
  assert.deepEqual(state.body.data.pipeline.config.excludedCategories, ["feature_benefit", "material_detail"]);
  assert.equal(await batch.locator("[data-result-card] img").count(), 1);
  await batch.getByAltText("便携保温杯主图", { exact: true }).waitFor();
});

test("类别完成数推进进度，整批运行中可立即看到失败原因并重试一张", async t => {
  const first = Promise.withResolvers(), second = Promise.withResolvers(), images = Promise.withResolvers();
  let calls = 0;
  const { app, page, url, sample } = await offlineProgressFixture(t, {
    async beforeCategory() { await (++calls <= 2 ? first : second).promise; },
    async providerEdit(call, result) {
      if (call === 1) throw Error("IMAGE_PROVIDER_FAILED");
      if (call === 2) await images.promise;
      return result;
    },
  });
  try {
    const suite = await seedSuiteBatch(app, sample, {
      name: "分组测试", idempotencyKey: "progress", expectedStatuses: ["running"],
      counts: { main: 1, selling_points: 1, lifestyle: 1, other: 1 },
    });
    await page.goto(url + "create/suite/" + suite);
    const batch = page.getByRole("region", { name: "生成批次" });
    const progress = batch.getByRole("progressbar", { name: "套图生成进度" });
    await batch.getByText(/已编写 0\/4 类提示词 · 正在处理：.*卖点图 · 功能/).waitFor();
    const initial = Number(await progress.getAttribute("aria-valuenow"));
    first.resolve();
    await batch.getByText(/已编写 2\/4 类提示词 · 正在处理：/).waitFor();
    assert.ok(Number(await progress.getAttribute("aria-valuenow")) > initial);
    second.resolve();
    const failed = batch.locator('[data-result-card][data-failed="true"]');
    await failed.getByText("套图图片生成失败", { exact: true }).waitFor();
    assert.ok(await batch.locator('[data-status="running"]').isVisible());
    await failed.getByRole("button", { name: "重试", exact: true }).click();
    await failed.waitFor({ state: "hidden" });
    images.resolve();
    await batch.locator('[data-status="completed"]').waitFor();
    assert.equal(await batch.locator("[data-result-card] img").count(), 4);
  } finally {
    first.resolve();
    second.resolve();
    images.resolve();
  }
});
