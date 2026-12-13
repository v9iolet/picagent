// Run with: pnpm exec tsx --conditions=development --test tests/browser-suite-progress.mjs (offline, in-memory only)
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright";
import { createServer } from "./offline-vite.mjs";
import { createSuiteStudioApp } from "@picagent/api/app";
import { dispatchInputImageUpload } from "@picagent/api/multipart";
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

async function offlineProgressFixture(t, { imageGate, copyGate, providerEdit, imageRetryDelayMs = 0, interceptApi } = {}) {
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
        const counts = {
          feature_benefit: groups.selling_points.count,
          lifestyle_use: groups.lifestyle.count,
          comparison: groups.other.count,
        };
        return {
          schemaVersion: "suite-structure-plan-v2",
          status: "READY_FOR_REVIEW",
          mainAllocation: {
            category: "main",
            count: groups.main.count,
            reason: "商品全貌",
            sourceImageIds: [id],
            factRefs: [],
            missingFacts: [],
          },
          detailImageCount: Object.values(counts).reduce((a, b) => a + b, 0),
          categoryAllocations: DETAIL_CATEGORIES.map(([category]) => ({
            category,
            count: counts[category] ?? 0,
            requirement: "optional",
            reason: "展示商品",
            sourceImageIds: [id],
            factRefs: [],
            missingFacts: [],
          })),
          globalStyleCard: { promptPrefix: "统一棚拍" },
        };
      },
      async generateCategoryPrompt(input) {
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
              const upload =
                req.method === "POST" && (await dispatchInputImageUpload(app, path, buf, req.headers));
              const inputPreview = path.match(
                /^\/api\/suites\/([^/]+)\/input-images\/([^/]+)\/preview\/(original|thumbnail)$/,
              );
              const versionPreview = path.match(
                /^\/api\/suite-tasks\/([^/]+)\/versions\/([^/]+)\/preview$/,
              );
              let response;
              if (upload) {
                response = upload;
              } else if (inputPreview) {
                response = await app.preview(inputPreview[1], inputPreview[2], inputPreview[3]);
              } else if (versionPreview) {
                response = await app.previewTaskVersion(versionPreview[1], versionPreview[2]);
              } else {
                const body = buf.length ? JSON.parse(buf.toString()) : undefined;
                calls.push({ method: req.method, path, body });
                const execute = async () =>
                  path === "/api/model-settings"
                    ? { status: 200, body: { data: { channels: [], preferences: { image: null, vision: null, video: null } } } }
                    : app.request(req.method, path, { headers: req.headers, body });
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
    await page.getByRole("button", { name: "一键生成套图与商品上架文案（2张）", exact: true }).click();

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
    await batch.locator(".ss-progress").waitFor({ state: "detached" });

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
    imageGate: imageGate.promise,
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

async function seedSuiteBatch(app, sample, { name, idempotencyKey, counts, expectedStatuses = ["completed"] }) {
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
        mode: "custom",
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

  const showcaseBoard = page.locator(".ss-showcase-board");
  await showcaseBoard.waitFor({ state: "visible" });
  await page.waitForFunction(
    () => {
      const imgs = Array.from(document.querySelectorAll(".ss-showcase-board img"));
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
    await page.getByRole("button", { name: "一键生成套图（2张）", exact: true }).click();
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
  await batch.getByText("套图图片生成失败", { exact: true }).waitFor();
  assert.equal(await batch.locator("[data-result-card] img").count(), 1);

  const failedCard = batch.locator("[data-result-card]").filter({ hasText: "未生成" });
  assert.equal(await failedCard.getByRole("button", { name: "下载", exact: true }).isDisabled(), true);
  await failedCard.getByRole("button", { name: "重绘", exact: true }).click();
  await page.getByRole("dialog", { name: "重绘图片" }).getByRole("button", { name: "确认重绘" }).click();
  await page.getByRole("dialog", { name: "重绘图片" }).waitFor({ state: "hidden" });
  await page.reload();
  assert.equal(await failedCard.getByRole("button", { name: "删除", exact: true }).isDisabled(), true);
  assert.equal(await failedCard.getByRole("button", { name: "重绘", exact: true }).isDisabled(), true);
  redrawGate.resolve();
  await batch.locator('[data-status="completed"]').waitFor({ timeout: 12000 });
  assert.equal(await batch.locator('[data-status="completed"]').textContent(), "已完成");
  assert.equal(await batch.getByText("套图图片生成失败", { exact: true }).count(), 0);
  assert.equal(await batch.locator("[data-result-card] img").count(), 2);
});
