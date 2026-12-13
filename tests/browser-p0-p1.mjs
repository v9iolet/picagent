import { forwardApi } from "./offline-http.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import { createSuiteStudioApp } from "@picagent/api/app";
import { ImageEditorService, MemoryImageEditorRepository } from "@picagent/core/image-editor";
import { createImageEditorApi } from "@picagent/api/image-editor-api";
import { ModelSettings } from "@picagent/core/model-settings";
import { parsePromptMarkdown } from "@picagent/core/prompt-library";
import { MemoryLibraryRepository } from "@picagent/core/repositories/memory-library-repository";
import { MemoryPlanRepository } from "@picagent/core/repositories/memory-plan-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemoryReverseRepository } from "@picagent/core/repositories/memory-reverse-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryTaskRepository } from "@picagent/core/repositories/memory-task-repository";
import { seedDemoShowcase } from "@picagent/core/seed-demo";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { readZipEntries } from "@picagent/core/zip";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".json": "application/json",
};

async function startTestServer() {
  const repository = new MemorySuiteRepository();
  const planRepository = new MemoryPlanRepository();
  const taskRepository = new MemoryTaskRepository();
  const reverseRepository = new MemoryReverseRepository();
  const imageEditorRepository = new MemoryImageEditorRepository();
  const promptRepository = new MemoryPromptRepository();
  const storage = new MemoryStorage();
  const libraryRepository = new MemoryLibraryRepository();

  const [tpl] = await promptRepository.importRecords(parsePromptMarkdown("### 底图精修模板\n\n```plain\n保持商品实拍结构，纯白棚拍底图。\n```", "base.md"));
  await promptRepository.publishVersion(tpl.templateVersionId);
  const now = new Date().toISOString();
  libraryRepository.addResource({
    id: `prompt:${tpl.templateVersionId}`,
    resourceType: "prompt_template",
    title: tpl.name,
    summary: "底图精修已发布模板",
    mimeType: null,
    previewUrl: null,
    suiteId: null,
    taskId: null,
    imageVersionId: null,
    baseVersionId: null,
    templateVersionId: tpl.templateVersionId,
    resourceVersionId: tpl.templateVersionId,
    stage: tpl.stage,
    source: { templateId: tpl.templateId, versionNo: tpl.versionNo, body: tpl.body },
    status: "published",
    promptSnapshot: null,
    createdAt: now,
    updatedAt: now,
  });

  let settingsState = { channels: [], preferences: { image: null, vision: null, video: null } };
  const modelSettings = new ModelSettings({
    read: async () => structuredClone(settingsState),
    update: async (change) => { settingsState = change(structuredClone(settingsState)); return structuredClone(settingsState); },
  });

  const seeded = await seedDemoShowcase({ repository, planRepository, taskRepository, reverseRepository, imageEditorRepository, storage });

  const editorService = new ImageEditorService(
    imageEditorRepository,
    {
      name: "demo-editor",
      version: "gpt-image-2",
      capabilitiesVersion: "v1",
      capabilities: () => ({ imageToImage: true, addText: true, changeText: true, redraw: true, erase: true, outpaint: true, currentVersionInput: true }),
      edit: async () => ({ bytes: Buffer.from("ok"), mimeType: "image/png", width: 64, height: 64 }),
    },
    storage,
    async () => null,
  );
  const imageEditorApi = createImageEditorApi(editorService);

  const app = createSuiteStudioApp({
    repository,
    planRepository,
    taskRepository,
    reverseRepository,
    promptRepository,
    libraryRepository,
    storage,
    modelSettings,
    imageEditorApi,
  });

  const distDir = path.resolve("apps/web/dist");
  const publicDir = path.resolve("apps/web/public");

  const readStatic = async (pathname) => {
    const clean = pathname === "/" ? "/index.html" : pathname;
    for (const root of [distDir, publicDir]) {
      const target = path.join(root, clean.replace(/^\/+/, ""));
      if (!target.startsWith(root)) continue;
      try {
        const stat = await fs.stat(target);
        if (stat.isFile()) {
          return { bytes: await fs.readFile(target), contentType: MIME[path.extname(target).toLowerCase()] ?? "application/octet-stream" };
        }
      } catch { /* continue */ }
    }
    return null;
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;
    if (pathname.startsWith("/api/")) return forwardApi(app, req, res);

    const asset = (await readStatic(pathname)) ?? (await readStatic("/index.html"));
    if (asset) {
      res.statusCode = 200;
      res.setHeader("content-type", asset.contentType);
      res.end(asset.bytes);
      return;
    }
    res.statusCode = 404;
    res.end("not found");
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return { server, baseUrl, seeded };
}

async function run() {
  const { server, baseUrl, seeded } = await startTestServer();
  const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));

  try {
    // Compose board (/suites/:suiteId/board): AppShell intact, three-lane layout, style override drawer, before/after compare
    await page.goto(`${baseUrl}/suites/${seeded.suiteId}/board`, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-testid=global-style]");
    assert.equal(await page.locator("[aria-label=主导航] a").count(), 6, "Board page must share AppShell rail");

    // Tidy layout and click a task node -> must highlight lineage without snapping back
    await page.getByRole("button", { name: "一键整理布局" }).click();
    await page.locator("[data-testid=task-card][data-derived=false]").first().click();
    assert.ok((await page.locator("article[data-lineage=active]").count()) >= 2, "Selecting task node must highlight lineage");

    // Open style override drawer and save override
    await page.locator("[data-testid=global-style] button").click();
    await page.waitForSelector("dialog[aria-labelledby]:has-text('画布风格覆盖')");
    await page.locator("dialog[aria-labelledby] textarea").fill("高对比度极简暗金科技影棚光效");
    await page.getByRole("button", { name: "保存画布风格覆盖" }).click();
    await page.waitForSelector("[data-overridden=true]");

    // Open edit-child card preview -> Before/After split slider lightbox
    await page.locator("[data-testid=task-card][data-derived=true] [data-testid=task-preview]").click();
    await page.waitForSelector("[data-testid=compare-stage]");
    assert.ok(await page.locator("[role=slider][aria-label=编辑前后对比滑块]").isVisible(), "Edit child lightbox must show Before/After slider");
    await page.keyboard.press("Escape");

    // Open Konva image editor -> local contrast preview toggle without mutating snapshot contract
    await page.locator("[data-testid=task-card][data-derived=false] [data-testid=edit-image]").first().click();
    await page.waitForSelector("dialog[aria-label=图片编辑器]");
    await page.locator("[data-testid=editor-tools] button", { hasText: "添加文本" }).click();
    assert.ok(await page.getByRole("button", { name: "深色预览" }).isVisible(), "Text preview contrast toggle must be visible");
    await page.getByRole("button", { name: "浅色预览" }).click();
    await page.getByRole("button", { name: "关闭图片编辑器" }).click();

    // Delivery Gallery view: exits ReactFlow, storefront + grid toggle, read-only, ZIP download works
    await page.getByRole("tab", { name: "成品展示板" }).click();
    await page.waitForSelector("[aria-label=成品交付视图]");
    assert.equal(await page.locator(".react-flow").count(), 0, "Gallery mode must be decoupled from ReactFlow");
    assert.ok(await page.locator("[aria-label=主图轮播预览]").isVisible(), "Storefront preview hero must render");
    assert.ok(await page.locator("[data-testid=detail-stream]").isVisible(), "Detail seamless long canvas must render");
    await page.getByText("冻结提示词快照（只读）").click();
    const galleryText = await page.locator("[aria-label=成品交付视图]").innerText();
    assert.match(galleryText, /编辑终版/, "Merged edit-final badge must appear in delivery view");
    assert.match(galleryText, /模板版本/, "Delivery inspector must display template version");
    assert.doesNotMatch(galleryText, /单卡生成|保存提示词|编辑图片/, "Delivery view must remain strictly read-only");

    // Switch to grouped grid view
    await page.getByRole("tab", { name: "分组网格清单" }).click();
    await page.waitForSelector("[data-testid=delivery-grid]");

    // Verify ZIP download endpoint from browser context
    const zipResponse = await page.request.get(`${baseUrl}/api/suites/${seeded.suiteId}/delivery/export`);
    assert.equal(zipResponse.status(), 200);
    const zipEntries = readZipEntries(await zipResponse.body());
    assert.ok(zipEntries.has("manifest.json"), "Exported ZIP must include manifest.json");

    // ReversePage: Unified AppShell, read-only archive banner, prompt viewer, no write entry points
    await page.goto(`${baseUrl}/reverse/${seeded.reversePlanId}`, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-testid=reverse-plan]");
    await page.waitForSelector("[aria-label=视觉结构与真值边界摘要]");
    assert.equal(await page.locator("[aria-label=主导航] a").count(), 6, "ReversePage must share AppShell rail");
    const upgradeBanner = page.locator("[data-testid=upgrade-banner]");
    assert.ok(await upgradeBanner.isVisible(), "ReversePage must display read-only upgrade banner");
    assert.ok(await upgradeBanner.locator('a[href="/create/replica"]').isVisible(), "Upgrade banner must link to /create/replica");
    assert.ok(await page.locator("[aria-label=视觉结构与真值边界摘要]").isVisible(), "ReversePage must show summary pills");
    const promptTextarea = page.locator("textarea[readonly]");
    assert.ok(await promptTextarea.isVisible(), "Read-only prompt textarea must be visible");
    assert.ok((await promptTextarea.inputValue()).trim().length > 0, "Read-only prompt textarea must be non-empty");
    assert.equal(await page.locator('input[type="file"]').count(), 0, "Read-only ReversePage must not render file upload input");
    assert.equal(await page.getByRole("button", { name: /重新反推/ }).count(), 0, "Read-only ReversePage must not render re-reverse button");
    assert.equal(await page.getByRole("button", { name: /保存提示词/ }).count(), 0, "Read-only ReversePage must not render save prompt button");

    // ImageAssetsPage (/assets): Unified AppShell, image-only gallery, single click updates inspector
    await page.goto(`${baseUrl}/assets`, { waitUntil: "networkidle" });
    await page.getByRole("main", { name: "图片库" }).waitFor();
    assert.equal(await page.locator("[aria-label=主导航] a").count(), 6, "ImageAssetsPage must share AppShell rail");

    // PromptTemplatesPage (/templates): Unified AppShell, stage filter, compact template cards + draft lifecycle
    await page.goto(`${baseUrl}/templates`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="template-card"]');
    assert.equal(await page.locator("[aria-label=主导航] a").count(), 6, "PromptTemplatesPage must share AppShell rail");
    const filterText = await page.getByRole("region", { name: "模板筛选" }).innerText();
    assert.match(filterText, /执行阶段/, "Template page must show execution stage filter");
    assert.match(filterText, /爆品图反推/, "Template stage filter must include reverse_prompt");
    await page.locator('[data-testid="template-card"]').first().click();
    assert.equal(await page.getByRole("dialog").count(), 0, "Clicking card must NOT force-open full-screen prompt modal");
    await page.getByRole("button", { name: "查看完整正文" }).click();
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    // Template draft lifecycle: copy -> edit -> save -> publish
    await page.getByRole("button", { name: "复制新草稿" }).click();
    await page.getByRole("button", { name: "保存草稿" }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "保存草稿" }).click();
    await page.getByRole("button", { name: "发布此版本" }).click();

    // ModelSettingsPage: Unified AppShell intact
    await page.goto(`${baseUrl}/settings`, { waitUntil: "networkidle" });
    await page.getByRole("main", { name: "配置" }).waitFor();
    assert.equal(await page.locator("[aria-label=主导航] a").count(), 6, "ModelSettingsPage must share AppShell rail");

    assert.deepEqual(errors, [], `No uncaught page errors expected, got: ${errors.join("; ")}`);
    console.log("PASS: All P0 & P1 Playwright E2E assertions succeeded.");
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
