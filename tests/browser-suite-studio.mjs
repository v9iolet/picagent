import { injectApi } from "./offline-http.mjs";
// Run with: pnpm exec tsx --conditions=development --test tests/browser-suite-studio.mjs (no DB, credentials, or external requests).
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createServer } from "./offline-vite.mjs";
import { chromium } from "playwright";
import sharp from "sharp";
import { createSuiteStudioApp } from "@picagent/api/app";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryTaskRepository } from "@picagent/core/repositories/memory-task-repository";
import { MemoryPlanRepository } from "@picagent/core/repositories/memory-plan-repository";
import { MemoryCategoryPromptRepository } from "@picagent/core/repositories/memory-category-prompt-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { DETAIL_CATEGORIES } from "@picagent/shared/suite-categories";
import { defaultDetailSizePresets } from "@picagent/shared/aplus";
import { ImageEditorService, MemoryImageEditorRepository } from "@picagent/core/image-editor";
import { createImageEditorApi } from "@picagent/api/image-editor-api";
import { readZipEntries } from "@picagent/core/zip";

const suiteSetting = (page, name) => page.getByRole("combobox", { name, exact: true });
async function selectSetting(page, name, option) {
  await suiteSetting(page, name).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function offlineStudio(structureTemplate = "general-structure-plan-groups.md", shouldFail = () => false, inspectGeneratedImage) {
  const sample = await readFile("apps/web/public/assets/gan65-product.jpg");
  const prompts = new MemoryPromptRepository();
  for (const name of [
    "general-base-refine.md",
    "suite-ai-write.md",
    structureTemplate,
    "general-category-prompt-groups.md",
  ]) {
    const [v] = await prompts.importRecords([
      parseNormalizedPromptMarkdown(await readFile(`prompt/normalized/${name}`, "utf8"), name),
    ]);
    await prompts.publishVersion(v.templateVersionId); // memory only
  }
  const platforms = [
    ["amazon", "Amazon", "pure_white_required"],
    ["taobao", "淘宝", "flexible"],
    ["ebay", "eBay", "white_preferred"],
  ].map(([code, name, mainImageBackground]) => ({
    code,
    name,
    mainImageBackground,
    marketScope: code === "taobao" ? "domestic" : "overseas",
    detailSizePresets: defaultDetailSizePresets(code, code === "taobao" ? "domestic" : "overseas"),
    mainImageStrategy: "",
    galleryStrategy: "",
    textStrategy: "",
    modelStrategy: "",
    sourceNote: "",
    sortOrder: 1,
  }));
  const storage = new MemoryStorage(),
    editorRepository = new MemoryImageEditorRepository();
  const productInputs = [{ objectKey: "test/suite-product.jpg", role: "product" }];
  await storage.put({ key: productInputs[0].objectKey, bytes: sample, contentType: "image/jpeg" });
  const source = { bytes: sample, mimeType: "image/jpeg", width: 64, height: 64, productInputs };
  let ocrAttempts = 0;
  const recognizedTexts = ["折叠插脚", "随身携带", "限时优惠", "商品型号"];
  const editor = new ImageEditorService(
    editorRepository,
    {
      name: "offline",
      version: "1",
      capabilitiesVersion: "1",
      capabilities: () => ({ imageToImage: true, changeText: true, currentVersionInput: true }),
      edit: async () => source,
    },
    storage,
    async () => source,
    {
      name: "offline OCR",
      version: "1",
      recognize: async () => {
        if (++ocrAttempts === 1) throw new Error("OCR_TIMEOUT");
        return {
          blocks: recognizedTexts.map((text, index) => ({
            id: `line-${index + 1}`,
            text,
            confidence: 1,
            bounds: { x: 0.1, y: 0.1 + index * 0.2, width: 0.5, height: 0.12 },
            rotation: 0,
          })),
        };
      },
    },
  );
  const app = createSuiteStudioApp({
    imageEditorApi: createImageEditorApi(editor),
    repository: new MemorySuiteRepository(),
    storage,
    promptRepository: prompts,
    taskRepository: new MemoryTaskRepository(),
    planRepository: new MemoryPlanRepository(),
    categoryPromptRepository: new MemoryCategoryPromptRepository(),
    platformRepository: {
      listEnabled: async () => platforms,
      find: async (code) => platforms.find((p) => p.code === code),
    },
    provider: {
      supportsMultipleImages: true,
      async edit() {
        if (await shouldFail()) throw new Error("IMAGE_PROVIDER_FAILED");
        await new Promise((resolve) => setTimeout(resolve, 180));
        return { bytes: sample, mimeType: "image/jpeg" };
      },
    },
    llmClient: {
      provider: "fake",
      model: "offline",
      isFake: true,
      inspectGeneratedImage,
      async translateTexts({ items }) {
        const translations = ["Foldable plug", "Portable", "Limited offer", "Model number"];
        return items.map(({ id, text }, index) => ({ id, originalText: text, translatedText: translations[index] }));
      },
      async generatePlan(input) {
        if (input.flow === "suite-ai-write") return {
          productName: "便携充电器", sellingPoints: ["折叠插脚"], targetAudience: "", desiredScenes: [], visibleParameters: [],
        };
        const id = input.inputImageIds[0],
          groups = JSON.parse(input.dynamicInput.category_groups);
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
            title: {
              main: "便携键盘产品全貌与折叠收纳结构的正面展示",
              feature_benefit: "折叠插脚",
              lifestyle_use: "桌面充电",
              comparison: "规格对比",
            }[input.categoryCode],
            purpose: "展示商品",
            prompt: "展示商品实拍",
            sourceImageIds: input.inputImageIds,
            referenceImageIds: input.inputImageIds,
            factRefs: [],
            allowsTextOverlay: input.categoryCode === "feature_benefit" ? "yes" : "no",
            textContent: input.categoryCode === "feature_benefit"
              ? ["轻巧随行", "随身携带", "折叠插脚"].map(text => ({ text, source: "visible" })) : [],
            aspectRatio: "1:1",
            suggestedParams: {},
          })),
        };
      },
    },
  });
  const settings = {
    channels: [
      {
        id: "demo",
        name: "离线测试",
        baseUrl: "https://example.invalid/v1",
        hasApiKey: true,
        models: [
          { id: "gpt-image-2", capability: "image", protocol: "openai-images" },
          { id: "gpt-image-2", capability: "vision", protocol: "openai-chat" },
          { id: "gpt-image-2", capability: "video", protocol: "openai-videos" },
        ],
      },
    ],
    preferences: { image: { channelId: "demo", modelId: "gpt-image-2" }, vision: null, video: null },
  };
  const calls = [];
  const vite = await createServer({
    cacheDir: "node_modules/.vite-browser-suite-studio",
    configFile: false,
    server: { host: "127.0.0.1", port: 0 },
    esbuild: { jsx: "automatic" },
    plugins: [
      {
        name: "offline-api",
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            const path = req.url ?? "/";
            if (!path.startsWith("/api/")) return next();
            try {
              const data = [];
              for await (const chunk of req) data.push(chunk);
              const buf = Buffer.concat(data);
              let r;
              if (path.includes("/preview/") || path.endsWith("/preview") || path.endsWith("/input-images")) {
                r = await injectApi(app, req, buf);
              } else {
                const body = buf.length ? JSON.parse(buf.toString()) : undefined;
                calls.push({ path, method: req.method, body });
                if (path === "/api/model-settings/preferences" && req.method === "PATCH") {
                  Object.assign(settings.preferences, body);
                  settings.preferences.video ??= null;
                } else if (path === "/api/model-settings/channels/demo" && req.method === "PUT") {
                  settings.channels[0].models = body.models;
                }
                r = path.startsWith("/api/model-settings")
                  ? { status: 200, body: { data: settings } }
                  : await injectApi(app, req, buf);
              }
              res.writeHead(r.status, r.raw ? r.headers : { "Content-Type": "application/json" });
              res.end(r.raw ?? JSON.stringify(r.body));
            } catch (e) {
              res.writeHead(500);
              res.end(String(e));
            }
          });
        },
      },
    ],
  });
  await vite.listen();
  return { url: vite.resolvedUrls.local[0], calls, close: () => vite.close() };
}

test("配置读取失败可重试，创作页切换复用平台与模型设置，保存偏好后立即生效", async (t) => {
  const fixture = await offlineStudio();
  t.after(fixture.close);
  const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.route("**/api/model-settings", route => route.fulfill({
    status: 503, json: { error: { message: "配置暂不可用" } },
  }), { times: 1 });
  await page.goto(fixture.url + "settings/preferences");
  await page.getByRole("button", { name: "重试" }).click();
  await page.getByLabel("默认生图模型", { exact: true }).waitFor();
  await page.getByRole("link", { name: "创建", exact: true }).click();
  const advanced = page.getByRole("button", { name: "高级设置", exact: true });
  await advanced.click();
  const resolution = suiteSetting(page, "分辨率");
  await resolution.click();
  await page.getByRole("option", { name: "4K", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "A+详情", exact: true }).click();
  await page.getByLabel("平台", { exact: true }).locator('option[value="amazon"]').waitFor({ state: "attached" });
  await page.getByRole("link", { name: "爆品图复刻", exact: true }).click();
  await page.getByLabel("比例", { exact: true }).locator('option[value="3:2"]').waitFor({ state: "attached" });
  await page.getByRole("link", { name: "配置", exact: true }).click();
  await page.getByRole("tab", { name: "偏好设置", exact: true }).click();
  await page.getByLabel("默认生图模型", { exact: true }).click();
  await page.getByRole("option", { name: "未设置", exact: true }).click();
  await page.getByRole("button", { name: "保存偏好" }).click();
  await page.getByText("偏好设置已保存", { exact: true }).first().waitFor();
  await page.getByRole("link", { name: "创建", exact: true }).click();
  await advanced.click();
  await resolution.click();
  assert.deepEqual(await page.getByRole("option").allTextContents(), ["1K"]);
  await page.keyboard.press("Escape");
  for (const path of ["/api/platforms", "/api/model-settings"]) {
    assert.equal(fixture.calls.filter(call => call.method === "GET" && call.path === path).length, 1, path);
  }
});

test("渠道弹窗手动添加按模型预填，单行切换协议和能力，两种桌面尺寸均隐藏规格", async t => {
  const fixture = await offlineStudio();
  t.after(fixture.close);
  const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(fixture.url + "settings");

  await page.getByRole("button", { name: "新增渠道" }).click();
  const create = page.getByRole("dialog", { name: "新增渠道" });
  await create.getByLabel("渠道名称").fill("示例渠道");
  await create.getByLabel("接口地址").fill("https://example.invalid/v1");
  await create.getByRole("button", { name: "添加模型" }).click();
  const picker = page.getByRole("dialog", { name: "选择渠道模型" });
  const longId = "doubao-seedance-2-0-fast-260128-preview";
  const expected = [
    [longId, "视频", "OpenAI Videos"], ["gpt-image-2", "生图", "OpenAI Images"],
    ["claude-sonnet-5", "文本", "Anthropic Messages"], ["gemini-3-pro-image", "生图", "Gemini generateContent"],
    ["custom-model", "文本", "OpenAI Chat"], ["gemini-3-pro", "文本", "Gemini generateContent"],
    ["qwen-image-2.1", "生图", "DashScope Images"], ["MiniMax-H3", "视频", "OpenAI Videos"],
    ["codex-mini", "文本", "OpenAI Responses"], ["magi-2", "视频", "OpenAI Videos"],
  ];
  for (const [id] of expected) {
    await picker.getByLabel("模型 ID").fill(id);
    await picker.getByRole("button", { name: "添加", exact: true }).click();
  }
  await picker.getByRole("button", { name: "确定" }).click();
  const row = (id, capability) => create.getByRole("group", { name: `${id} · ${capability}`, exact: true });
  for (const [id, capability, protocol] of expected) {
    const model = row(id, capability);
    assert.ok(await model.getByRole("radio", { name: capability }).isChecked());
    assert.equal(await model.getByRole("combobox").textContent(), protocol);
  }
  assert.equal(await create.getByText(/规格能力|尺寸能力|参考图上限|画面比例|支持的时长|分辨率/).count(), 0);
  const video = row(longId, "视频");
  for (const [width, height] of [[1440, 900], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const box = await create.getByRole("button", { name: "保存渠道" }).boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= height, "保存渠道应在视口内");
    assert.ok(await video.getByTitle(longId).evaluate(node => node.scrollWidth > node.clientWidth));
    assert.ok(await video.evaluate(node => node.scrollWidth <= node.clientWidth && node.clientHeight < 70));
    await page.screenshot({ path: `tests/browser/suite-studio-channel-${width}x${height}.png` });
    if (height === 720) {
      const last = row("magi-2", "视频");
      assert.ok((await last.boundingBox()).y > box.y, "末行应在列表可视区域外");
      await video.hover();
      await page.mouse.wheel(0, 1000);
      await page.waitForFunction(node => {
        const bounds = node.getBoundingClientRect();
        const list = node.parentElement.getBoundingClientRect();
        return bounds.top >= list.top && bounds.bottom <= list.bottom + 1;
      }, await last.elementHandle());
      assert.equal((await create.getByRole("button", { name: "保存渠道" }).boundingBox()).y, box.y, "滚动模型列表时保存按钮应固定");
    }
  }
  await video.getByRole("combobox").click();
  const options = page.getByRole("option");
  assert.deepEqual(await options.allTextContents(), ["OpenAI Videos", "Grok Videos（未接通）", "火山方舟（未接通）"]);
  for (const option of [options.nth(1), options.nth(2)]) assert.ok(await option.isDisabled());
  await page.keyboard.press("Escape");
  const image = row("gpt-image-2", "生图");
  await image.getByRole("combobox").click();
  assert.deepEqual(await options.allTextContents(), ["Gemini generateContent", "OpenAI Images", "DashScope Images", "异步生图任务"]);
  await page.getByRole("option", { name: "异步生图任务" }).click();
  await image.getByRole("radio", { name: "文本" }).check();
  const text = row("gpt-image-2", "文本");
  assert.equal(await text.getByRole("combobox").textContent(), "OpenAI Responses");
  await text.getByRole("combobox").click();
  assert.deepEqual(await options.allTextContents(), ["OpenAI Chat", "OpenAI Responses", "Anthropic Messages", "Gemini generateContent"]);
  await page.keyboard.press("Escape");
  await create.getByLabel("接口地址").fill("https://dashscope.aliyuncs.com/v1");
  await text.getByRole("radio", { name: "生图" }).check();
  assert.equal(await image.getByRole("combobox").textContent(), "DashScope Images");
});

test("渠道按能力增删同名行，拉取预填、搜索和修改协议后保存往返不丢配置", async (t) => {
  const fixture = await offlineStudio();
  t.after(fixture.close);
  const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(fixture.url + "settings");
  const edit = page.getByRole("button", { name: "编辑 离线测试" });
  const save = page.getByRole("button", { name: "保存渠道" });
  const row = name => page.getByRole("group", { name, exact: true });
  const video = row("gpt-image-2 · 视频");
  const savedModels = () => fixture.calls.filter(call => call.method === "PUT").at(-1).body.models;
  await edit.click();
  assert.ok(await video.getByRole("radio", { name: "文本" }).isDisabled());
  await video.getByRole("button", { name: "移除" }).click();
  await save.click();
  await save.waitFor({ state: "hidden" });
  assert.deepEqual(savedModels(), [
    { id: "gpt-image-2", capability: "image", protocol: "openai-images" },
    { id: "gpt-image-2", capability: "vision", protocol: "openai-chat" },
  ]);
  await edit.click();
  const add = page.getByRole("button", { name: "添加模型" });
  const picker = page.getByRole("dialog", { name: "选择渠道模型" });
  await add.click();
  await picker.getByRole("tab", { name: /已有的模型/ }).click();
  await picker.getByRole("checkbox", { name: "gpt-image-2" }).check();
  await picker.getByRole("button", { name: "确定" }).click();
  assert.equal(await video.getByRole("combobox").textContent(), "OpenAI Videos");
  await page.route("**/api/model-settings/models", route => route.fulfill({ json: { data: {
    modelIds: ["gpt-image-2", "qwen-image-2.1", "MiniMax-H3", "gemini-3-pro", "codex-mini", "unknown"],
  } } }));
  await add.click();
  await picker.getByRole("tab", { name: /已有的模型/ }).click();
  assert.ok(await picker.getByRole("checkbox", { name: "gpt-image-2" }).isDisabled());
  const pickerSearch = picker.getByRole("searchbox", { name: "搜索模型" });
  await pickerSearch.fill("gpt-image-2");
  await picker.getByRole("button", { name: "拉取模型列表" }).click();
  await picker.getByRole("tab", { name: /待添加的模型/, selected: true }).waitFor();
  assert.equal(await pickerSearch.inputValue(), "");
  assert.equal(await picker.getByRole("checkbox").count(), 5);
  await picker.getByRole("button", { name: "全选当前列表" }).click();
  await picker.getByRole("button", { name: "确定" }).click();
  const search = page.getByRole("searchbox", { name: "搜索渠道模型" });
  await search.fill("QWEN");
  assert.equal(await page.getByRole("combobox").count(), 1);
  const protocol = row("qwen-image-2.1 · 生图").getByRole("combobox");
  assert.equal(await protocol.textContent(), "DashScope Images");
  await protocol.click();
  await page.getByRole("option", { name: "异步生图任务" }).click();
  await save.click();
  await save.waitFor({ state: "hidden" });
  assert.deepEqual(savedModels(), [
    { id: "gpt-image-2", capability: "image", protocol: "openai-images" },
    { id: "gpt-image-2", capability: "vision", protocol: "openai-chat" },
    { id: "gpt-image-2", capability: "video", protocol: "openai-videos" },
    { id: "qwen-image-2.1", capability: "image", protocol: "async-image-task" },
    { id: "MiniMax-H3", capability: "video", protocol: "openai-videos" },
    { id: "gemini-3-pro", capability: "vision", protocol: "gemini-generate-content" },
    { id: "codex-mini", capability: "vision", protocol: "openai-responses" },
    { id: "unknown", capability: "vision", protocol: "openai-chat" },
  ]);
  await page.reload();
  await edit.click();
  assert.equal(await protocol.textContent(), "异步生图任务");
  assert.equal(await row("gpt-image-2 · 文本").getByRole("combobox").textContent(), "OpenAI Chat");
});

test("1440×900 卖点版式真图、筛选、比例预览、排序及智能模式应用", async t => {
  const fixture = await offlineStudio();
  t.after(fixture.close);
  const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  await page.goto(fixture.url + "create/suite");
  const button = (name) => page.getByRole("button", { name, exact: true });
  assert.equal(await button("智能匹配").getAttribute("aria-pressed"), "true");
  await button("预览 / 指定卖点图版式").click();
  const dialog = page.getByRole("dialog", { name: "选择卖点图版式", exact: true });
  const gallery = dialog.getByRole("group", { name: "内置版式" });
  const images = gallery.locator("img");
  await images.nth(14).waitFor();
  assert.equal(await images.count(), 15);
  await images.evaluateAll(nodes => Promise.all(nodes.map(img => img.decode())));
  assert.ok(await images.evaluateAll(nodes => nodes.every(img => img.naturalWidth > 0 && img.naturalWidth === img.naturalHeight)));
  assert.equal(new Set(await images.evaluateAll(nodes => nodes.map(img => img.src))).size, 15);
  assert.ok(await images.evaluateAll(nodes => nodes.every(img => {
    const rect = img.getBoundingClientRect();
    const zoom = img.closest("button").nextElementSibling.getBoundingClientRect();
    return rect.width > 0 && Math.abs(rect.width - rect.height) < 1 && zoom.bottom <= rect.top;
  })));
  assert.equal(await gallery.getByText("仅手动指定", { exact: true }).count(), 3);
  const unobstructed = async locator => {
    assert.ok(await locator.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return rect.x >= 0 && rect.y >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight &&
        node.scrollWidth <= node.clientWidth + 1 &&
        node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }), String(locator));
  };
  await unobstructed(dialog.locator("section").first());
  await unobstructed(gallery);
  await unobstructed(button("应用 0 个版式"));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: "tests/browser/suite-studio-layouts.png" });
  for (const [name, count] of [["整幅聚焦", 3], ["点缀标注", 5], ["窗带分区", 4], ["拼格矩阵", 3], ["全部", 15]]) {
    await button(`${name} ${count}`).click();
    assert.equal(await images.count(), count);
  }
  await button("放大预览 场景主图＋圆形放大镜").click();
  const zoom = page.getByRole("dialog", { name: "场景主图＋圆形放大镜", exact: true });
  await zoom.waitFor();
  await unobstructed(zoom.locator("img"));
  for (const [ratio, value] of [["1:1", 1], ["3:4", 0.75]]) {
    await button(ratio + " 框线").click();
    const frame = await zoom.locator("svg").boundingBox();
    assert.ok(Math.abs(frame.width / frame.height - value) < 0.01);
    await unobstructed(button(ratio + " 框线"));
  }
  await page.keyboard.press("Escape");
  await zoom.waitFor({ state: "hidden" });
  await dialog.waitFor();
  for (const name of ["微距材质标注", "居中撞色大标题", "氛围大图＋底部三图标", "悬浮数据卡"]) await button(name).click();
  const selected = dialog.getByRole("list", { name: "已选版式" });
  await button("上移 居中撞色大标题").click();
  assert.match(await selected.getByRole("listitem").first().textContent(), /居中撞色大标题/);
  await button("下移 微距材质标注").click();
  assert.match(await selected.getByRole("listitem").nth(2).textContent(), /微距材质标注/);
  assert.ok(await selected.locator("img").evaluateAll(nodes => nodes.length === 4 && nodes.every(img => img.width === 48 && img.height === 48)));
  await unobstructed(selected);
  await unobstructed(button("应用 4 个版式"));
  await button("应用 4 个版式").click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await button("自定义配置").getAttribute("aria-pressed"), "true");
  assert.equal(await page.getByLabel("卖点图张数", { exact: true }).textContent(), "4");
  await button("选择卖点图版式参考").click();
  assert.match(await selected.getByRole("listitem").first().textContent(), /居中撞色大标题/);
  assert.match(await selected.getByRole("listitem").nth(2).textContent(), /微距材质标注/);
  await button("移除 悬浮数据卡").click();
  await dialog.getByText("AI 补齐 1 张").waitFor();
  await button("应用 3 个版式").click();
  await page.route("**/suite/layouts/hero_color_block.webp", route => route.abort());
  await button("选择卖点图版式参考").click();
  await button("居中撞色大标题").getByText("版式示意").waitFor();
  await button("居中撞色大标题").locator("svg").waitFor();
});

test("商品套图：空态、静默草稿、平台联动、七张实图、选中 ZIP 与全屏交付入口", async (t) => {
  let mainChecks = 0;
  const fixture = await offlineStudio(undefined, undefined, async ({ categoryCode }) => {
    if ((categoryCode === "main" && ++mainChecks === 1) || categoryCode === "comparison") {
      return {
        schemaVersion: "visual-qc-v1", verdict: "repair",
        issues: [{ kind: "wrong_port", severity: "severe", description: "接口错位" }],
        repairDirective: "保持原接口位置",
      };
    }
    return { schemaVersion: "visual-qc-v1", verdict: "pass", issues: [] };
  });
  t.after(fixture.close);
  const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1500, height: 940 }, acceptDownloads: true });
  page.setDefaultTimeout(8000);
  await page.goto(fixture.url + "suites/new");
  await page.waitForURL("**/create/suite");
  await page.getByRole("heading", { name: "AI 商品套图", exact: true }).waitFor();
  const showcaseBoard = page.getByRole("group", { name: "AI 商品套图生成实例" });
  await showcaseBoard.waitFor({ state: "visible" });
  const showcaseBadges = await showcaseBoard.locator("figcaption").allTextContents();
  assert.deepEqual(showcaseBadges, [
    "01 主图（白底/合规）",
    "02 场景展示",
    "03 模特场景图",
    "04 细节说明",
    "05 卖点详解",
  ]);
  await page.waitForFunction(
    () => {
      const imgs = Array.from(document.querySelectorAll('[aria-label="AI 商品套图生成实例"] img'));
      return (
        imgs.length === 5 &&
        imgs.every(
          (img) =>
            img.getAttribute("src")?.endsWith(".webp") && img.complete && img.naturalWidth > 0,
        )
      );
    },
    undefined,
    { timeout: 8000 },
  );
  const rootTokens = await page.evaluate(() => {
    const s = getComputedStyle(document.documentElement);
    return {
      accent: s.getPropertyValue("--accent").trim().toLowerCase(),
      bg: s.getPropertyValue("--bg").trim().toLowerCase(),
    };
  });
  assert.equal(rootTokens.accent, "#18181b", `Global --accent must stay #18181b (not overridden by product-reverse.css), got ${rootTokens.accent}`);
  assert.equal(rootTokens.bg, "#fafafa", `Global --bg must stay #fafafa, got ${rootTokens.bg}`);
  await page.screenshot({ path: "tests/browser/suite-studio-empty.png" });
  await page.getByLabel("上传商品原图").setInputFiles("apps/web/public/assets/gan65-product.jpg");
  await page.waitForURL(/\/create\/suite\/[^/]+$/);
  const suiteId = new URL(page.url()).pathname.split("/").pop();
  // Reopening an uploaded draft restores the server image on the same deep link.
  await page.reload();
  await page.getByAltText("gan65-product.jpg", { exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/create/suite/" + suiteId);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await suiteSetting(page, "语言").click();
  const languages = await page.getByRole("option").allTextContents();
  await page.keyboard.press("Escape");
  for (const language of ["日语", "德语", "泰语"]) assert.ok(languages.some(option => option.includes(language)));
  const platform = name => selectSetting(page, "平台", name);
  const platformTip = page.getByRole("button", { name: "主图背景规范说明" });
  const qc = page.getByRole("checkbox", { name: "生图后视觉质检（异常自动纠偏 1 次）" });
  assert.equal(await qc.count(), 0);
  // Legacy visualQc alone must never trigger inspection or a paid repair.
  let submittedQc;
  await page.route("**/api/suites/one-click-generate", route => {
    const body = route.request().postDataJSON();
    submittedQc = body.config.visualQc;
    body.config.visualQc = true;
    return route.continue({ postData: JSON.stringify(body) });
  }, { times: 1 });
  const refine = page.getByRole("checkbox", { name: "白底精修", exact: true });
  const overseasHint = page.getByText("国际站主图将按纯白背景规范生成，数量以主图配置为准。", { exact: true });
  await platform("Amazon");
  assert.equal(await refine.count(), 0);
  assert.equal(await overseasHint.count(), 0);
  await platformTip.click();
  await overseasHint.waitFor({ state: "visible" });
  await page.keyboard.press("Escape");
  await overseasHint.waitFor({ state: "hidden" });
  const sellingPoints = page.getByRole("textbox", { name: "商品卖点与生成要求" });
  assert.equal(await sellingPoints.getAttribute("rows"), "6");
  assert.equal(
    await sellingPoints.getAttribute("placeholder"),
    "建议包含以下信息生成更精准：\n1.产品名称\n2.核心卖点\n3.适用人群\n4.期望场景\n5.具体参数",
  );
  const helpButton = page.getByRole("button", { name: "商品卖点填写说明" });
  assert.equal(await helpButton.getAttribute("aria-controls"), null, "Closed InfoTip must not expose dangling aria-controls");
  await helpButton.focus();
  await helpButton.press("Enter");
  const help = page.locator("#" + await helpButton.getAttribute("aria-controls"));
  await help.waitFor({ state: "visible" });
  assert.match(await help.textContent(), /已确认的商品事实/);
  assert.equal(await helpButton.getAttribute("aria-expanded"), "true");
  await help.click();
  assert.equal(await help.isVisible(), true, "Clicking inside InfoTip popover must keep it open");
  await helpButton.click();
  await help.waitFor({ state: "hidden" });
  await sellingPoints.fill("1. 产品名称：便携键盘\n2. 核心卖点：轻便");
  await page.getByRole("button", { name: "自定义配置", exact: true }).click();
  assert.equal(await page.getByRole("checkbox", { name: /矢量排版/ }).count(), 0);
  for (const [name, n] of [
    ["白底主图", 1],
    ["卖点图", 3],
    ["场景图", 2],
    ["其他", 1],
  ])
    assert.equal(await page.getByLabel(name + "张数", { exact: true }).textContent(), String(n));
  await page.getByRole("button", { name: "增加场景图" }).click();
  await page.getByRole("button", { name: "减少场景图" }).click();
  await page.getByRole("button", { name: "高级设置", exact: true }).click();
  await suiteSetting(page, "分辨率").click();
  assert.deepEqual(await page.getByRole("option").allTextContents(), [
    "1K",
    "2K",
    "4K",
  ]);
  await page.getByRole("option", { name: "4K", exact: true }).click();
  await page.getByText("4K 出图更慢，费用更高，实际像素可能低于 4K 标称值。", { exact: true }).waitFor();
  await selectSetting(page, "分辨率", "1K");
  await page.getByRole("button", { name: "一键生成套图（必出 6 张，另最多 1 张）", exact: true }).click();
  const batch = page.getByRole("region", { name: "生成批次" });
  await batch.locator('[data-status="running"]').waitFor();
  assert.equal(submittedQc, false);
  await page.screenshot({ path: "tests/browser/suite-studio-running.png" });
  await batch.locator('[data-status="completed"]').waitFor({ timeout: 25000 });
  await batch.getByText("便携键盘", { exact: true }).waitFor();
  const cards = batch.locator("[data-result-card]");
  assert.equal(await cards.count(), 7);
  assert.equal(await cards.locator("img").count(), 7);
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.equal(mainChecks, 0);
  const mainCard = cards.first();
  await mainCard.getByRole("button", { name: "核对商品" }).click();
  const repair = mainCard.getByRole("button", { name: "对照原图修复" });
  assert.equal(await repair.getAttribute("title"), "保持原接口位置");
  assert.equal(mainChecks, 1);
  assert.equal(await cards.getByText("已自动纠偏", { exact: true }).count(), 0);
  assert.equal(fixture.calls.filter(call => call.path.endsWith("/generation")).length, 0);
  const repaired = page.waitForResponse(response => response.url().endsWith("/generation"));
  await repair.click();
  assert.deepEqual((await repaired).request().postDataJSON(), { redrawMode: "from_original", additionalPrompt: "保持原接口位置" });
  await repair.waitFor({ state: "hidden" });
  await cards.filter({ hasText: "对比图" }).getByRole("button", { name: "核对商品" }).click();
  const warning = cards.filter({ hasText: "接口错位" });
  await warning.getByText("可点「重绘」调整", { exact: true }).waitFor();
  assert.ok(await warning.getByRole("button", { name: "重绘", exact: true }).isEnabled());
  assert.ok(await warning.getByRole("button", { name: "下载", exact: true }).isEnabled());
  assert.ok(await cards.evaluateAll(elements => elements.every(card => card.scrollWidth <= card.clientWidth)));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await warning.getByRole("checkbox").check();
  await warning.getByRole("checkbox").uncheck();
  await warning.getByRole("button", { name: /^放大/ }).click();
  await page.getByRole("dialog", { name: "规格对比" }).waitFor();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1500, height: 940 });
  const badges = await cards.evaluateAll((elements) => elements.map((card) => {
    const badge = card.querySelector("[data-type-badge]");
    return [badge?.textContent, badge?.title];
  }));
  assert.deepEqual(badges.sort(), [
    ["主图", "便携键盘产品全貌与折叠收纳结构的正面展示"],
    ["卖点图 · 功能", "折叠插脚"], ["卖点图 · 功能", "折叠插脚"], ["卖点图 · 功能", "折叠插脚"],
    ["生活场景图", "桌面充电"], ["生活场景图", "桌面充电"],
    ["对比图", "规格对比"],
  ].sort());
  await batch.getByLabel("全选本批次").check();
  assert.equal(await cards.locator("input:checked").count(), 7);
  await batch.getByLabel("全选本批次").uncheck();
  await cards.first().getByRole("checkbox").check();
  await page.screenshot({ path: "tests/browser/suite-studio-results.png" });
  const dl = page.waitForEvent("download");
  await batch.getByRole("button", { name: "下载所选（1）" }).click();
  const entries = readZipEntries(await readFile(await (await dl).path()));
  assert.equal([...entries.keys()].filter((name) => /\.(png|jpe?g|webp)$/i.test(name)).length, 1);
  assert.match(
    fixture.calls.find((x) => x.path.includes("/delivery/export?")).path,
    new RegExp(`/suites/${suiteId}/delivery/export\\?taskIds=`),
  );
  const statePolls = () =>
    fixture.calls.filter((x) => x.path === `/api/suites/${suiteId}/studio-state`).length;
  const afterCompletion = statePolls();
  await page.waitForTimeout(3200);
  assert.equal(statePolls(), afterCompletion, "终态后不得继续轮询");
  const first = cards.first();
  assert.deepEqual(await first.getByRole("group", { name: "图片操作" }).getByRole("button").allTextContents(), ["下载", "重绘", "图片编辑", "商品还原", "AI 改字", "删除", "核对商品"]);
  await first.getByRole("button", { name: "图片编辑" }).click();
  const dialog = page.getByRole("dialog", { name: "图片编辑器" });
  await dialog.waitFor();
  assert.equal(new URL(page.url()).pathname, `/create/suite/${suiteId}`);
  assert.equal(await dialog.isVisible(), true);
  await dialog.getByRole("button", { name: "关闭图片编辑器" }).click();
  await first.getByRole("button", { name: "AI 改字", exact: true }).click();
  await dialog.getByRole("status").filter({ hasText: "文字识别请求超时" }).waitFor();
  await dialog.getByRole("button", { name: "重新识别" }).click();
  const firstText = dialog.getByRole("button", { name: "折叠插脚", exact: true });
  await firstText.waitFor();
  await dialog.getByRole("button", { name: "放大画布" }).click();
  await dialog.getByRole("button", { name: "放大画布" }).click();
  const lastText = dialog.getByRole("button", { name: "商品型号", exact: true });
  await lastText.click();
  assert.equal(await lastText.getAttribute("aria-pressed"), "true");
  assert.ok(await dialog.locator("[data-testid=canvas-scroll]").evaluate((element) => element.scrollTop > 0));
  await firstText.click();
  assert.equal(await firstText.getAttribute("aria-pressed"), "true");
  const inputs = dialog.locator("[data-testid=text-edit] textarea");
  assert.deepEqual(await inputs.evaluateAll((fields) => fields.map((field) => field.value)), ["折叠插脚", "随身携带", "限时优惠", "商品型号"]);
  const generate = dialog.getByRole("button", { name: "开始生成（新建编辑子卡）" });
  assert.equal(await generate.isDisabled(), true);
  await dialog.getByLabel("翻译目标语言").selectOption("英文");
  await dialog.getByRole("button", { name: "一键翻译", exact: true }).click();
  await page.waitForFunction(() => document.querySelector("[data-testid=text-edit] textarea")?.value === "Foldable plug");
  assert.deepEqual(await inputs.evaluateAll((fields) => fields.map((field) => field.value)), ["Foldable plug", "Portable", "Limited offer", "Model number"]);
  await dialog.getByLabel("新文字：折叠插脚").fill("折叠设计");
  await dialog.getByLabel("新文字：随身携带").fill("轻巧随行");
  await dialog.locator("[data-testid=text-edit]").filter({ hasText: "限时优惠" }).getByRole("button", { name: "删除", exact: true }).click();
  const deletedText = dialog.getByLabel("新文字：限时优惠");
  assert.equal(await deletedText.inputValue(), "");
  await deletedText.fill(" 　");
  await dialog.locator("[data-testid=text-edit]").filter({ hasText: "商品型号" }).getByRole("button", { name: "重置", exact: true }).click();
  await dialog.getByText("已修改 3 条", { exact: true }).waitFor();
  assert.equal(fixture.calls.filter((x) => x.path.endsWith("/operations")).length, 0);
  const submitReq = page.waitForResponse((res) => res.url().includes("/api/image-editor/sessions/") && res.url().endsWith("/submit"));
  await generate.click();
  const submitted = await submitReq;
  assert.equal(submitted.status(), 202);
  await dialog.waitFor({ state: "hidden" });
  assert.equal(new URL(page.url()).pathname, `/create/suite/${suiteId}`);
  const edits = fixture.calls.filter((x) => x.path.endsWith("/operations")).map((x) => x.body.operation);
  assert.deepEqual(edits.map(({ payload }) => [payload.originalText, payload.newText]), [
    ["折叠插脚", "折叠设计"], ["随身携带", "轻巧随行"], ["限时优惠", ""],
  ]);
  assert.equal(edits[2].summary, "删除文字：限时优惠");
  assert.deepEqual(submitted.request().postDataJSON().operationIds, edits.map((item) => item.operationId));
  await batch.getByText("图片已更新", { exact: true }).waitFor({ timeout: 10000 });
  await first.getByRole("button", { name: "重绘", exact: true }).click();
  const redrawDialog = page.getByRole("dialog", { name: "重绘图片" });
  const resolution = redrawDialog.getByLabel("输出分辨率");
  assert.deepEqual(await resolution.locator("option").allTextContents(), ["原分辨率", "1K", "2K", "4K"]);
  await resolution.selectOption("4K");
  await redrawDialog.getByRole("button", { name: "沿当前图微调" }).click();
  await redrawDialog.getByRole("button", { name: "提升质感" }).click();
  await redrawDialog.getByLabel("附加提示词（选填）").fill("增强磨砂纹理");
  const generationRoute = "**/api/suite-tasks/*/generation";
  const submittedKeys = [];
  await page.route(generationRoute, async (route) => {
    submittedKeys.push(route.request().headers()["idempotency-key"]);
    const response = await route.fetch();
    if (submittedKeys.length === 1) {
      assert.equal(response.status(), 202);
      await route.abort("failed");
    } else {
      await route.fulfill({ response });
    }
  });
  await redrawDialog.getByRole("button", { name: "确认重绘" }).click();
  await redrawDialog.getByRole("alert").waitFor();
  const regenReq = page.waitForResponse(
    (res) => res.request().method() === "POST" && res.url().includes("/api/suite-tasks/") && res.url().endsWith("/generation"),
  );
  await redrawDialog.getByRole("button", { name: "确认重绘" }).click();
  const acknowledged = await regenReq;
  assert.deepEqual(acknowledged.request().postDataJSON(), { additionalPrompt: "增强磨砂纹理", redrawMode: "from_current", repairPreset: "design" });
  assert.equal(acknowledged.status(), 200);
  assert.ok(submittedKeys[0]);
  assert.deepEqual(submittedKeys, [submittedKeys[0], submittedKeys[0]]);
  await page.unroute(generationRoute);
  await batch.getByText("图片已更新", { exact: true }).waitFor();
  assert.deepEqual(fixture.calls.find((x) => x.path.endsWith("/tasks/batch-params")).body.generationParams, {
    size: "4K",
  });
  assert.match(
    fixture.calls.find(
      (x) => x.method === "POST" && x.path.startsWith("/api/suite-tasks/") && x.path.endsWith("/generation"),
    ).path,
    /\/generation$/,
  );
  const second = cards.nth(1);
  await second.getByRole("button", { name: "商品还原", exact: true }).click();
  await dialog.getByRole("radio", { name: "使用全部商品原图", checked: true }).waitFor();
  await dialog.locator("[data-testid=restore-inputs] img").first().evaluate((image) => image.decode());
  const restoreRequest = page.waitForResponse((response) => response.url().endsWith("/submit"));
  await dialog.getByRole("button", { name: "还原商品", exact: true }).click();
  const restored = await restoreRequest;
  assert.equal(restored.status(), 202);
  assert.deepEqual((await restored.json()).data.snapshot.attachedInputs, [{ objectKey: "test/suite-product.jpg", role: "product" }]);
  await dialog.waitFor({ state: "hidden" });
  await second.locator('img[src^="/api/image-editor/tasks/"]').waitFor();
  await platform("淘宝");
  assert.equal(await refine.count(), 0);
  await platformTip.click();
  const domesticHint = page.getByText("国内站主图按场景策略生成，不强制白底。", { exact: true });
  await domesticHint.waitFor({ state: "visible" });
  await page.keyboard.press("Escape");
  await domesticHint.waitFor({ state: "hidden" });
  assert.equal(await page.getByLabel("主图张数", { exact: true }).textContent(), "0");
  await platform("eBay");
  await platformTip.click();
  await overseasHint.waitFor({ state: "visible" });
  await page.keyboard.press("Escape");
  await overseasHint.waitFor({ state: "hidden" });
  assert.equal(await page.getByLabel("白底主图张数", { exact: true }).textContent(), "1");
  await batch.getByRole("button", { name: "批次菜单" }).click();
  await page.getByRole("menuitem", { name: "货架预览导出" }).click();
  await page.waitForURL(`**/create/canvas/${suiteId}?view=gallery`);
  await page.getByRole("tab", { name: "成品展示板", selected: true }).waitFor();
  const gallery = page.getByRole("region", { name: "成品交付视图" });
  await gallery.getByRole("button", { name: "一键打包下载 ZIP (7)", exact: true }).waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);
  await page.getByRole("button", { name: "返回套图", exact: true }).click();
  await page.waitForURL(`**/create/suite/${suiteId}`);
  await batch.locator('[data-status="completed"]').waitFor();
  await cards.last().getByRole("button", { name: "删除", exact: true }).click();
  const deleteDialog = page.getByRole("dialog", { name: "删除结果卡" });
  assert.equal(await cards.count(), 7);
  const archived = page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes("/api/suite-tasks/"));
  await deleteDialog.getByRole("button", { name: "确认删除" }).click();
  assert.equal((await archived).request().postDataJSON().status, "archived");
  await deleteDialog.waitFor({ state: "hidden" });
  assert.equal(await cards.count(), 6);
  await page.goBack();
  await page.getByRole("tab", { name: "成品展示板", selected: true }).waitFor();
  await page.goto(fixture.url + "settings");
  await page.getByRole("button", { name: "编辑 离线测试", exact: true }).click();
  const channelDialog = page.getByRole("dialog", { name: "编辑渠道" });
  await channelDialog.waitFor({ state: "visible" });
  assert.equal(await channelDialog.getByRole("button", { name: "尺寸换算说明" }).count(), 0);
  assert.ok(await channelDialog.getByRole("radio", { name: "视频", checked: true }).isChecked());
  await channelDialog.getByRole("group", { name: "gpt-image-2 · 生图" }).getByRole("button", { name: "移除" }).click();
  assert.equal(await channelDialog.getByRole("group", { name: "生图尺寸能力" }).count(), 0);
  await page.getByRole("button", { name: "保存渠道", exact: true }).click();
  await channelDialog.waitFor({ state: "hidden" });
  assert.equal(
    Object.hasOwn(
      fixture.calls.find((x) => x.method === "PUT" && x.path.includes("/channels/")).body.models[0],
      "imageOptions",
    ),
    false,
  );
  await page.getByRole("tab", { name: "偏好设置" }).click();
  const video = page.getByRole("combobox", { name: "默认视频模型" });
  await video.click();
  await page.getByRole("option", { name: "离线测试 · gpt-image-2", exact: true }).click();
  await page.getByRole("button", { name: "保存偏好" }).click();
  await page.getByText("偏好设置已保存", { exact: true }).first().waitFor();
  assert.deepEqual(fixture.calls.find((x) => x.method === "PATCH" && x.path.endsWith("/preferences")).body, {
    video: { channelId: "demo", modelId: "gpt-image-2" },
  });
});

test("1440×900 单卡换版式、秒改文案和按需核对，其他卡仍可操作", async t => {
  let renders = 0, audits = 0;
  const fixture = await offlineStudio(undefined, () => { renders++; return false; }, async input => {
    audits++;
    assert.equal(input.referenceImages.length, 1);
    return { issues: [] };
  });
  t.after(fixture.close);
  const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  page.setDefaultTimeout(15000);
  const button = (name, scope = page) => scope.getByRole("button", { name, exact: true });
  const visible = async locator => {
    await locator.scrollIntoViewIfNeeded();
    assert.ok(await locator.evaluate(node => {
      const r = node.getBoundingClientRect();
      return r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight &&
        node.scrollWidth <= node.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth &&
        node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }), String(locator));
  };
  await page.goto(fixture.url + "create/suite");
  await page.getByLabel("上传商品原图").setInputFiles("apps/web/public/assets/gan65-product.jpg");
  await page.waitForURL(/\/create\/suite\/[^/]+$/);
  await selectSetting(page, "平台", "Amazon");
  await button("预览 / 指定卖点图版式").click();
  await button("居中撞色大标题").click();
  await visible(button("应用 1 个版式"));
  await button("应用 1 个版式").click();
  await page.route("**/api/suites/one-click-generate", route => {
    const body = route.request().postDataJSON();
    body.config.layoutRenderMode = "layered_composite";
    return route.continue({ postData: JSON.stringify(body) });
  });
  const submit = button("一键生成套图（必出 6 张，另最多 1 张）");
  await visible(submit);
  await submit.click();
  await page.locator('[data-status="completed"]').first().waitFor();
  const cards = page.locator("[data-result-card]");
  const card = cards.filter({ hasText: "卖点图 · 功能" }).first();
  await card.getByText("版式：居中撞色大标题").waitFor();
  const change = button("换版式", card);
  await visible(change);
  await change.click();
  const layout = page.getByRole("dialog", { name: "换版式" });
  const gallery = layout.getByRole("group", { name: "内置版式" });
  assert.equal(await gallery.locator("img").count(), 15);
  await visible(gallery);
  await button("氛围大图＋底部三图标", gallery).click();
  assert.equal(await gallery.locator('[aria-pressed=true]').count(), 1);
  const apply = button("确认换版式并生成", layout);
  await visible(apply);
  await apply.click();
  await layout.waitFor({ state: "hidden" });
  assert.ok(await change.isDisabled());
  assert.equal(await card.getAttribute("aria-busy"), "true");
  await card.getByText("正在更新这张图…", { exact: true }).waitFor();
  assert.ok(await button("重绘", cards.first()).isEnabled());
  await card.getByText("版式：氛围大图＋底部三图标").waitFor();
  const edit = button("秒改文案", card);
  await edit.and(page.locator("button:enabled")).waitFor();
  await visible(edit);
  assert.equal(await card.getAttribute("aria-busy"), "false");
  assert.ok(await button("AI 改字", card).isEnabled());
  const before = await card.locator("img").getAttribute("src");
  const count = renders;
  await edit.click();
  const copy = page.getByRole("dialog", { name: "秒改文案" });
  await copy.getByLabel("主标题").fill("收纳方便");
  await copy.getByLabel("副标题").fill("");
  await copy.getByText("当前版式至少保留 1 条卖点", { exact: true }).waitFor();
  const remove = copy.getByRole("button", { name: /^移除卖点 / });
  while (await remove.count() > 1) await remove.last().click();
  assert.equal(await remove.count(), 1);
  assert.ok(await button("移除卖点 1", copy).isDisabled());
  assert.ok(await button("保存文案", copy).isEnabled());
  while (await button("添加卖点", copy).isEnabled()) {
    await button("添加卖点", copy).click();
    await copy.getByPlaceholder("卖点", { exact: true }).last().fill("轻巧");
  }
  await copy.getByLabel("卖点 1", { exact: true }).fill("折叠");
  const save = button("保存文案", copy);
  await visible(save);
  await save.click();
  await copy.waitFor({ state: "hidden" });
  await card.locator("img").evaluate(image => image.decode());
  assert.notEqual(await card.locator("img").getAttribute("src"), before);
  const body = fixture.calls.find(call => call.path.endsWith("/recomposite-text")).body;
  assert.equal(body.subheadline, null);
  assert.equal(body.items.length, 3);
  assert.equal(body.headline, "收纳方便");
  assert.equal(renders, count);
  assert.equal(audits, 0);
  const audit = button("核对商品", card);
  await visible(audit);
  await audit.click();
  await card.getByText("未发现明显结构问题").waitFor();
  assert.equal(audits, 1);
  assert.equal(renders, count);
  assert.ok(await cards.evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth)));
  assert.deepEqual(errors, []);
});

test("已有成图换版或对照原图修复失败，重试按失败记录重放原图、版式和修复指令", async t => {
  let failNext = false;
  const fixture = await offlineStudio(undefined, () => {
    if (!failNext) return false;
    failNext = false;
    return true;
  }, async () => ({
    issues: [{ severity: "severe", kind: "wrong_port", description: "右侧接口错位" }],
    repairDirective: "将错位接口恢复到商品右侧",
  }));
  t.after(fixture.close);
  const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  const button = (name, scope = page) => scope.getByRole("button", { name, exact: true });
  await page.goto(fixture.url + "create/suite");
  await page.getByLabel("上传商品原图").setInputFiles("apps/web/public/assets/gan65-product.jpg");
  await page.waitForURL(/\/create\/suite\/[^/]+$/);
  await selectSetting(page, "平台", "Amazon");
  await button("自定义配置").click();
  for (const group of ["卖点图", "卖点图", "场景图", "场景图", "其他"]) {
    await page.getByRole("button", { name: new RegExp("^减少" + group) }).click();
  }
  await button("选择卖点图版式参考").click();
  await button("居中撞色大标题").click();
  await button("应用 1 个版式").click();
  await page.route("**/api/suites/one-click-generate", route => {
    const body = route.request().postDataJSON();
    body.config.layoutRenderMode = "layered_composite";
    return route.continue({ postData: JSON.stringify(body) });
  });
  await button("一键生成套图（2 张）").click();
  await page.locator('[data-status="completed"]').first().waitFor();
  const card = page.locator("[data-result-card]").filter({ hasText: "卖点图 · 功能" });
  const preview = card.locator("img");
  await button("换版式", card).click();
  await button("氛围大图＋底部三图标").click();
  failNext = true;
  const receipt = page.waitForResponse(res => res.url().endsWith("/relayout"));
  await button("确认换版式并生成").click();
  const { taskId } = (await (await receipt).json()).data;
  const history = async () => (await (await page.request.get(fixture.url + "api/suite-tasks/" + taskId + "/versions")).json()).data;
  async function retryFrozen() {
    const alert = card.getByRole("alert").filter({ hasText: "生成失败" });
    await alert.waitFor();
    const oldPreview = await preview.getAttribute("src");
    const { attempts } = await history();
    const failed = attempts.at(-1);
    assert.equal(failed.status, "failed");
    assert.equal(failed.sourceKind, "original");
    assert.equal(failed.sourceObjectKey, attempts[0].sourceObjectKey);
    assert.equal(failed.contextSnapshot.layeredPlan.layoutId, "ambient_three_icons");
    assert.equal(failed.contextSnapshot.inputImages.at(-1).role, "layout_reference");
    const response = page.waitForResponse(res => res.url().endsWith("/generation-attempts/" + failed.id + "/retry"));
    await button("重试", card).click();
    assert.equal((await response).status(), 202);
    await card.getByText("正在更新这张图…").waitFor();
    assert.equal(await alert.count(), 0);
    await button("秒改文案", card).and(page.locator("button:enabled")).waitFor();
    assert.notEqual(await preview.getAttribute("src"), oldPreview);
    const replay = (await history()).attempts.at(-1);
    assert.equal(replay.status, "succeeded");
    assert.notEqual(replay.id, failed.id);
    assert.equal(replay.sourceObjectKey, failed.sourceObjectKey);
    assert.deepEqual(replay.contextSnapshot.inputImages, failed.contextSnapshot.inputImages);
    assert.deepEqual(replay.contextSnapshot.layeredPlan, failed.contextSnapshot.layeredPlan);
    assert.deepEqual(replay.promptSnapshot, failed.promptSnapshot);
    return replay;
  }
  await retryFrozen();
  await card.getByText("版式：氛围大图＋底部三图标").waitFor();
  await button("核对商品", card).click();
  await card.getByText("右侧接口错位").waitFor();
  failNext = true;
  await button("对照原图修复", card).click();
  const repair = await retryFrozen();
  assert.equal(repair.promptSnapshot.redrawMode, "from_original");
  assert.match(repair.promptSnapshot.providerPrompt, /将错位接口恢复到商品右侧/);
});

test("1440×900 帮写、国内零主图、补图克隆和成品交付无遮挡", async t => {
  const fixture = await offlineStudio();
  t.after(fixture.close);
  const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  page.setDefaultTimeout(10000);
  const button = name => page.getByRole("button", { name, exact: true });
  const visible = async locator => {
    await locator.scrollIntoViewIfNeeded();
    assert.ok(await locator.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight &&
        document.documentElement.scrollWidth <= innerWidth && node.scrollWidth <= node.clientWidth + 1 &&
        node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    }), String(locator));
  };
  await page.goto(fixture.url + "create/suite");
  await visible(page.getByRole("link", { name: "前往配置模型渠道" }));
  assert.ok(await button("AI 帮写").isDisabled());
  const upload = page.getByLabel("上传商品原图");
  await upload.setInputFiles("apps/web/public/assets/gan65-product.jpg");
  await page.waitForURL(/\/create\/suite\/[^/]+$/);
  const source = page.url();
  await page.getByAltText("gan65-product.jpg", { exact: true }).waitFor();
  await visible(button("一键生成套图（最多 7 张）"));
  await selectSetting(page, "平台", "淘宝");
  assert.equal(await suiteSetting(page, "语言").textContent(), "中文");
  assert.match(await button("高级设置").textContent(), /中国/);
  await button("高级设置").click();
  await selectSetting(page, "品类偏好", "3C数码");
  await button("无字").click();
  await visible(button("无字"));
  await button("高级设置").click();
  const draft = page.getByLabel("商品卖点与生成要求");
  await draft.fill("示例草稿");
  await visible(button("AI 帮写"));
  await button("AI 帮写").click();
  await button("撤销帮写").waitFor();
  assert.match(await draft.inputValue(), /折叠插脚/);
  await button("撤销帮写").click();
  assert.equal(await draft.inputValue(), "示例草稿");
  await button("自定义配置").click();
  assert.equal(await page.getByLabel("主图张数", { exact: true }).textContent(), "0");
  assert.equal(await page.getByLabel("其他张数", { exact: true }).textContent(), "2");
  await button("减少其他").click();
  const submit = button("一键生成套图（必出 5 张，另最多 1 张）");
  await submit.click();
  const batch = page.getByRole("region", { name: "生成批次" });
  await batch.locator('[data-status="completed"]').waitFor();
  const all = button("下载全部（6 张）");
  await visible(all);
  const zip = async locator => {
    const download = page.waitForEvent("download");
    await locator.click();
    return readZipEntries(await readFile(await (await download).path()));
  };
  assert.equal([...(await zip(all)).keys()].filter(name => /\.png$/.test(name)).length, 6);
  await button("按平台规格导出").click();
  assert.equal(await page.getByRole("menuitem").count(), 4);
  await zip(page.getByRole("menuitem", { name: /淘宝/ }));
  assert.ok(fixture.calls.some(call => call.path.includes("preset=taobao")));
  assert.ok((await zip(button("详情长图"))).has("detail/00_detail_long_stitched.png"));
  await visible(page.getByRole("link", { name: "货架预览", exact: true }));
  await batch.locator("summary").click();
  await batch.getByText("指定品类 · 3C数码").waitFor();
  assert.equal(await batch.locator('[aria-label^="色板 "] > span').count(), 3);
  await upload.setInputFiles("apps/web/public/assets/gan65-product-tight.jpg");
  await page.getByAltText("gan65-product-tight.jpg", { exact: true }).waitFor();
  assert.equal(page.url(), source);
  await button("AI 帮写").click();
  await button("撤销帮写").waitFor();
  const mixed = fixture.calls.filter(call => call.path.endsWith("/ai-write")).at(-1).body;
  assert.equal(mixed.inputImageIds.length, 1);
  assert.match(mixed.images[0], /^data:image\/jpeg;base64,/);
  await submit.click();
  await page.waitForURL(url => url.href !== source && url.pathname.startsWith("/create/suite/"));
  await batch.locator('[data-status="completed"]').waitFor();
  assert.equal(await page.getByRole("group", { name: /^已选原图 / }).count(), 2);
  await page.goto(source);
  await batch.locator('[data-status="completed"]').waitFor();
  assert.equal(await page.getByRole("group", { name: /^已选原图 / }).count(), 1);
  assert.deepEqual(errors, []);
});

test("六图历史批次移一补一后，编辑同款、切换批次和刷新都恢复原有六图", async t => {
  const fixture = await offlineStudio();
  t.after(fixture.close);
  const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  const button = name => page.getByRole("button", { name, exact: true });
  const originals = page.getByRole("group", { name: /^已选原图 / });
  const upload = page.getByLabel("上传商品原图");
  const files = await Promise.all(Array.from({ length: 6 }, async (_, i) => ({
    name: `original-${i}.png`, mimeType: "image/png",
    buffer: await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: i * 40, g: 140, b: 240 } } }).png().toBuffer(),
  })));
  const first = page.getByAltText(files[0].name, { exact: true });
  const extra = page.getByAltText("gan65-product-tight.jpg", { exact: true });
  const checkRestored = async () => {
    await page.getByRole("region", { name: "生成批次" }).locator('[data-status="completed"]').waitFor();
    await first.waitFor();
    assert.equal(await originals.count(), 6);
    assert.equal(await extra.count(), 0);
    assert.ok(await button("AI 帮写").isEnabled());
  };
  const replaceFirst = async () => {
    await button("移除 " + files[0].name).click();
    await page.locator('input[aria-label="上传商品原图"]:enabled').waitFor();
    await upload.setInputFiles("apps/web/public/assets/gan65-product-tight.jpg");
    await extra.waitFor();
    assert.equal(await first.count(), 0);
    assert.equal(await originals.count(), 6);
    assert.equal(await page.evaluate(() => Object.keys(localStorage).some(key => key.includes("suite-studio:supplements"))), false);
  };
  const selectBatch = async url => {
    await button("生成记录").click();
    await page.locator(`[data-history-item="${new URL(url).pathname.split("/").at(-1)}"]`).click();
    await page.waitForURL(url);
    await checkRestored();
  };
  await page.route("**/api/platforms", async route => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, data: body.data.filter(platform => platform.code === "taobao") } });
  });
  await page.goto(fixture.url + "create/suite");
  await upload.setInputFiles(files);
  await originals.nth(5).waitFor();
  await button("自定义配置").click();
  assert.equal(await page.getByLabel("主图张数", { exact: true }).textContent(), "0");
  await button("增加主图").click();
  assert.equal(await page.getByLabel("主图张数", { exact: true }).textContent(), "1");
  await button("减少其他").click();
  assert.equal(await page.getByLabel("其他张数", { exact: true }).textContent(), "1");
  const submit = button("一键生成套图（必出 6 张，另最多 1 张）");
  await submit.click();
  await checkRestored();
  const source = page.url();
  await replaceFirst();
  await button("批次菜单").click();
  await page.getByRole("menuitem", { name: "编辑同款配置" }).click();
  await checkRestored();
  await submit.click();
  await page.waitForURL(url => url.href !== source && url.pathname.startsWith("/create/suite/"));
  await checkRestored();
  const second = page.url();
  await replaceFirst();
  await selectBatch(source);
  await selectBatch(second);
  await replaceFirst();
  await page.reload();
  await checkRestored();
  await button("AI 帮写").click();
  await button("撤销帮写").waitFor();
  const request = fixture.calls.filter(call => call.path.endsWith("/ai-write")).at(-1).body;
  assert.equal(request.inputImageIds.length, 6);
  assert.equal(request.images, undefined);
});

test("旧版结构计划模板失败时显示中文发布指引", async (t) => {
  const fixture = await offlineStudio("general-structure-plan.md");
  t.after(fixture.close);
  const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(fixture.url + "create/suite");
  await page.getByLabel("上传商品原图").setInputFiles("apps/web/public/assets/gan65-product.jpg");
  await page.waitForURL(/\/create\/suite\/[^/]+$/);
  await page.getByRole("button", { name: /^一键生成套图/ }).click();
  const batch = page.getByRole("region", { name: "生成批次" });
  const failed = batch.locator('[data-status="failed"]');
  const guidance = batch.getByText("请先在模板库发布最新版结构计划模板，再生成套图。", { exact: true });
  await failed.waitFor();
  await guidance.waitFor();
  await batch.getByRole("button", { name: "从失败阶段重试" }).waitFor();
  assert.doesNotMatch(await batch.innerText(), /PLAN_TEMPLATE_OUTDATED/);

  const suiteId = new URL(page.url()).pathname.split("/").pop();
  await page.route(`**/api/suites/${suiteId}/studio-state`, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.data.pipeline.errorMessage = "PLAN_TEMPLATE_OUTDATED";
    await route.fulfill({ response, json });
  });
  await page.reload();
  await failed.waitFor();
  await guidance.waitFor();
  assert.doesNotMatch(await batch.innerText(), /PLAN_TEMPLATE_OUTDATED/);
});

test("零张欠配：卖点图和场景图都显示缺失事实并允许置零续跑", async (t) => {
  const fixture = await offlineStudio();
  t.after(fixture.close);
  const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const id = 'paused-review';
  await page.route(`**/api/suites/${id}/studio-state`, route => route.fulfill({json:{data:{
    suite:{id,name:'暂停的批次',createdAt:'2026-11-21T09:00:00Z'},
    pipeline:{status:'waiting_human_input',currentPhase:'structure_planning',config:{mode:'custom'}},
    inputImages:[],cards:[],progress:{completed:0,total:0,percent:0},
    planning:{notGeneratedReasons:[],snapshot:{structure:{categoryAllocations:[
      {category:'feature_benefit',count:0,missingFacts:['缺少材质信息']},
      {category:'lifestyle_use',count:0,missingFacts:['缺少使用场景']},
      {category:'size_scale',count:0,missingFacts:['辅助图尺寸未提供']},
    ]}}},
  }}}));
  await page.goto(fixture.url+`create/suite/${id}`);
  const batch=page.getByRole('region',{name:'生成批次'});
  await batch.getByText('补充商品事实后继续',{exact:true}).waitFor();
  assert.match(await batch.innerText(),/缺少材质信息/);
  assert.match(await batch.innerText(),/缺少使用场景/);
  assert.doesNotMatch(await batch.innerText(),/辅助图尺寸未提供/);
  for (const group of ['卖点图','场景图']) {
    assert.equal(await batch.getByRole('button',{name:`将${group}改为 0 张并继续`}).isVisible(),true);
  }
});

test("从生成记录恢复套图，单张直接重试后只补齐剩余卡片", async t => {
  let failing = true;
  const gate = Promise.withResolvers();
  let pauseBatch = false;
  const fixture = await offlineStudio(undefined, async () => {
    if (pauseBatch) await gate.promise;
    return failing;
  });
  t.after(() => gate.resolve());
  t.after(fixture.close);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const button = name => page.getByRole("button", { name, exact: true });
  await page.goto(fixture.url + "create/suite");
  await page.getByLabel("上传商品原图").setInputFiles("apps/web/public/assets/gan65-product.jpg");
  await page.waitForURL(/\/create\/suite\/[^/]+$/);
  const id = new URL(page.url()).pathname.split("/").at(-1);
  await button("自定义配置").click();
  await button("一键生成套图（必出 6 张，另最多 1 张）").click();
  await button("一键重试未完成图片（7 张）").waitFor();
  await button("＋ 新建套图").click();
  await button("生成记录").click();
  const record = page.locator(`[data-history-item="${id}"]`);
  await record.getByText("失败", { exact: true }).click();
  const card = page.locator("[data-result-card]").first();
  await card.getByText("生成失败", { exact: true }).waitFor();
  await card.getByText("套图图片生成失败", { exact: true }).waitFor();
  await card.getByRole("button", { name: "重绘", exact: true }).waitFor();
  const retry = card.getByRole("button", { name: "重试", exact: true });
  await page.route("**/api/suite-tasks/*/generation", route => route.fulfill({
    status: 503, json: { error: { code: "IMAGE_MODEL_NOT_CONFIGURED", message: "尚未配置默认生图模型" } },
  }), { times: 1 });
  await retry.click();
  await card.getByRole("link", { name: "前往配置模型渠道" }).waitFor();
  failing = false;
  await retry.click();
  assert.equal(await page.getByRole("dialog").count(), 0);
  await button("一键重试未完成图片（6 张）").waitFor();
  await button("生成记录").click();
  await record.getByText("部分失败", { exact: true }).click();
  pauseBatch = true;
  await button("一键重试未完成图片（6 张）").click();
  await page.locator('[data-status="running"]').waitFor();
  await button("生成记录").click();
  await record.getByText("运行中", { exact: true }).waitFor();
  gate.resolve();
  await record.getByText("完成", { exact: true }).click();
  await page.locator('[data-status="completed"]').waitFor();
  assert.equal(await page.locator("[data-result-card] img").count(), 7);
  assert.deepEqual(fixture.calls.find(c => c.path.endsWith("/resume")).body, { action: "retry_failed" });
  await button("生成记录").click();
  await record.getByText("完成", { exact: true }).waitFor();
});
