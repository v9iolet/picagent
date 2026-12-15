import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { ModelSettings, type ModelSettingsState } from "@picagent/core/model-settings";
import { GptImageProvider } from "@picagent/core/providers/gpt-image-provider";
import { MemoryPipelineRepository } from "@picagent/core/repositories/memory-pipeline-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { createSuiteStudioApp } from "@picagent/api/app";
import { InlineTestQueueAdapter } from "@picagent/core/queue/inline";
import type { AuthService } from "@picagent/core/auth/auth-service";
import { getCurrentActor, runWithOwnerUserId, type RequestActor } from "@picagent/core/auth/request-actor";
import { createRoleSessions } from "./role-sessions-fixture.js";
import { waitUntil } from "./wait-until.js";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemoryPlanRepository } from "@picagent/core/repositories/memory-plan-repository";
import { MemoryCategoryPromptRepository } from "@picagent/core/repositories/memory-category-prompt-repository";
import { MemoryTaskRepository } from "@picagent/core/repositories/memory-task-repository";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import pg from "pg";
import { PostgresPipelineRepository } from "@picagent/core/repositories/postgres-pipeline-repository";
import { readZipEntries } from "@picagent/core/zip";
import type { AppResponse, SuiteStudioApp } from "@picagent/api/app";
import type { ProductTopology, VisualQcLlmInput, CategoryPromptLlmInput, ImageEditRequest, PlanLlmInput, SuitePipelineRun } from "@picagent/core/types";

const originalFact = "轻量化铝合金机身";
const addedFact = "支持 IP67 防水";
const oneCard = { platform: "淘宝", counts: { main: 1, selling_points: 0, lifestyle: 0, other: 0 } };
const sceneCards = { ...oneCard, counts: { ...oneCard.counts, lifestyle: 1 } };
const twoCards = { ...oneCard, counts: { ...oneCard.counts, selling_points: 1 } };


async function pipelineFixture(options: {
  modelSettings?: ModelSettings;
  missingFacts?: boolean;
  maxMissingFacts?: boolean;
  providerFails?: boolean;
  inspectGeneratedImage?: (input: VisualQcLlmInput) => Promise<unknown>;
  beforeImage?: (call: number) => Promise<void>;
  providerEdit?: (call: number, defaultResult: { bytes: Buffer; mimeType: string }, request: ImageEditRequest) => Promise<{ bytes: Buffer; mimeType: string }>;
  imageGenerationConcurrency?: number;
  imageRetryDelayMs?: number;
  beforeCategory?: (call: number, input: CategoryPromptLlmInput) => Promise<void>;
  structureTemplate?: string;
  beforePlan?: (input: PlanLlmInput) => void;
  publishCategoryTemplate?: boolean;
  imageCount?: number;
  multiReference?: boolean;
  cable?: boolean;
  scopedAnchors?: boolean;
  featurePrompt?: string;
  overlayCopy?: string[];
  smartMissing?: boolean;
  quality?: "low" | "medium" | "high";
  supportsMultipleImages?: boolean;
  materialCount?: number;
  legacyVisualInputs?: "both" | "structure";
} = {}) {
  const repository = new MemorySuiteRepository();
  const storage = new MemoryStorage();
  const prompts = new MemoryPromptRepository();
  for (const name of [
    options.structureTemplate ?? "general-structure-plan-groups.md",
    ...(options.publishCategoryTemplate === false ? [] : ["general-category-prompt-groups.md"]),
    "general-base-refine.md", "general-listing-copy.md",
  ]) {
    const record = parseNormalizedPromptMarkdown(await readFile(new URL(`../prompt/normalized/${name}`, import.meta.url), "utf8"), name);
    if (options.legacyVisualInputs === "both" || (options.legacyVisualInputs === "structure" && record.stage === "structure_plan")) {
      record.inputSchema = record.inputSchema.filter(({ key }) => key !== "visual_style" && key !== "selling_point_layouts");
    }
    const [version] = await prompts.importRecords([record]);
    await prompts.publishVersion(version.templateVersionId);
  }
  const suite = await repository.createSuite("流水线测试");
  const bytes = await sharp({ create: { width: 16, height: 16, channels: 3, background: "white" } }).png().toBuffer();
  const imageIds = Array.from({ length: options.imageCount ?? 1 }, () => randomUUID());
  for (const [index, id] of imageIds.entries()) {
    const originalKey = `suites/${suite.id}/inputs/${id}/original`;
    const thumbKey = `suites/${suite.id}/inputs/${id}/thumbnail`;
    await storage.put({ key: originalKey, bytes, contentType: "image/png" });
    await storage.put({ key: thumbKey, bytes, contentType: "image/png" });
    await storage.put({ key: originalKey.replace(/\/original$/, "/generation-input.jpg"), bytes, contentType: "image/jpeg" });
    await repository.createInputImage({ id, suiteId: suite.id, ordinal: index + 1, originalObjectKey: originalKey, thumbnailObjectKey: thumbKey, sha256: randomUUID().replaceAll("-", "").padEnd(64, "0"), width: 16, height: 16, mimeType: "image/png", originalFilename: "商品.png", currentBaseVersionId: null, createdAt: new Date().toISOString() });
  }
  const pipeline = new MemoryPipelineRepository();
  let providerFails = Boolean(options.providerFails);
  const imageRequests: ImageEditRequest[] = [];
  let providerCalls = 0;
  const planRepository = new MemoryPlanRepository();
  const categoryPromptRepository = new MemoryCategoryPromptRepository();
  const taskRepository = new MemoryTaskRepository();
  const supplements: string[] = [];
  let categoryCalls = 0, listingCalls = 0;
  const createApp = (authService?: AuthService, modelSettings = options.modelSettings) => createSuiteStudioApp({
    modelSettings,
    authService, repository, storage, pipelineRepository: pipeline, promptRepository: prompts,
    planRepository, categoryPromptRepository, taskRepository,
    imageGenerationConcurrency: options.imageGenerationConcurrency,
    imageRetryDelayMs: options.imageRetryDelayMs ?? 0,
    provider: { supportsMultipleImages: options.supportsMultipleImages, async edit(request) {
      imageRequests.push(request);
      providerCalls += 1;
      if (options.providerEdit) return options.providerEdit(providerCalls, { bytes, mimeType: "image/png" }, request);
      await options.beforeImage?.(providerCalls);
      if (providerFails) throw new Error("IMAGE_PROVIDER_FAILED");
      return { bytes, mimeType: "image/png" };
    } },
    platformRepository: {
      find: async (value) => ({
        code: value, name: value, marketScope: value === "eBay" ? "overseas" : "domestic",
        mainImageBackground: value === "Amazon" ? "pure_white_required" : "white_preferred",
        listingCopyRules: { titleMaxLength: 80, maxBulletPoints: 5, supportsSearchTerms: false, forbiddenWords: [] },
        mainImageStrategy: "", galleryStrategy: "", textStrategy: "", modelStrategy: "", sourceNote: "", sortOrder: 1,
      }),
      listEnabled: async () => [],
    },
    llmClient: {
      provider: "fake", model: "fake", isFake: true,
      inspectGeneratedImage: options.inspectGeneratedImage,
      async generatePlan(input) {
        if (input.flow === "listing-copy") {
          listingCalls++;
          return { schemaVersion: "listing-copy-v1", title: "杯子", description: "", bulletPoints: [], missingFacts: [] };
        }
        options.beforePlan?.(input);
        const supplement = String(input.dynamicInput.human_supplement ?? "");
        supplements.push(supplement);
        const categories: string[] = JSON.parse(String(input.dynamicInput.selected_detail_categories));
        const missingCategory = options.smartMissing && ["feature_benefit", "lifestyle_use"].find(code => categories.includes(code));
        const missing = missingCategory || options.missingFacts && ![originalFact, addedFact].every((fact) => supplement.includes(fact));
        const imageId = input.inputImageIds[0];
        const sourceImageIds = options.multiReference ? input.inputImageIds : [imageId];
        const groups = input.dynamicInput.category_groups ? JSON.parse(String(input.dynamicInput.category_groups)) : null;
        const details = groups?.selling_points.count ?? 0;
        const lifestyle = groups?.lifestyle.count ?? 0;
        const materialCount = options.materialCount ?? 0;
        return {
          schemaVersion: "suite-structure-plan-v2", status: missing ? "NEEDS_HUMAN_INPUT" : "READY_FOR_REVIEW",
          ...(options.multiReference && { productTopology: {
            imageRoles: sourceImageIds.map(id => ({ imageId: id, view: id === imageId ? "正面" : "细节", isHeroCandidate: id === imageId })),
            structuralAnchors: options.scopedAnchors
              ? sourceImageIds.map((id, index) => ({ text: `电源线视角${index}`, imageIds: [id] }))
              : options.cable ? ["接口在背面", "充电线连接手机"] : ["接口在背面"],
          } }),
          mainAllocation: { category: "main", count: Number(input.dynamicInput.main_image_count), reason: "主图", sourceImageIds, factRefs: [], missingFacts: [] },
          detailImageCount: details + lifestyle,
          categoryAllocations: categories.map((category) => ({
            category, requirement: "optional", count: category === "feature_benefit" ? details - materialCount : category === "material_detail" ? materialCount : category === "lifestyle_use" ? lifestyle : 0, reason: "", sourceImageIds: category === "material_detail" ? [...sourceImageIds].reverse() : sourceImageIds, factRefs: [],
            missingFacts: missing && category === (missingCategory || "feature_benefit") ? ["防水等级"] : category === "comparison" && options.maxMissingFacts ? ["缺少对比事实"] : [],
          })),
          globalStyleCard: { promptPrefix: "统一" },
        };
      },
      async generateCategoryPrompt(input) {
        categoryCalls += 1;
        await options.beforeCategory?.(categoryCalls, input);
        return {
          schemaVersion: "suite-category-prompt-v1", category: input.categoryCode,
          items: Array.from({ length: input.requestedCount }, (_, index) => ({
            stableId: `${input.categoryCode}-${index}`, category: input.categoryCode, title: "图片", purpose: "展示商品",
            referenceImageIds: input.inputImageIds, factRefs: [], prompt: input.categoryCode === "feature_benefit" ? options.featurePrompt ?? "生成" : "生成", allowsTextOverlay: options.overlayCopy ? "yes" : "no", textContent: options.overlayCopy?.map(text => ({ text, source: "visible" })) ?? [], aspectRatio: "1:1", suggestedParams: options.quality ? { quality: options.quality } : {},
          })),
        };
      },
    },
  });
  return {
    app: createApp(), newApp: createApp, repository, pipeline, suite, inputId: imageIds[0], imageIds, taskRepository, categoryPromptRepository, planRepository, prompts, storage,
    listingCalls: () => listingCalls, supplements, planCallCount: () => supplements.length, categoryPromptCallCount: () => categoryCalls,
    imageRequests, providerCallCount: () => providerCalls, setProviderFails: (value: boolean) => { providerFails = value; },
  };
}

function start(app: SuiteStudioApp, suiteId: string, key: string, config: Record<string, unknown> = oneCard, extra = {}) {
  return app.request("POST", "/api/suites/one-click-generate", { headers: { "Idempotency-Key": key }, body: { suiteId, config, ...extra } });
}

function resume(app: SuiteStudioApp, suiteId: string, action: string, key?: string, extra = {}) {
  return app.request("POST", `/api/suites/${suiteId}/one-click-generate/resume`, {
    headers: key ? { "Idempotency-Key": key } : {}, body: { action, ...extra },
  });
}

function expectError(response: AppResponse, status: number, code: string) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.ok("error" in response.body);
  assert.equal(response.body.error.code, code);
}

async function waitPipeline(app: SuiteStudioApp, suiteId: string, statuses: string[], headers?: Record<string, string>) {
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    const response = await app.request("GET", `/api/suites/${suiteId}/studio-state`, { headers });
    assert.equal(response.status, 200);
    const pipeline = (response.body as any).data.pipeline;
    if (pipeline && statuses.includes(pipeline.status)) return pipeline;
    if (pipeline && pipeline.status !== "running") assert.fail(`Expected ${statuses.join(" or ")}, got ${JSON.stringify(pipeline)}`);
    await new Promise((resolve) => setTimeout(resolve, 4));
  }
  assert.fail(`Pipeline ${suiteId} did not reach ${statuses.join(" or ")}`);
}

test("普通用户提交套图后，后台规划、分类提示词和生图均保留提交人的身份", async () => {
  const { service, reader } = await createRoleSessions();
  const session = await service.authenticateHeaders(reader);
  assert.ok(session.authenticated);
  const actors = new Map<string, RequestActor>();
  const submitted = Promise.withResolvers<void>();
  const fixture = await runWithOwnerUserId(session.user.id, () => pipelineFixture({
    beforePlan: () => { actors.set("plan", getCurrentActor()); },
    beforeCategory: async () => {
      await submitted.promise;
      actors.set("category", getCurrentActor());
    },
    beforeImage: async () => { actors.set("image", getCurrentActor()); },
  }));
  const app = fixture.newApp(service);
  expectError(await app.request("GET", "/api/prompt-templates", { headers: reader }), 403, "FORBIDDEN");
  const response = await app.request("POST", "/api/suites/one-click-generate", {
    headers: { ...reader, "idempotency-key": "authenticated-pipeline" },
    body: { suiteId: fixture.suite.id, config: oneCard },
  });
  submitted.resolve();
  assert.equal(response.status, 202, JSON.stringify(response.body));
  await waitPipeline(app, fixture.suite.id, ["completed"], reader);
  for (const stage of ["plan", "category", "image"]) {
    assert.deepEqual(actors.get(stage), {
      kind: "user", role: "user", userId: session.user.id, username: "", sessionId: "",
    }, stage);
  }
});

async function seedLegacyRefinePause(fixture: Awaited<ReturnType<typeof pipelineFixture>>, platform: string, config = oneCard) {
  const timestamp = new Date().toISOString();
  await fixture.pipeline.createRun({
    id: randomUUID(), suiteId: fixture.suite.id, idempotencyKey: "legacy-refine",
    status: "waiting_base_refine_decision", currentPhase: "base_refining",
    config: { ...config, platform, refineBaseImages: true },
    errorCode: "BASE_REFINE_FAILED", errorMessage: "白底精修失败",
    createdAt: timestamp, updatedAt: timestamp, completedAt: null,
  });
}

test("Postgres createRun binds one parameter for each of its 15 insert columns", async (t) => {
  const run: SuitePipelineRun = {
    id: randomUUID(), suiteId: randomUUID(), idempotencyKey: "pg-insert", status: "running", currentPhase: "base_refining",
    config: { platform: "淘宝" }, errorCode: null, errorMessage: null,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), completedAt: null,
  };
  const pool = new pg.Pool();
  let inserts = 0;
  t.mock.method(pool, "query", async (sql: string, args: unknown[]) => {
    if (!sql.trimStart().startsWith("INSERT")) return { rows: [] };
    inserts++;
    const match = sql.match(/INSERT\s+INTO\s+suite_workbench\.suite_pipeline_runs\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i);
    assert.ok(match);
    const columns = match[1].split(",").map((column) => column.trim());
    assert.equal(columns.length, 15);
    assert.deepEqual(match[2].split(",").map((value) => value.trim()), columns.map((_, i) => `$${i + 1}`));
    assert.equal(args.length, columns.length);
    assert.deepEqual(Object.fromEntries(columns.map((column, index) => [column, args[index]])), {
      id: run.id, suite_id: run.suiteId, idempotency_key: run.idempotencyKey, status: run.status, current_phase: run.currentPhase,
      resume_count: 0, last_resume_key: null, structure_snapshot_id: null, task_ids_json: "[]", config_json: JSON.stringify(run.config),
      error_code: null, error_message: null, created_at: run.createdAt, updated_at: run.updatedAt, completed_at: null,
    });
    return { rows: [run] };
  });
  assert.deepEqual(await new PostgresPipelineRepository(pool).createRun(run), { run, duplicate: false });
  assert.equal(inserts, 1);
  await pool.end();
  const migration = await readFile(new URL("../db/migrations/026_suite_one_click_pipeline.sql", import.meta.url), "utf8");
  assert.match(migration, /ALTER TABLE [^;]+ ADD COLUMN IF NOT EXISTS resume_count [^;]+ CHECK \(resume_count >= 0\)/);
  assert.match(migration, /CREATE UNIQUE INDEX [^;]+ ON suite_workbench\.suite_pipeline_runs\(suite_id\) WHERE status = 'running'/);
});

test("pipeline runs are idempotent and keep resumable state in memory", async () => {
  const pipelines = new MemoryPipelineRepository();
  const suiteId = randomUUID();
  const run = { id: randomUUID(), suiteId, idempotencyKey: "same-key", status: "running" as const, currentPhase: "structure_planning" as const, config: { listingCopy: true }, errorCode: null, errorMessage: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), completedAt: null };
  const first = await pipelines.createRun(run);
  const duplicate = await pipelines.createRun({ ...run, id: randomUUID() });
  assert.equal(first.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  const updated = await pipelines.updateRun(run.id, { status: "waiting_human_input", errorCode: "MISSING_FACTS" });
  assert.equal(updated?.status, "waiting_human_input");
  assert.equal((await pipelines.getLatestRun(suiteId))?.config.listingCopy, true);
});

test("new suites default to suite studio and support canvas origin", async () => {
  const repository = new MemorySuiteRepository();
  const studio = await repository.createSuite("套图");
  const canvas = await repository.createSuite("画布", undefined, "canvas");
  assert.equal(studio.origin, "suite_studio");
  assert.equal(canvas.origin, "canvas");
});

const visualChoices = {
  ...oneCard,
  mode: "custom",
  counts: { ...oneCard.counts, selling_points: 3 },
  visualStyle: "dark_tech",
  sellingPointLayouts: [
    "left_pills_right_hero", "fake-layout", "hero_color_block", "hero_color_block",
    "macro_callout_lines", "scene_circle_zoom",
  ],
};
const expectedLayouts = ["left_pills_right_hero", "hero_color_block", "macro_callout_lines"];

function layoutIds(input: unknown): string[] | undefined {
  if (input === undefined) return undefined;
  assert.equal(typeof input, "string");
  const layouts = JSON.parse(input as string) as Array<{ id: string; promptDirective: { composition: string } }>;
  assert.ok(layouts.every(({ promptDirective }) => promptDirective.composition.length > 0));
  return layouts.map(({ id }) => id);
}

for (const legacyVisualInputs of [undefined, "both", "structure"] as const) {
  const title = legacyVisualInputs === "both"
    ? "one-click generation completes with legacy templates that omit visual preferences"
    : legacyVisualInputs === "structure"
      ? "a legacy structure template still lets a current category template use the frozen visual preferences"
      : "one-click planning forwards the visual style and splits the first three valid layouts between two selling-point categories";
  test(title, async () => {
    const planCalls: PlanLlmInput[] = [];
    const categoryCalls = new Map<string, CategoryPromptLlmInput>();
    const { app, suite } = await pipelineFixture({
      materialCount: 1,
      legacyVisualInputs,
      beforePlan: (input) => { planCalls.push(input); },
      beforeCategory: async (_call, input) => { categoryCalls.set(input.categoryCode, input); },
    });
    if (legacyVisualInputs === "both") {
      const rejected = await start(app, suite.id, "unsupported", visualChoices);
      expectError(rejected, 409, "CATEGORY_TEMPLATE_LAYOUTS_UNSUPPORTED");
      assert.equal(planCalls.length, 0);
      assert.equal(categoryCalls.size, 0);
    }
    const config = legacyVisualInputs === "both" ? { ...visualChoices, sellingPointLayouts: [] } : visualChoices;
    const response = await start(app, suite.id, "visual-preferences", config);
    assert.equal(response.status, 202);
    const pipeline = await waitPipeline(app, suite.id, ["completed"]);
    assert.equal(pipeline.config.visualStyle, "dark_tech");
    assert.deepEqual(pipeline.config.sellingPointLayouts, legacyVisualInputs === "both" ? [] : expectedLayouts);
    assert.equal(planCalls.length, 1);
    const [plan] = planCalls;
    const feature = categoryCalls.get("feature_benefit");
    const material = categoryCalls.get("material_detail");
    const main = categoryCalls.get("main");
    assert.ok(main && feature && material);
    assert.equal(feature.requestedCount, 2);
    assert.equal(material.requestedCount, 1);
    assert.equal(Object.hasOwn(main.dynamicInput, "selling_point_layouts"), false);

    const expectedStyle = "暗调科技光影：采用深色质感背景、冷暖轮廓光和高对比科技构图，突出有依据的参数。";
    const expectPlanInputs = !legacyVisualInputs;
    const expectCategoryInputs = legacyVisualInputs !== "both";
    assert.equal(plan.dynamicInput.visual_style, expectPlanInputs ? expectedStyle : undefined);
    assert.deepEqual(layoutIds(plan.dynamicInput.selling_point_layouts), expectPlanInputs ? expectedLayouts : undefined);
    for (const input of [main, feature, material]) {
      assert.equal(input.dynamicInput.visual_style, expectCategoryInputs ? expectedStyle : undefined);
    }
    assert.deepEqual(layoutIds(feature.dynamicInput.selling_point_layouts), expectCategoryInputs ? ["left_pills_right_hero", "hero_color_block"] : undefined);
    assert.deepEqual(layoutIds(material.dynamicInput.selling_point_layouts), expectCategoryInputs ? ["macro_callout_lines"] : undefined);
  });
}

test("卖点版式按类别逐卡冻结，未指定位置和主图不继承版式", async t => {
  const f = await pipelineFixture({ materialCount: 1, imageCount: 2, multiReference: true });
  t.after(() => f.app.dispose());
  const ids = ["macro_callout_lines", "hero_color_block", "floating_data_cards"];
  const started = await start(f.app, f.suite.id, "layouts", {
    ...visualChoices, counts: { ...oneCard.counts, selling_points: 4 }, sellingPointLayouts: ids,
  });
  assert.equal(started.status, 202);
  const run = await waitPipeline(f.app, f.suite.id, ["completed"]);
  const snapshot = (await f.planRepository.getLatestSnapshot(f.suite.id))!;
  const requests = await f.categoryPromptRepository.listRequests(run.structureSnapshotId);
  const state = await f.app.request("GET", `/api/suites/${f.suite.id}/studio-state`);
  const cards = (state.body as any).data.cards;
  assert.equal(cards.length, 5);
  const tasks = await f.taskRepository.listTasks(f.suite.id);
  for (const task of tasks) {
    const code = task.categoryCode!;
    const index = tasks.filter(t => t.categoryCode === code).findIndex(t => t.id === task.id);
    const id = code === "material_detail" ? ids[0] : code === "feature_benefit" ? ids[index + 1] : undefined;
    const request = requests.find(row => row.categoryCode === code)!;
    const item = snapshot.items.find(i => i.id === task.planItemId)!;
    const { attempts: [attempt], versions: [version] } = await f.taskRepository.listTaskVersions(task.id);
    const card = cards.find((c: { parentTaskId: string }) => c.parentTaskId === task.id);
    assert.ok(card);
    for (const record of [request.items[index], snapshot.categoryOutputs?.[code].items[index], item, item.suggestedParams,
      task.generationParams, attempt.promptSnapshot, attempt.contextSnapshot, version.promptSnapshot, version.contextSnapshot, card]) {
      assert.ok(record);
      assert.equal(record.sellingPointLayoutId, id);
      assert.equal(record.sellingPointLayoutVersion, id ? 1 : undefined);
    }
    assert.equal(card.sellingPointLayoutName, id === ids[0] ? "微距材质标注" : id === ids[1] ? "居中撞色大标题" : id === ids[2] ? "悬浮数据卡" : undefined);
    if (id === "hero_color_block") assert.equal(attempt.requestSummary.imageCount, 1);
  }
});

test("custom 1/3/2/1 runs end to end and freezes ratio, size, auto confirmation, and listing copy", async () => {
  const repository = new MemorySuiteRepository();
  const storage = new MemoryStorage();
  const prompts = new MemoryPromptRepository();
  for (const name of ["general-structure-plan-groups.md", "general-category-prompt-groups.md"]) {
    const record = parseNormalizedPromptMarkdown(await readFile(new URL(`../prompt/normalized/${name}`, import.meta.url), "utf8"), name);
    const [version] = await prompts.importRecords([record]);
    await prompts.publishVersion(version.templateVersionId);
  }
  const suite = await repository.createSuite("一键");
  const bytes = await sharp({ create: { width: 16, height: 16, channels: 3, background: "white" } }).png().toBuffer();
  await storage.put({ key: `suites/${suite.id}/input.png`, bytes, contentType: "image/png" });
  const inputId = randomUUID();
  await repository.createInputImage({ id: inputId, suiteId: suite.id, ordinal: 1, originalObjectKey: `suites/${suite.id}/input.png`, thumbnailObjectKey: `suites/${suite.id}/input.png`, sha256: "f".repeat(64), width: 16, height: 16, mimeType: "image/png", originalFilename: "商品.png", currentBaseVersionId: null, createdAt: new Date().toISOString() });
  const app = createSuiteStudioApp({ repository, storage, promptRepository: prompts, planRepository: new MemoryPlanRepository(), categoryPromptRepository: new MemoryCategoryPromptRepository(), taskRepository: new MemoryTaskRepository(), provider: { edit: async () => ({ bytes, mimeType: "image/png" }) }, llmClient: { provider: "fake", model: "fake", isFake: true, async generatePlan() { return { schemaVersion: "suite-structure-plan-v2", status: "READY_FOR_REVIEW", mainAllocation: { category: "main", count: 1, reason: "主图", sourceImageIds: [inputId], factRefs: [], missingFacts: [] }, detailImageCount: 6, categoryAllocations: ["feature_benefit", "material_detail", "lifestyle_use", "comparison", "size_scale", "appearance_angles", "included_items", "compatibility_application", "variant_bundle", "packaging_unboxing", "care_instruction"].map((category) => ({ category, requirement: "optional", count: category === "feature_benefit" ? 3 : category === "lifestyle_use" ? 2 : category === "comparison" ? 1 : 0, reason: "事实支持", sourceImageIds: [inputId], factRefs: [], missingFacts: [] })), globalStyleCard: { promptPrefix: "统一" } }; }, async generateCategoryPrompt(input) { return { schemaVersion: "suite-category-prompt-v1", category: input.categoryCode, items: Array.from({ length: input.requestedCount }, (_, index) => ({ stableId: `${input.categoryCode}-${index}`, category: input.categoryCode, title: "图片", purpose: "展示商品", referenceImageIds: [inputId], factRefs: [], prompt: "生成", allowsTextOverlay: "no", textContent: [], aspectRatio: input.categoryCode === "main" ? "1:1" : "3:4", suggestedParams: {} })) }; } } });
  const started = await app.request("POST", "/api/suites/one-click-generate", { headers: { "Idempotency-Key": "pipeline-test" }, body: { suiteId: suite.id, config: { platform: "淘宝", mode: "custom", counts: { main: 1, selling_points: 3, lifestyle: 2, other: 1 }, aspectRatio: "3:4", size: "2K", listingCopy: true } } });
  assert.equal(started.status, 202);
  const duplicate = await app.request("POST", "/api/suites/one-click-generate", { headers: { "idempotency-key": "pipeline-test" }, body: { suiteId: suite.id, config: { listingCopy: false } } });
  assert.equal(duplicate.status, 202);
  assert.equal((duplicate.body as any).data.pipeline.config.listingCopy, true);
  for (let i = 0; i < 100; i += 1) { const state = await app.request("GET", `/api/suites/${suite.id}/studio-state`); const status = (state.body as any).data.pipeline?.status; if (status === "completed") break; await new Promise((resolve) => setTimeout(resolve, 5)); }
  const state = await app.request("GET", `/api/suites/${suite.id}/studio-state`);
  assert.equal((state.body as any).data.pipeline.status, "completed", JSON.stringify((state.body as any).data.pipeline));
  assert.equal((state.body as any).data.planning.snapshot.confirmationMode, "auto");
  assert.equal((state.body as any).data.cards.length, 7);
  assert.ok((state.body as any).data.cards.every((card: any) => card.sourceRole !== "pending"));
  const workbench = await app.request("GET", `/api/suites/${suite.id}/workbench`);
  assert.ok((workbench.body as any).data.tasks.every((task: any) => task.generationParams.ratio === "3:4" && task.generationParams.size === "2K"));
});

test("exact missing facts pauses and submit_missing_facts resumes the same run", async () => {
  const fixture = await pipelineFixture({ missingFacts: true });
  const { app, suite } = fixture;
  assert.equal((await start(app, suite.id, "missing-facts", { ...twoCards, sellingPoints: originalFact })).status, 202);
  const waiting = await waitPipeline(app, suite.id, ["waiting_human_input"]);
  expectError(await resume(app, suite.id, "retry_base_refine", "wrong-state"), 409, "PIPELINE_ACTION_NOT_ALLOWED");
  const resumed = await resume(app, suite.id, "submit_missing_facts", "add-facts", { supplementText: addedFact });
  assert.equal(resumed.status, 202);
  const done = await waitPipeline(app, suite.id, ["completed"]);
  assert.equal(done.id, waiting.id);
  assert.equal(done.status, "completed");
  assert.equal(fixture.supplements[0], originalFact);
  assert.equal(fixture.planCallCount(), 2);
  for (const fact of [originalFact, addedFact]) {
    assert.ok(done.config.sellingPoints.includes(fact));
    assert.ok(fixture.supplements[1].includes(fact));
  }
});

test("outdated published structure templates fail before creating a planning attempt", async () => {
  for (const mode of ["smart", "custom"]) {
    const { app, suite, planRepository } = await pipelineFixture({ structureTemplate: "general-structure-plan.md" });
    assert.equal((await start(app, suite.id, "old-template", { ...oneCard, mode })).status, 202);
    const run = await waitPipeline(app, suite.id, ["failed"]);
    assert.equal(run.currentPhase, "structure_planning");
    assert.equal(run.errorCode, "PLAN_TEMPLATE_OUTDATED");
    assert.match(run.errorMessage, /模板库.*发布.*最新版结构计划模板/);
    assert.equal(await planRepository.getLatestAttempt(suite.id), null);
  }
});

test("pipeline preserves the structure attempt and category request errors", async () => {
  const timeout = () => { throw new Error("LLM_TIMEOUT"); };
  for (const [phase, options] of [
    ["structure_planning", { beforePlan: timeout }],
    ["category_prompting", { beforeCategory: async () => timeout() }],
  ] as const) {
    const { app, suite } = await pipelineFixture(options);
    assert.equal((await start(app, suite.id, "llm-timeout")).status, 202);
    const run = await waitPipeline(app, suite.id, ["failed"]);
    assert.equal(run.currentPhase, phase);
    assert.equal(run.errorCode, "LLM_TIMEOUT");
    assert.equal(run.errorMessage, "计划生成超时，请重试");
  }
});

test("pipeline preserves the category prompt API error envelope", async () => {
  const { app, suite } = await pipelineFixture({ publishCategoryTemplate: false });
  assert.equal((await start(app, suite.id, "no-category-template")).status, 202);
  const run = await waitPipeline(app, suite.id, ["failed"]);
  assert.equal(run.errorCode, "CATEGORY_PROMPT_TEMPLATE_NOT_FOUND");
  assert.equal(run.errorMessage, "类别提示词模板未发布或阶段不匹配");
});

test("pipeline preserves the structure, task materialization, and generation API error envelopes", async (t) => {
  const structure = await pipelineFixture();
  await structure.storage.delete((await structure.repository.getInputImages(structure.suite.id))[0].originalObjectKey);
  assert.equal((await start(structure.app, structure.suite.id, "missing-original")).status, 202);
  const structureRun = await waitPipeline(structure.app, structure.suite.id, ["failed"]);
  assert.equal(structureRun.errorCode, "PLAN_INPUT_IMAGE_NOT_FOUND");
  assert.equal(structureRun.errorMessage, "找不到用于规划的商品原图，请重新上传。");

  const materialization = await pipelineFixture();
  const { categoryPromptRepository } = materialization;
  const list = categoryPromptRepository.listRequests.bind(categoryPromptRepository);
  let successfulPoll = false;
  t.mock.method(categoryPromptRepository, "listRequests", async (id: string) => {
    if (successfulPoll) return [];
    const requests = await list(id);
    successfulPoll = requests.some((row) => row.status === "succeeded");
    return requests;
  });
  assert.equal((await start(materialization.app, materialization.suite.id, "missing-category-results")).status, 202);
  const tasksRun = await waitPipeline(materialization.app, materialization.suite.id, ["failed"]);
  assert.equal(tasksRun.errorCode, "CATEGORY_PROMPTS_NOT_READY");
  assert.equal(tasksRun.errorMessage, "类别提示词尚未全部成功，请重试失败类别");

  const generation = await pipelineFixture();
  t.mock.method(generation.repository, "getInputImage", async () => null);
  assert.equal((await start(generation.app, generation.suite.id, "missing-task-source")).status, 202);
  const imageRun = await waitPipeline(generation.app, generation.suite.id, ["failed"]);
  assert.equal(imageRun.errorCode, "TASK_INVALID_SOURCE");
  assert.equal(imageRun.errorMessage, "套图任务没有可用输入图");
});

test("structure planning omits dynamic inputs outside the published schema", async (t) => {
  const { app, suite, planRepository, prompts } = await pipelineFixture();
  const [published] = await prompts.listPublished("structure_plan");
  const runtime = await prompts.getPublishedVersion(published.templateVersionId, "structure_plan");
  assert.ok(runtime);
  const inputSchema = runtime.inputSchema.filter((field) => field.key !== "emphasis_requirements");
  const list = prompts.listPublished.bind(prompts);
  const get = prompts.getPublishedVersion.bind(prompts);
  t.mock.method(prompts, "listPublished", async (stage?: Parameters<typeof list>[0]) =>
    stage === "structure_plan" ? [{ ...published, inputSchema }] : list(stage));
  t.mock.method(prompts, "getPublishedVersion", async (id: string, stage?: Parameters<typeof get>[1]) =>
    id === runtime.templateVersionId ? { ...runtime, inputSchema } : get(id, stage));
  assert.equal((await start(app, suite.id, "subset-schema")).status, 202);
  await waitPipeline(app, suite.id, ["completed"]);
  const attempt = await planRepository.getLatestAttempt(suite.id);
  assert.ok(attempt);
  assert.equal(Object.hasOwn(attempt.dynamicInput, "emphasis_requirements"), false);
});

test("three originals yield one overseas white-background main card without base refinement", async () => {
  const fixture = await pipelineFixture({
    imageCount: 3,
    beforePlan: (input) => {
      assert.equal(input.platformProfile?.mainImageBackground, "pure_white_required");
      assert.match(input.platformProfile.mainImageStrategy, /RGB 255,255,255/);
    },
  });
  const { app, suite, repository, planRepository, imageIds, taskRepository } = fixture;
  const started = await start(app, suite.id, "overseas-main", { ...oneCard, platform: "eBay", refineBaseImages: true });
  assert.equal(started.status, 202);
  assert.ok("data" in started.body);
  assert.equal((started.body.data as { pipeline: SuitePipelineRun }).pipeline.currentPhase, "structure_planning");
  await waitPipeline(app, suite.id, ["completed"]);
  const attempt = await planRepository.getLatestAttempt(suite.id);
  assert.deepEqual(attempt?.inputImageIds, imageIds);
  assert.equal(attempt?.dynamicInput.main_image_background, "pure_white_required");
  const tasks = await taskRepository.listTasks(suite.id);
  assert.deepEqual(tasks.map((task) => task.categoryCode), ["main"]);
  assert.match(tasks[0].promptDraft, /纯白背景.*RGB 255,255,255/);
  const history = await taskRepository.listTaskVersions(tasks[0].id);
  assert.equal(history.versions.length, 1);
  assert.match(String(history.attempts[0].promptSnapshot.finalPrompt), /纯白背景.*RGB 255,255,255/);
  for (const id of imageIds) assert.deepEqual(await repository.listGenerationAttempts(suite.id, id), []);
  assert.equal(fixture.providerCallCount(), 1);
});

test("smart mode uses one main card even after retaining a larger custom count", async () => {
  const { app, suite, taskRepository } = await pipelineFixture();
  assert.equal((await start(app, suite.id, "smart-main", {
    ...oneCard, platform: "eBay", mode: "smart", counts: { ...oneCard.counts, main: 3 },
  })).status, 202);
  await waitPipeline(app, suite.id, ["completed"]);
  assert.deepEqual((await taskRepository.listTasks(suite.id)).map((task) => task.categoryCode), ["main"]);
});

test("domestic planning sends flexible and skips a legacy request to refine all originals", async () => {
  const fixture = await pipelineFixture();
  const { app, suite, planRepository } = fixture;
  assert.equal((await start(app, suite.id, "domestic-main", { ...twoCards, refineBaseImages: true })).status, 202);
  await waitPipeline(app, suite.id, ["completed"]);
  assert.equal((await planRepository.getLatestAttempt(suite.id))?.dynamicInput.main_image_background, "flexible");
  assert.equal(fixture.providerCallCount(), 2);
});

test("one-click detail cards still use the original when a single-image base refinement already exists", async () => {
  const fixture = await pipelineFixture({
    beforeCategory: async (_call, input) => {
      assert.deepEqual(input.visionImages?.map((image) => image.sourceKind), ["original"]);
    },
  });
  const { app, suite, inputId, prompts, repository, taskRepository } = fixture;
  const [baseTemplate] = await prompts.listPublished("base_refine");
  const refined = await app.request("POST", `/api/suites/${suite.id}/input-images/${inputId}/base-generation`, {
    headers: { "idempotency-key": "one-image-refine" },
    body: {
      templateVersionId: baseTemplate.templateVersionId,
      dynamicInput: { source_image_ids: inputId, background_target: "白底" },
    },
  });
  assert.equal(refined.status, 202);
  await eventually(async () => (await repository.listGenerationAttempts(suite.id, inputId))[0]?.status === "succeeded");
  assert.ok((await repository.getInputImage(suite.id, inputId))?.currentBaseVersionId);

  assert.equal((await start(app, suite.id, "original-detail", { ...twoCards, platform: "eBay" })).status, 202);
  await waitPipeline(app, suite.id, ["completed"]);
  const detail = (await taskRepository.listTasks(suite.id)).find((task) => task.categoryCode === "feature_benefit");
  assert.ok(detail);
  assert.doesNotMatch(detail.promptDraft, /主图必须使用纯白背景/);
  const { attempts } = await taskRepository.listTaskVersions(detail.id);
  assert.equal(attempts[0].sourceKind, "original");
  assert.equal(attempts[0].sourceInputImageId, inputId);
  assert.equal((await repository.listGenerationAttempts(suite.id, inputId)).length, 1);
});

test("max group can generate fewer images and studio state reports missing reasons after cards exist", async () => {
  const fixture = await pipelineFixture({ maxMissingFacts: true });
  const started = await fixture.app.request("POST", "/api/suites/one-click-generate", { headers: { "idempotency-key": "max-group" }, body: { suiteId: fixture.suite.id, config: { platform: "淘宝", counts: { main: 1, selling_points: 0, lifestyle: 0, other: 1 } } } });
  assert.equal(started.status, 202);
  await waitPipeline(fixture.app, fixture.suite.id, ["completed"]);
  const state = await fixture.app.request("GET", `/api/suites/${fixture.suite.id}/studio-state`);
  assert.equal(state.status, 200);
  assert.ok(Array.isArray((state.body as any).data.cards));
  assert.ok(Array.isArray((state.body as any).data.planning.notGeneratedReasons));
  assert.ok((state.body as any).data.planning.notGeneratedReasons.some((item: any) => item.category === "comparison" && item.reasons.includes("缺少对比事实")));
});

test("套图生图 Flow 遇 ECONNRESET 后标记中断，手动恢复用新批次出图", async t => {
  const f = await pipelineFixture();
  t.after(() => f.app.dispose());
  const submission = t.mock.method(InlineTestQueueAdapter.prototype, "enqueueFlow", async () => {
    throw Object.assign(new Error("connection reset"), { code: "ECONNRESET" });
  });
  assert.equal((await start(f.app, f.suite.id, "flow-reset", twoCards)).status, 202);
  const failed = await waitPipeline(f.app, f.suite.id, ["failed"]);
  assert.equal(failed.errorCode, "PIPELINE_INTERRUPTED");
  assert.equal(failed.currentPhase, "image_generating");
  assert.equal(f.providerCallCount(), 0);
  const [batch] = await f.taskRepository.listBatches(f.suite.id);
  assert.equal(batch.status, "failed");
  for (const id of batch.taskIds) {
    const { attempts } = await f.taskRepository.listTaskVersions(id);
    assert.deepEqual(attempts.map(a => [a.status, a.errorCode]), [["failed", "PIPELINE_INTERRUPTED"]]);
  }
  submission.mock.restore();
  assert.equal((await resume(f.app, f.suite.id, "resume_after_interrupt", "resume-flow")).status, 202);
  const completed = await waitPipeline(f.app, f.suite.id, ["completed"]);
  assert.equal(completed.resumeCount, 1);
  assert.equal(f.planCallCount(), 1);
  assert.equal(f.providerCallCount(), 2);
  const batches = await f.taskRepository.listBatches(f.suite.id);
  assert.deepEqual(Object.fromEntries(batches.map(b => [b.idempotencyKey, b.status])), {
    "flow-reset:r0:images": "failed", "flow-reset:r1:images": "completed",
  });
});

test("历史精修后的结构规划遇瞬态错误，重试和下游任务沿用冻结的白底图", async t => {
  const plans: PlanLlmInput[] = [];
  const categories: CategoryPromptLlmInput[] = [];
  const f = await pipelineFixture({
    beforePlan(input) {
      plans.push(input);
      if (plans.length === 1) throw new Error("LLM_HTTP_503");
    },
    beforeCategory: async (_, input) => { categories.push(input); },
  });
  t.after(() => f.app.dispose());
  await seedLegacyRefinePause(f, "Amazon");
  assert.equal((await resume(f.app, f.suite.id, "retry_base_refine", "refine")).status, 202);
  const run = await waitPipeline(f.app, f.suite.id, ["completed"]);
  const baseId = (await f.repository.getInputImage(f.suite.id, f.inputId))?.currentBaseVersionId;
  assert.ok(baseId);
  assert.deepEqual(plans.map(input => input.visionImages?.[0].sourceVersionId), [baseId, baseId]);
  const snapshot = await f.planRepository.getSnapshot(run.structureSnapshotId);
  assert.deepEqual(snapshot?.baseVersionIds, [baseId]);
  assert.notEqual(snapshot?.requestSummary.useOriginalImages, true);
  assert.deepEqual(categories.map(input => input.visionImages?.[0].sourceVersionId), [baseId]);
  const { attempts } = await f.taskRepository.listTaskVersions(run.taskIds[0]);
  assert.equal(attempts[0].sourceBaseVersionId, baseId);
});

test("failed refinement Flow submission releases every reservation and allows resume", async t => {
  const fixture = await pipelineFixture({ imageCount: 2 });
  const { app, suite, repository, imageIds } = fixture;
  await seedLegacyRefinePause(fixture, "Amazon");
  const submission = t.mock.method(InlineTestQueueAdapter.prototype, "enqueueFlow", async () => {
    throw new Error("queue unavailable");
  });
  assert.equal((await resume(app, suite.id, "retry_base_refine", "first")).status, 202);
  assert.equal((await waitPipeline(app, suite.id, ["failed"])).errorCode, "PIPELINE_INTERRUPTED");
  for (const id of imageIds) {
    const [attempt] = await repository.listGenerationAttempts(suite.id, id);
    assert.equal(attempt.status, "failed");
    assert.equal(attempt.errorCode, "GENERATION_INTERRUPTED");
  }
  submission.mock.restore();
  assert.equal((await resume(app, suite.id, "resume_after_interrupt", "second")).status, 202);
  await waitPipeline(app, suite.id, ["completed"]);
  await app.dispose();
});

test("legacy refinement pauses still allow retries and flexible platforms may skip", async () => {
  const amazon = await pipelineFixture();
  await seedLegacyRefinePause(amazon, "Amazon");
  expectError(await resume(amazon.app, amazon.suite.id, "skip_base_refine", "skip-amazon"), 409, "PURE_WHITE_REQUIRED");
  assert.equal((await amazon.app.request("POST", `/api/suites/${amazon.suite.id}/one-click-generate/resume`, { headers: { "idempotency-key": "amazon-retry" }, body: { action: "retry_base_refine" } })).status, 202);
  const amazonDone = await waitPipeline(amazon.app, amazon.suite.id, ["completed"]);
  assert.equal(amazonDone.status, "completed", JSON.stringify(amazonDone));
  assert.equal(amazon.providerCallCount(), 2);
  for (const action of ["retry_base_refine", "submit_missing_facts", "resume_after_interrupt"]) {
    expectError(await resume(amazon.app, amazon.suite.id, action, action), 409, "PIPELINE_ACTION_NOT_ALLOWED");
  }
  const taobao = await pipelineFixture();
  await seedLegacyRefinePause(taobao, "淘宝");
  assert.equal((await resume(taobao.app, taobao.suite.id, "skip_base_refine", "skip-taobao")).status, 202);
  assert.equal((await waitPipeline(taobao.app, taobao.suite.id, ["completed"])).status, "completed");
});

test("历史批次仅克隆留选图，重排后可追加原图再启动，原批次保持不变", async () => {
  const f = await pipelineFixture({ imageCount: 3 });
  await start(f.app, f.suite.id, "history");
  await waitPipeline(f.app, f.suite.id, ["completed"]);
  const originals = await f.repository.getInputImages(f.suite.id);
  const clone = await f.app.request("POST", "/api/suites", {
    body: { name: "补图", cloneFrom: { suiteId: f.suite.id, imageIds: [f.imageIds[2]] } },
  });
  assert.equal(clone.status, 201);
  const id = (clone.body as any).data.id;
  assert.notEqual(id, f.suite.id);
  assert.equal((await f.pipeline.listRuns(id)).length, 0);
  const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: "green" } }).png().toBuffer();
  assert.equal((await f.app.upload(id, { filename: "补图.png", mimeType: "image/png", bytes, ordinal: 2 })).status, 201);
  assert.equal((await start(f.app, id, "new-draft")).status, 202);
  await waitPipeline(f.app, id, ["completed"]);
  const rows = await f.repository.getInputImages(id);
  assert.deepEqual(rows.map(item => item.ordinal), [1, 2]);
  assert.equal(rows[0].sha256, originals[2].sha256);
  assert.notEqual(rows[0].originalObjectKey, originals[2].originalObjectKey);
  assert.deepEqual(await f.repository.getInputImages(f.suite.id), originals);
});

test("克隆草稿校验请求体和幂等重放的完整图片列表", async () => {
  const f = await pipelineFixture({ imageCount: 2 });
  const clone = (imageIds: string[]) => f.app.request("POST", "/api/suites", {
    headers: { "idempotency-key": "clone-replay" },
    body: { name: "补图", cloneFrom: { suiteId: f.suite.id, imageIds } },
  });
  expectError(await clone([]), 400, "INVALID_REQUEST_BODY");
  const created = await clone(f.imageIds);
  assert.equal(created.status, 201);
  const replay = await clone(f.imageIds);
  assert.equal(replay.status, 201);
  assert.equal((replay.body as any).data.id, (created.body as any).data.id);
  expectError(await clone(f.imageIds.slice(0, 1)), 409, "INVALID_INPUT_IMAGE");
  assert.equal((await f.repository.listSuites()).length, 2);
});

test("克隆第二张原图失败时清理本次草稿及复制对象，同一请求可以重试", async () => {
  const f = await pipelineFixture({ imageCount: 2 });
  const clone = () => f.app.request("POST", "/api/suites", {
    headers: { "idempotency-key": "failed-clone" },
    body: { name: "补图", cloneFrom: { suiteId: f.suite.id, imageIds: f.imageIds } },
  });
  const missing = (await f.repository.getInputImages(f.suite.id))[1].thumbnailObjectKey;
  const thumbnail = await f.storage.get(missing);
  await f.storage.delete(missing);
  const keys = f.storage.keys();
  const suites = await f.repository.listSuites();
  expectError(await clone(), 409, "PLAN_INPUT_IMAGE_NOT_FOUND");
  assert.deepEqual(f.storage.keys(), keys);
  assert.deepEqual(await f.repository.listSuites(), suites);
  await f.storage.put(thumbnail!);
  assert.equal((await clone()).status, 201);
});

test("非强制平台可只出详情，强制白底、空套图和超过总上限在启动前拒绝", async () => {
  const f = await pipelineFixture();
  const counts = { ...twoCards.counts, main: 0 };
  for (const config of [
    { platform: "Amazon", counts }, { platform: "eBay", counts },
    { platform: "淘宝", counts: { ...counts, selling_points: 0 } },
    { platform: "淘宝", counts: { ...counts, main: 5, selling_points: 8 } },
    { platform: "淘宝", counts: { ...counts, main: -1 } },
    { platform: "淘宝", counts: { ...counts, selling_points: 1.5 } },
  ]) expectError(await start(f.app, f.suite.id, randomUUID(), config), 400, "PROMPT_INPUT_INVALID");
  assert.equal(f.planCallCount(), 0);
  assert.equal((await start(f.app, f.suite.id, "detail", { platform: "淘宝", counts })).status, 202);
  await waitPipeline(f.app, f.suite.id, ["completed"]);
  assert.deepEqual((await f.taskRepository.listTasks(f.suite.id)).map(t => t.imageType), ["detail"]);
});

test("独立确认结构计划仅在实际出主图时检查主图缺失事实", async () => {
  for (const main of [0, 1]) {
    const f = await pipelineFixture();
    await start(f.app, f.suite.id, "review", { ...twoCards, counts: { ...twoCards.counts, main } });
    await waitPipeline(f.app, f.suite.id, ["completed"]);
    const snapshot = (await f.planRepository.getLatestSnapshot(f.suite.id))!;
    assert.ok(snapshot.structure && "mainAllocation" in snapshot.structure);
    await f.planRepository.appendRevision({
      ...snapshot, id: randomUUID(), revisionNumber: snapshot.revisionNumber + 1, confirmationStatus: "draft", items: [],
      structure: { ...snapshot.structure, mainAllocation: { ...snapshot.structure.mainAllocation, missingFacts: ["主图补充事实"] } },
    });
    const result = await f.app.request("POST", `/api/suites/${f.suite.id}/structure-plan/confirm`, { body: {} });
    if (main) expectError(result, 409, "STRUCTURE_PLAN_NEEDS_INPUT");
    else assert.equal(result.status, 200, JSON.stringify(result.body));
  }
});

test("精简模式保留中英文主标题排版，移除副标题、图标等额外元素", async () => {
  for (const [headline, placement, extra] of [
    ["方便携带", "顶部排版主标题“方便携带”。", "左侧添加副标题“随身出行”与图标。右侧放置参数栏。底部添加卖点胶囊。添加绿色图标。"],
    ["65W GaN", 'Place headline "65W GaN" at top center.', " Add badges. Include icons. Add a subtitle."],
  ]) {
    const f = await pipelineFixture({ featurePrompt: "保留商品原有印刷图标。" + placement + extra, overlayCopy: [headline, "随身出行"] });
    await start(f.app, f.suite.id, "minimal", { ...twoCards, counts: { ...twoCards.counts, main: 0 }, textOverlayMode: "minimal" });
    await waitPipeline(f.app, f.suite.id, ["completed"]);
    const [item] = (await f.planRepository.getLatestSnapshot(f.suite.id))!.items;
    assert.ok(item.prompt.includes(placement), item.prompt);
    assert.match(item.prompt, /保留商品原有印刷图标/);
    assert.doesNotMatch(item.prompt, /左侧添加|随身出行|右侧放置|底部添加|绿色图标|badges|icons|subtitle/i);
    assert.ok(f.imageRequests[0].prompt.includes(placement));
  }
});

for (const mode of ["none", "minimal", "standard"]) {
  test(`文案密度 ${mode} 贯穿两阶段与任务卡，模型多给的文案不会被补回`, async () => {
    const inputs: unknown[] = [];
    const f = await pipelineFixture({
      beforePlan: input => { inputs.push(input.dynamicInput.text_overlay_mode); },
      beforeCategory: async (_, input) => { inputs.push(input.dynamicInput.text_overlay_mode); },
      featurePrompt: "商品近景。添加副标题“随身出行”。", overlayCopy: ["方便携带", "随身出行", "轻巧设计"],
    });
    await start(f.app, f.suite.id, "overlay", { ...twoCards, counts: { ...twoCards.counts, main: 0 }, textOverlayMode: mode });
    await waitPipeline(f.app, f.suite.id, ["completed"]);
    assert.deepEqual(inputs, [mode, mode]);
    const [item] = (await f.planRepository.getLatestSnapshot(f.suite.id))!.items;
    assert.equal(item.allowsTextOverlay, mode === "none" ? "no" : "yes");
    assert.equal(item.textContent?.length, mode === "none" ? 0 : mode === "minimal" ? 1 : 3);
    assert.match(item.prompt, /商品近景/);
    if (mode === "none") {
      assert.doesNotMatch(item.prompt, /上图渲染文案|方便携带|随身出行|轻巧设计/);
      assert.match(item.prompt, /保留商品及包装本体真实印刷字/);
      assert.match(f.imageRequests[0].prompt, /禁止添加营销文字/);
      assert.doesNotMatch(f.imageRequests[0].prompt, /方便携带|随身出行|轻巧设计/);
    } else {
      assert.match(item.prompt, /"方便携带"/);
      if (mode === "minimal") assert.doesNotMatch(item.prompt, /随身出行|轻巧设计/);
      else assert.match(item.prompt, /"轻巧设计"/);
    }
  });
}

test("cloneFrom object creates an isolated suite and repeated idempotency does not duplicate it", async () => {
  const fixture = await pipelineFixture();
  const started = await fixture.app.request("POST", "/api/suites/one-click-generate", { headers: { "idempotency-key": "clone-object" }, body: { cloneFrom: { suiteId: fixture.suite.id, imageIds: [fixture.inputId] }, config: { platform: "淘宝", mode: "custom", counts: { main: 1, selling_points: 0, lifestyle: 0, other: 0 } } } });
  assert.equal(started.status, 202);
  const cloneId = (started.body as any).data.suiteId;
  assert.notEqual(cloneId, fixture.suite.id);
  const clonedImages = await fixture.repository.getInputImages(cloneId);
  const sourceImages = await fixture.repository.getInputImages(fixture.suite.id);
  assert.equal(clonedImages.length, 1);
  assert.match(clonedImages[0].originalObjectKey, new RegExp(`suites/${cloneId}/`));
  assert.equal(clonedImages[0].sha256, sourceImages[0].sha256);
  assert.equal(clonedImages[0].width, sourceImages[0].width);
  assert.equal(clonedImages[0].height, sourceImages[0].height);
  const cloneDone = await waitPipeline(fixture.app, cloneId, ["completed"]);
  assert.equal(cloneDone.status, "completed");
  const oldRunCount = (await fixture.pipeline.listRuns(fixture.suite.id)).length;
  assert.equal((await fixture.app.request("GET", `/api/suites/${fixture.suite.id}/studio-state`)).status, 200);
  const duplicate = await fixture.app.request("POST", "/api/suites/one-click-generate", { headers: { "idempotency-key": "clone-object" }, body: { cloneFrom: { suiteId: fixture.suite.id, imageIds: [fixture.inputId] }, config: {} } });
  assert.equal((duplicate.body as any).data.suiteId, cloneId);
  assert.equal((await fixture.pipeline.listRuns(fixture.suite.id)).length, oldRunCount);
});

// An unresolved read parks only the old executor. Restoring the method lets a fresh
// app see the same durable records, just as it would after the old process exited.
const stopped = () => new Promise<never>(() => {});

async function eventually(check: () => Promise<boolean>) {
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail("expected pipeline checkpoint was not reached");
}

async function markInterrupted(fixture: Awaited<ReturnType<typeof pipelineFixture>>, phase: string) {
  const run = await fixture.pipeline.getLatestRun(fixture.suite.id);
  assert.ok(run);
  assert.equal(run.status, "running");
  assert.equal(run.currentPhase, phase);
  // Mirror the status-only pipeline recovery in recoverStaleAttempts.
  await fixture.pipeline.updateRun(run.id, { status: "failed", errorCode: "PIPELINE_INTERRUPTED" });
  return run;
}

test("category_prompting restart reuses the confirmed snapshot after an in-flight category request", async (t) => {
  const fixture = await pipelineFixture({ beforeCategory: async (call) => { if (call === 1) await stopped(); } });
  const { app, suite, categoryPromptRepository } = fixture;
  const readRequests = categoryPromptRepository.listRequests.bind(categoryPromptRepository);
  assert.equal((await start(app, suite.id, "category-interrupt")).status, 202);
  await eventually(async () => fixture.categoryPromptCallCount() === 1);
  const run = await markInterrupted(fixture, "category_prompting");
  assert.ok(run.structureSnapshotId);
  assert.equal((await fixture.planRepository.getSnapshot(run.structureSnapshotId))?.confirmationStatus, "confirmed");
  assert.deepEqual(run.taskIds, []);
  const [pending] = await readRequests(run.structureSnapshotId);
  assert.equal(pending.status, "running");
  await categoryPromptRepository.failRequest(pending.id, "GENERATION_INTERRUPTED", "模拟重启");
  const plans = fixture.planCallCount();
  assert.equal(plans, 1);
  const restarted = fixture.newApp();
  assert.equal((await resume(restarted, suite.id, "resume_after_interrupt", "recover-category")).status, 202);
  const done = await waitPipeline(restarted, suite.id, ["completed"]);
  assert.equal(done.id, run.id);
  assert.equal(done.structureSnapshotId, run.structureSnapshotId);
  assert.equal(done.resumeCount, 1);
  assert.equal(fixture.planCallCount(), plans);
  assert.equal(fixture.categoryPromptCallCount(), 2);
});

test("image_generating restart completes a partial batch by rendering only the missing card", async (t) => {
  const secondImage = Promise.withResolvers<void>();
  const fixture = await pipelineFixture({ beforeImage: async (call) => {
    if (call === 2) await secondImage.promise;
  } });
  const { app, suite, taskRepository } = fixture;
  assert.equal((await start(app, suite.id, "image-interrupt", twoCards)).status, 202);
  await eventually(async () => {
    const rows = await taskRepository.listTasks(suite.id);
    return fixture.providerCallCount() === 2 &&
      rows.length === 2 && rows[0].status === "generated" && rows[1].status === "generating";
  });
  const run = await markInterrupted(fixture, "image_generating");
  assert.ok(run.structureSnapshotId);
  const rows = await taskRepository.listTasks(suite.id);
  assert.deepEqual(run.taskIds, rows.map((task) => task.id));
  const [first, second] = rows;
  const [saved] = (await taskRepository.listTaskVersions(first.id)).versions;
  assert.ok(saved.isCurrent);
  assert.deepEqual((await taskRepository.listTaskVersions(second.id)).versions, []);
  secondImage.reject(new Error("provider disconnected"));
  await eventually(async () => (await taskRepository.listBatches(suite.id))[0].status === "partial");
  const plans = fixture.planCallCount(), categories = fixture.categoryPromptCallCount(), images = fixture.providerCallCount();
  assert.equal(plans, 1);
  assert.equal(categories, 2);

  const restarted = fixture.newApp();
  assert.equal((await resume(restarted, suite.id, "resume_after_interrupt", "recover-images")).status, 202);
  const done = await waitPipeline(restarted, suite.id, ["completed"]);
  assert.equal(done.id, run.id);
  assert.equal(done.structureSnapshotId, run.structureSnapshotId);
  assert.deepEqual(done.taskIds, run.taskIds);
  assert.equal(fixture.planCallCount(), plans);
  assert.equal(fixture.categoryPromptCallCount(), categories);
  assert.equal(fixture.providerCallCount(), images + 1);
  assert.deepEqual((await taskRepository.listTaskVersions(first.id)).versions.map((v) => v.id), [saved.id]);
  assert.ok((await taskRepository.listTaskVersions(second.id)).versions.some((v) => v.isCurrent));
  const batches = await taskRepository.listBatches(suite.id);
  assert.deepEqual(batches.map((batch) => batch.status), ["completed", "partial"]);
  assert.deepEqual(batches[0].taskIds, [second.id]);
});

for (const status of ["failed", "partial_failed"]) {
  test(`retry_failed 从 ${status} 原位补图，复用规划、提示词和文案，使用新渠道`, async t => {
    const settings: ModelSettingsState = {
      channels: ["old", "new"].map(id => ({
        id, name: id, protocol: "openai-compatible", apiKey: "test", baseUrl: "https://offline.invalid",
        models: [{ id, capabilities: ["image"] }],
      })),
      preferences: { vision: null, video: null, image: { channelId: "old", modelId: "old" } },
    };
    const models: string[] = [];
    const gate = Promise.withResolvers<void>();
    const bytes = await sharp({ create: { width: 16, height: 16, channels: 3, background: "white" } }).png().toBuffer();
    t.mock.method(GptImageProvider.prototype, "edit", async ({ model }: { model: string }) => {
      models.push(model);
      if (model === "old" && (status === "failed" || models.length > 1)) throw Error("IMAGE_PROVIDER_FAILED");
      if (model === "new") await gate.promise;
      return { bytes, mimeType: "image/png" };
    });
    const f = await pipelineFixture({ modelSettings: new ModelSettings({ async read() { return settings; }, async update() { throw Error(); } }) });
    t.after(() => f.app.dispose());
    const id = f.suite.id;
    assert.equal((await start(f.app, id, "initial", { ...twoCards, listingCopy: true })).status, 202);
    const failed = await waitPipeline(f.app, id, [status]);
    assert.equal(failed.currentPhase, "done");
    const calls = () => [f.planCallCount(), f.categoryPromptCallCount(), f.listingCalls()];
    assert.deepEqual(calls(), [1, 2, 1]);
    const missing = status === "failed" ? 2 : 1;
    const cards = async () => ((await f.app.request("GET", `/api/suites/${id}/studio-state`)).body as any).data.cards;
    const oldCards = await cards();
    settings.preferences.image = { channelId: "new", modelId: "new" };
    const retry = (key = "retry") => resume(f.app, id, "retry_failed", key);
    const responses = await Promise.all([retry(), retry()]);
    for (const r of responses) assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.equal((responses[0].body as any).data.pipeline.currentPhase, "image_generating");
    expectError(await retry("other"), 409, "PIPELINE_ACTION_NOT_ALLOWED");
    gate.resolve();
    const completed = await waitPipeline(f.app, id, ["completed"]);
    assert.equal(completed.id, failed.id);
    assert.equal(completed.resumeCount, 1);
    assert.equal((await retry()).status, 202);
    assert.deepEqual(calls(), [1, 2, 1]);
    assert.deepEqual(models, ["old", "old", ...Array(missing).fill("new")]);
    assert.equal(oldCards.filter((c: any) => c.errorCode === "TASK_IMAGE_PROVIDER_FAILED" && c.errorMessage === "套图图片生成失败").length, missing);
    assert.ok((await cards()).every((c: any) => c.previewUrl && c.errorCode === null && c.errorMessage === null));
  });
}

test("current task versions distinguish partial from complete image failure and preserve attempt errors", async () => {
  for (const expected of ["partial_failed", "failed"]) {
    const fixture = await pipelineFixture({ beforeImage: async (call) => {
      if (call >= 2 || expected === "failed") throw new Error("image failure");
    } });
    assert.equal((await start(fixture.app, fixture.suite.id, "failed-images", twoCards)).status, 202);
    const done = await waitPipeline(fixture.app, fixture.suite.id, [expected]);
    assert.equal(done.errorCode, "TASK_IMAGE_PROVIDER_FAILED");
    assert.equal(done.errorMessage, "套图图片生成失败");
    assert.equal(done.taskIds.length, 2);
    assert.equal(fixture.providerCallCount(), 2);
  }
});

test("only one concurrent start claims a suite and a public runId cannot start a second executor", async () => {
  const gate = Promise.withResolvers<void>();
  const fixture = await pipelineFixture({ beforeCategory: () => gate.promise });
  const { app, suite } = fixture;
  try {
    const starts = await Promise.all(["first", "second"].map((key) => start(app, suite.id, key)));
    assert.deepEqual(starts.map((r) => r.status).sort(), [202, 409]);
    expectError(starts.find((r) => r.status === 409)!, 409, "PIPELINE_ALREADY_RUNNING");
    const [active] = await fixture.pipeline.listRuns(suite.id);
    assert.equal(active.lastResumeKey, null);
    assert.equal(active.status, "running");
    expectError(await start(app, suite.id, "another"), 409, "PIPELINE_ALREADY_RUNNING");
    expectError(await start(app, suite.id, "bypass", oneCard, { runId: active.id }), 409, "PIPELINE_ALREADY_RUNNING");
    expectError(await resume(app, suite.id, "resume_after_interrupt", "wrong-state"), 409, "PIPELINE_ACTION_NOT_ALLOWED");
  } finally {
    gate.resolve();
  }
  const done = await waitPipeline(app, suite.id, ["completed"]);
  expectError(await start(app, suite.id, "public-run-id", oneCard, { runId: done.id }), 400, "INVALID_PIPELINE_START");
  assert.equal(done.resumeCount, 0);
  assert.equal((await fixture.pipeline.listRuns(suite.id)).length, 1);
  assert.equal(fixture.planCallCount(), 1);
  assert.equal(fixture.categoryPromptCallCount(), 1);
  assert.equal(fixture.providerCallCount(), 1);
});

test("resume requires a header and deduplicates concurrent and delayed retries across restarts", async () => {
  const fixture = await pipelineFixture({ providerFails: true });
  const { app, suite } = fixture;
  const action = "retry_base_refine";
  await seedLegacyRefinePause(fixture, "Amazon");
  expectError(await resume(app, suite.id, action, undefined, { idempotencyKey: "body-key" }), 400, "MISSING_IDEMPOTENCY_KEY");
  const duplicates = await Promise.all([resume(app, suite.id, action, "k1"), resume(app, suite.id, action, "k1")]);
  assert.deepEqual(duplicates.map((result) => result.status), [202, 202]);
  assert.equal((await waitPipeline(app, suite.id, ["waiting_base_refine_decision"])).resumeCount, 1);
  assert.equal(fixture.providerCallCount(), 1);
  assert.equal((await resume(app, suite.id, action, "k2")).status, 202);
  assert.equal((await waitPipeline(app, suite.id, ["waiting_base_refine_decision"])).resumeCount, 2);
  const restarted = fixture.newApp();
  const replay = await resume(restarted, suite.id, action, "k1");
  assert.equal(replay.status, 202);
  assert.equal((replay.body as any).data.pipeline.status, "waiting_base_refine_decision");
  assert.equal((replay.body as any).data.pipeline.resumeCount, 2);
  assert.equal(fixture.providerCallCount(), 2);
  fixture.setProviderFails(false);
  assert.equal((await resume(restarted, suite.id, action, "k3")).status, 202);
  assert.equal((await waitPipeline(restarted, suite.id, ["completed"])).resumeCount, 3);
  assert.equal(fixture.providerCallCount(), 4);
});

test("feed excludes empty drafts, paginates by created time, and export honors taskIds", async () => {
  const fixture = await pipelineFixture();
  const { app, suite, repository } = fixture;
  const draft = await repository.createSuite("空草稿");
  assert.equal((await start(app, suite.id, "feed-run", twoCards)).status, 202);
  await waitPipeline(app, suite.id, ["completed"]);
  const clone = await start(app, suite.id, "feed-clone", oneCard, { cloneFrom: { suiteId: suite.id, imageIds: [fixture.inputId] } });
  assert.equal(clone.status, 202);
  const newerId = (clone.body as any).data.suiteId;
  await waitPipeline(app, newerId, ["completed"]);
  await repository.renameSuite(suite.id, "最近更新的旧批次");
  const ids: string[] = [];
  for (const offset of [0, 1]) {
    const page = await app.request("GET", `/api/suites/feed?limit=1&offset=${offset}`);
    assert.equal(page.status, 200);
    const { items, total } = (page.body as any).data;
    assert.equal(total, 2);
    assert.equal(items.length, 1);
    ids.push(items[0].suite.id);
  }
  assert.deepEqual(ids, [newerId, suite.id]);
  assert.ok(!ids.includes(draft.id));

  const state = await app.request("GET", `/api/suites/${suite.id}/studio-state`);
  const cards = (state.body as any).data.cards;
  assert.equal(cards.length, 2);
  const [omitted, selected] = cards;
  assert.notEqual(selected.parentTaskId, omitted.parentTaskId);
  const exported = await app.request("GET", `/api/suites/${suite.id}/delivery/export?taskIds=${selected.parentTaskId}`);
  assert.equal(exported.status, 200);
  assert.ok(exported.raw);
  assert.equal(exported.raw.readUInt16LE(exported.raw.length - 12), 2); // ZIP end record: total central directory entries.
  const entries = readZipEntries(exported.raw);
  const manifest = JSON.parse(entries.get("manifest.json")!.toString("utf8"));
  assert.deepEqual([...entries.keys()].sort(), ["manifest.json", selected.exportPath].sort());
  assert.equal(entries.has(omitted.exportPath), false);
  assert.deepEqual(manifest.items.map((item: { parentTaskId: string }) => item.parentTaskId), [selected.parentTaskId]);
  assert.equal(manifest.items[0].exportPath, selected.exportPath);
});

test("waitUntil backs off progressively and throws PIPELINE_TIMEOUT when expired", async () => {
  const timestamps: number[] = [];
  let calls = 0;
  const result = await waitUntil(
    async () => {
      timestamps.push(Date.now());
      calls += 1;
      return calls >= 4 ? "done" : "pending";
    },
    (value) => value === "done",
    2_000,
  );
  assert.equal(result, "done");
  assert.equal(calls, 4);
  assert.ok(timestamps[3] - timestamps[0] >= 25, "expected progressive backoff across retries");

  let timeoutCalls = 0;
  await assert.rejects(
    () =>
      waitUntil(
        async () => {
          timeoutCalls += 1;
          return false;
        },
        Boolean,
        60,
      ),
    /PIPELINE_TIMEOUT/,
  );
  assert.ok(timeoutCalls >= 2 && timeoutCalls <= 8, `expected bounded backoff polls, got ${timeoutCalls}`);
});

test("batch image generation enforces configured concurrency ceiling across six cards", async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const fixture = await pipelineFixture({
    imageGenerationConcurrency: 2,
    imageRetryDelayMs: 0,
    providerEdit: async (_call, defaultResult) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await new Promise((resolve) => setTimeout(resolve, 15));
        return defaultResult;
      } finally {
        inFlight -= 1;
      }
    },
  });
  const sixCards = { platform: "淘宝", mode: "custom", counts: { main: 2, selling_points: 4, lifestyle: 0, other: 0 } };
  assert.equal((await start(fixture.app, fixture.suite.id, "concurrency-cap-6", sixCards)).status, 202);
  const done = await waitPipeline(fixture.app, fixture.suite.id, ["completed"]);
  assert.equal(done.status, "completed");
  assert.equal(fixture.providerCallCount(), 6);
  assert.equal(maxInFlight, 2);
  const state = await fixture.app.request("GET", `/api/suites/${fixture.suite.id}/studio-state`);
  assert.equal(state.status, 200);
  assert.equal((state.body as any).data.cards.length, 6);
});

for (const [error, expected] of [
  ["IMAGE_PROVIDER_FAILED", "TASK_IMAGE_PROVIDER_FAILED"],
  ["IMAGE_PROVIDER_TIMEOUT", "TASK_IMAGE_PROVIDER_TIMEOUT"],
  ["INVALID_PROVIDER_RESPONSE", "INVALID_GENERATED_IMAGE"],
  ["IMAGE_SIZE_UNSUPPORTED", "IMAGE_SIZE_UNSUPPORTED"],
]) {
  test(`套图遇到 ${error} 只调用一次生图，手动重绘才再次调用`, async () => {
    const f = await pipelineFixture({
      providerEdit: async (call, result) => {
        if (call === 1) throw new Error(error);
        return result;
      },
    });
    assert.equal((await start(f.app, f.suite.id, "start", oneCard)).status, 202);
    assert.equal((await waitPipeline(f.app, f.suite.id, ["failed"])).errorCode, expected);
    assert.equal(f.providerCallCount(), 1);
    const [task] = await f.taskRepository.listTasks(f.suite.id);
    const redraw = await f.app.request("POST", `/api/suite-tasks/${task.id}/generation`, {
      headers: { "idempotency-key": "manual" },
    });
    assert.equal(redraw.status, 202);
    await eventually(async () => (await f.taskRepository.getBatch(redraw.body.data.batchId))?.status === "completed");
    assert.equal(f.providerCallCount(), 2);
  });
}

test("套图单卡的附加提示词只进入本次重绘，非法输入不会启动生图", async () => {
  const f = await pipelineFixture();
  await start(f.app, f.suite.id, "start", oneCard);
  await waitPipeline(f.app, f.suite.id, ["completed"]);
  const [task] = await f.taskRepository.listTasks(f.suite.id);
  const redraw = (additionalPrompt: unknown) => f.app.request("POST", `/api/suite-tasks/${task.id}/generation`, {
    headers: { "idempotency-key": "manual-redraw" }, body: { additionalPrompt },
  });
  for (const invalid of ["长".repeat(501), null, 42]) {
    assert.equal((await redraw(invalid)).status, 400);
  }
  assert.equal(f.providerCallCount(), 1);
  const submitted = await redraw("  增强金属反光  ");
  assert.equal(submitted.status, 202);
  await eventually(async () => (await f.taskRepository.getBatch(submitted.body.data.batchId))?.status === "completed");
  const { versions } = await f.taskRepository.listTaskVersions(task.id);
  const current = versions.find((version) => version.isCurrent)!;
  assert.equal(current.promptSnapshot.prompt, task.promptDraft + "\n\n单卡人工补充：增强金属反光");
  assert.match(String(current.promptSnapshot.providerPrompt), /单卡人工补充：增强金属反光/);
  assert.equal((await f.taskRepository.getTask(task.id))?.promptDraft, task.promptDraft);
  assert.equal(f.providerCallCount(), 2);
});

test("partial_failed pipeline converges to completed once single-card retry fills all cards", async () => {
  const fixture = await pipelineFixture({
    imageRetryDelayMs: 0,
    providerEdit: async (call, defaultResult) => {
      if (call === 2) throw new Error("IMAGE_PROVIDER_FAILED");
      return defaultResult;
    },
  });
  assert.equal((await start(fixture.app, fixture.suite.id, "partial-then-retry", twoCards)).status, 202);
  const partial = await waitPipeline(fixture.app, fixture.suite.id, ["partial_failed"]);
  assert.equal(partial.status, "partial_failed");
  assert.equal(partial.errorCode, "TASK_IMAGE_PROVIDER_FAILED");

  const beforeRetryState = await fixture.app.request("GET", `/api/suites/${fixture.suite.id}/studio-state`);
  assert.equal(beforeRetryState.status, 200);
  const pendingCard = (beforeRetryState.body as any).data.cards.find((card: any) => card.sourceRole === "pending");
  assert.ok(pendingCard);

  const retried = await fixture.app.request("POST", `/api/suite-tasks/${pendingCard.parentTaskId}/generation`, {
    headers: { "Idempotency-Key": "single-card-retry-converge" },
  });
  assert.equal(retried.status, 202);
  const retryBatchId = (retried.body as any).data.batchId;
  await eventually(async () => (await fixture.taskRepository.getBatch(retryBatchId))?.status === "completed");

  const afterRetryState = await fixture.app.request("GET", `/api/suites/${fixture.suite.id}/studio-state`);
  assert.equal(afterRetryState.status, 200);
  assert.equal((afterRetryState.body as any).data.pipeline.status, "completed");
  assert.equal((afterRetryState.body as any).data.pipeline.currentPhase, "done");
  assert.equal((afterRetryState.body as any).data.pipeline.errorCode, null);
  assert.equal((afterRetryState.body as any).data.pipeline.errorMessage, null);
  assert.ok((afterRetryState.body as any).data.cards.every((card: any) => card.sourceRole !== "pending"));

  // Also verify getStudioState directly converges a persisted stale partial_failed run when all cards are ready.
  await fixture.pipeline.updateRun(partial.id, {
    status: "partial_failed",
    errorCode: "TASK_IMAGE_PROVIDER_FAILED",
    errorMessage: "套图图片生成失败",
  });
  const convergedState = await fixture.app.request("GET", `/api/suites/${fixture.suite.id}/studio-state`);
  assert.equal(convergedState.status, 200);
  assert.equal((convergedState.body as any).data.pipeline.status, "completed");
  assert.equal((convergedState.body as any).data.pipeline.errorCode, null);
  assert.equal((convergedState.body as any).data.pipeline.errorMessage, null);
  const persisted = await fixture.pipeline.getRun(partial.id);
  assert.equal(persisted?.status, "completed");
  assert.equal(persisted?.errorCode, null);
});

test("smart mode clears leftover sellingPointLayouts and never forwards them to planners", async () => {
  const planCalls: PlanLlmInput[] = [];
  const categoryCalls: CategoryPromptLlmInput[] = [];
  const { app, suite } = await pipelineFixture({
    beforePlan: (input) => { planCalls.push(input); },
    beforeCategory: async (_call, input) => { categoryCalls.push(input); },
  });
  const started = await start(app, suite.id, "smart-clears-layouts", {
    ...visualChoices,
    mode: "smart",
  });
  assert.equal(started.status, 202);
  const done = await waitPipeline(app, suite.id, ["completed"]);
  assert.deepEqual(done.config.sellingPointLayouts, []);
  assert.equal(planCalls.length, 1);
  assert.equal(Object.hasOwn(planCalls[0].dynamicInput, "selling_point_layouts"), false);
  for (const call of categoryCalls) {
    assert.equal(Object.hasOwn(call.dynamicInput, "selling_point_layouts"), false);
  }
});

test("selling-point categories lift main-image text ban on eBay and provider.edit receives slimmed providerPrompt", async () => {
  const repository = new MemorySuiteRepository();
  const storage = new MemoryStorage();
  const prompts = new MemoryPromptRepository();
  for (const name of ["general-structure-plan-groups.md", "general-category-prompt-groups.md"]) {
    const record = parseNormalizedPromptMarkdown(await readFile(new URL(`../prompt/normalized/${name}`, import.meta.url), "utf8"), name);
    const [version] = await prompts.importRecords([record]);
    await prompts.publishVersion(version.templateVersionId);
  }
  const suite = await repository.createSuite("eBay 卖点直出测试");
  const bytes = await sharp({ create: { width: 16, height: 16, channels: 3, background: "white" } }).png().toBuffer();
  const inputId = randomUUID();
  const originalKey = `suites/${suite.id}/inputs/${inputId}/original`;
  const thumbKey = `suites/${suite.id}/inputs/${inputId}/thumbnail`;
  await storage.put({ key: originalKey, bytes, contentType: "image/png" });
  await storage.put({ key: thumbKey, bytes, contentType: "image/png" });
  await repository.createInputImage({ id: inputId, suiteId: suite.id, ordinal: 1, originalObjectKey: originalKey, thumbnailObjectKey: thumbKey, sha256: "e".repeat(64), width: 16, height: 16, mimeType: "image/png", originalFilename: "product.png", currentBaseVersionId: null, createdAt: new Date().toISOString() });

  const seenCategoryInputs = new Map<string, CategoryPromptLlmInput>();
  const seenProviderPrompts: string[] = [];
  const taskRepository = new MemoryTaskRepository();
  const app = createSuiteStudioApp({
    repository,
    storage,
    promptRepository: prompts,
    planRepository: new MemoryPlanRepository(),
    categoryPromptRepository: new MemoryCategoryPromptRepository(),
    taskRepository,
    platformRepository: {
      find: async (code) => ({
        code,
        name: "eBay",
        marketScope: "overseas",
        mainImageBackground: "pure_white_required",
        mainImageStrategy: "主图必须使用纯白背景（RGB 255,255,255），商品主体完整清晰，不得添加文字、Logo、水印、边框或装饰。",
        galleryStrategy: "多角度、细节与卖点",
        textStrategy: "首图/主图不添加文字、Logo、水印或装饰；卖点图与细节副图允许并鼓励使用清晰、克制、有事实依据的商业卖点标题、图标与标注。",
        modelStrategy: "",
        sourceNote: "",
        sortOrder: 40,
      }),
      listEnabled: async () => [],
    },
    provider: {
      async edit(request) {
        seenProviderPrompts.push(request.prompt);
        return { bytes, mimeType: "image/png" };
      },
    },
    llmClient: {
      provider: "fake",
      model: "fake",
      isFake: true,
      async generatePlan() {
        return {
          schemaVersion: "suite-structure-plan-v2",
          status: "READY_FOR_REVIEW",
          mainAllocation: { category: "main", count: 1, reason: "主图", sourceImageIds: [inputId], factRefs: ["human_supplement"], missingFacts: [] },
          detailImageCount: 2,
          categoryAllocations: ["feature_benefit", "material_detail", "lifestyle_use", "comparison", "size_scale", "appearance_angles", "included_items", "compatibility_application", "variant_bundle", "packaging_unboxing", "care_instruction"].map((category) => ({
            category,
            requirement: "optional",
            count: category === "feature_benefit" || category === "material_detail" ? 1 : 0,
            reason: "",
            sourceImageIds: [inputId],
            factRefs: category === "feature_benefit" || category === "material_detail" ? ["human_supplement"] : [],
            missingFacts: [],
          })),
          globalStyleCard: { promptPrefix: "深空灰蓝金属质感商业棚拍" },
        };
      },
      async generateCategoryPrompt(input) {
        seenCategoryInputs.set(input.categoryCode, input);
        return {
          schemaVersion: "suite-category-prompt-v1",
          category: input.categoryCode,
          items: [{
            stableId: `${input.categoryCode}-1`,
            category: input.categoryCode,
            title: input.categoryCode === "main" ? "白底主图" : "卖点直出",
            purpose: "展示商品",
            referenceImageIds: [inputId],
            factRefs: ["human_supplement"],
            prompt: input.categoryCode === "main" ? "正面平视展示商品主体" : '深蓝撞色商业版式，主标题 "65W Fast Charge"',
            allowsTextOverlay: input.categoryCode === "main" ? "no" : "yes",
            textContent: input.categoryCode === "main" ? [] : [{ text: "65W Fast Charge", source: "human_supplement" }, { text: "GaN Tech", source: "human_supplement" }],
            aspectRatio: input.categoryCode === "main" ? "1:1" : "3:4",
            suggestedParams: {},
          }],
        };
      },
    },
  });

  const started = await start(app, suite.id, "ebay-selling-points", {
    platform: "ebay",
    mode: "custom",
    counts: { main: 1, selling_points: 2, lifestyle: 0, other: 0 },
    sellingPoints: "65W Fast Charge; GaN Tech; " + "冗余补充信息".repeat(150),
  });
  assert.equal(started.status, 202);
  await waitPipeline(app, suite.id, ["completed"]);

  const fbRule = String(seenCategoryInputs.get("feature_benefit")?.dynamicInput.platform_text_rule);
  const mdRule = String(seenCategoryInputs.get("material_detail")?.dynamicInput.platform_text_rule);
  const mainRule = String(seenCategoryInputs.get("main")?.dynamicInput.platform_text_rule);
  assert.match(fbRule, /卖点图与细节图允许并应呈现.*不得套用首图禁字规则/);
  assert.match(mdRule, /卖点图与细节图允许并应呈现.*不得套用首图禁字规则/);
  assert.doesNotMatch(mainRule, /不得套用首图禁字规则/);

  assert.equal(seenProviderPrompts.length, 3);
  for (const prompt of seenProviderPrompts) {
    assert.doesNotMatch(prompt, /系统安全约束：/);
    assert.doesNotMatch(prompt, /商品事实约束：/);
    assert.doesNotMatch(prompt, /平台约束：/);
    assert.doesNotMatch(prompt, /单卡人工补充：无/);
    assert.doesNotMatch(prompt, /冗余补充信息/);
    assert.match(prompt, /全局风格卡：深空灰蓝金属质感商业棚拍/);
  }
  const mainProviderPrompt = seenProviderPrompts.find((p) => p.includes("正面平视展示商品主体"))!;
  assert.match(mainProviderPrompt, /RGB 255,255,255/);
  const detailProviderPrompts = seenProviderPrompts.filter((p) => p.includes("65W Fast Charge"));
  assert.equal(detailProviderPrompts.length, 2);
  for (const detailPrompt of detailProviderPrompts) {
    assert.doesNotMatch(detailPrompt, /RGB 255,255,255/);
    assert.match(detailPrompt, /"GaN Tech"/);
  }

  const tasks = await taskRepository.listTasks(suite.id);
  for (const task of tasks) {
    const { attempts } = await taskRepository.listTaskVersions(task.id);
    assert.match(String(attempts[0].promptSnapshot.finalPrompt), /系统安全约束：/);
    assert.ok(typeof attempts[0].promptSnapshot.providerPrompt === "string");
    assert.doesNotMatch(String(attempts[0].promptSnapshot.providerPrompt), /系统安全约束：/);
  }
});

test("retry_failed 从规划或品类提示词失败处恢复，复用已确认结构", async t => {
  for (const phase of ["structure_planning", "category_prompting"]) {
    let fail = true, plans = 0;
    const f = await pipelineFixture({
      beforePlan() {
        plans++;
        if (fail && phase === "structure_planning") throw Error("LLM_TIMEOUT");
      },
      async beforeCategory() { if (fail) throw Error("LLM_TIMEOUT"); },
    });
    t.after(() => f.app.dispose());
    const id = f.suite.id;
    await start(f.app, id, "plan");
    const failed = await waitPipeline(f.app, id, ["failed"]);
    assert.equal(failed.currentPhase, phase);
    const previousPlans = plans;
    fail = false;
    const r = await resume(f.app, id, "retry_failed", "recover");
    assert.equal(r.status, 202);
    assert.equal((r.body as any).data.pipeline.currentPhase, phase);
    const completed = await waitPipeline(f.app, id, ["completed"]);
    assert.equal(plans - previousPlans, phase === "category_prompting" ? 0 : 1);
    if (phase === "category_prompting") assert.equal(completed.structureSnapshotId, failed.structureSnapshotId);
  }
});

test("retry_failed 校验所属账号和断点所需模型，归档后不重建任务", async t => {
  const { service, reader, admin } = await createRoleSessions();
  const session = await service.authenticateHeaders(reader);
  assert.ok(session.authenticated);
  const f = await runWithOwnerUserId(session.user.id, () => pipelineFixture({ providerFails: true }));
  const app = f.newApp(service);
  const empty = new ModelSettings({ async read() {
    return { channels: [], preferences: { image: null, vision: null, video: null } };
  }, async update() { throw Error(); } });
  const unconfigured = f.newApp(service, empty);
  t.after(() => Promise.all([app.dispose(), unconfigured.dispose(), f.app.dispose()]));
  const id = f.suite.id;
  await app.request("POST", "/api/suites/one-click-generate", {
    headers: { ...reader, "Idempotency-Key": "initial" }, body: { suiteId: id, config: oneCard },
  });
  const failed = await waitPipeline(app, id, ["failed"], reader);
  const retry = (headers = reader) => unconfigured.request("POST", `/api/suites/${id}/one-click-generate/resume`, {
    headers: { ...headers, "Idempotency-Key": "retry" }, body: { action: "retry_failed" },
  });
  expectError(await retry(admin), 404, "INVALID_SUITE_ID");
  expectError(await retry(), 503, "IMAGE_MODEL_NOT_CONFIGURED");
  await f.taskRepository.updateTask(failed.taskIds[0], { status: "archived" });
  expectError(await retry(), 409, "NO_TASKS_TO_GENERATE");
  await f.pipeline.updateRun(failed.id, { taskIds: [] });
  expectError(await retry(), 503, "VISION_MODEL_NOT_CONFIGURED");
  await f.pipeline.updateRun(failed.id, { structureSnapshotId: null, currentPhase: "base_refining" });
  expectError(await retry(), 503, "IMAGE_MODEL_NOT_CONFIGURED");
});

test("单张重试逐步将整批失败推进到部分失败和已完成", async t => {
  const f = await pipelineFixture({ providerFails: true });
  t.after(() => f.app.dispose());
  await start(f.app, f.suite.id, "initial", twoCards);
  const run = await waitPipeline(f.app, f.suite.id, ["failed"]);
  f.setProviderFails(false);
  for (const [index, status] of ["partial_failed", "completed"].entries()) {
    const r = await f.app.request("POST", `/api/suite-tasks/${run.taskIds[index]}/generation`, {
      headers: { "Idempotency-Key": "single-" + index }, body: {},
    });
    assert.equal(r.status, 202);
    await eventually(async () => (await f.pipeline.getRun(run.id))?.status === status);
  }
});

async function generatedShot(f: Awaited<ReturnType<typeof pipelineFixture>>, categoryCode = "lifestyle_use") {
  const task = (await f.taskRepository.listTasks(f.suite.id)).find(row => row.categoryCode === categoryCode);
  assert.ok(task);
  const { attempts: [attempt], versions: [version] } = await f.taskRepository.listTaskVersions(task.id);
  const request = f.imageRequests.find(row => row.requestId === attempt.id);
  assert.ok(request);
  return { task, attempt, version, request };
}

test("复杂接线商品主图严格单图，场景图按序冻结三张，重绘继承各自商品图并移除旧角色声明", async t => {
  const f = await pipelineFixture({
    imageCount: 4, multiReference: true, cable: true, supportsMultipleImages: true,
    async beforeCategory(_, input) {
      const topology = JSON.parse(String(input.dynamicInput.product_topology));
      assert.deepEqual(topology.structuralAnchors, ["接口在背面", "充电线连接手机"]);
      assert.deepEqual(topology.imageRoles.map((role: { imageId: string }) => role.imageId), input.inputImageIds);
    },
  });
  t.after(() => f.app.dispose());
  await start(f.app, f.suite.id, "multi", { ...sceneCards, platform: "eBay" });
  await waitPipeline(f.app, f.suite.id, ["completed"]);
  const main = await generatedShot(f, "main");
  assert.deepEqual(main.task.referenceImageIds, f.imageIds);
  assert.equal(main.attempt.requestSummary.imageCount, 1);
  assert.deepEqual(main.request.images?.map(image => image.role), ["product"]);
  assert.match(main.request.prompt, /^主图必须使用纯白背景/);
  assert.doesNotMatch(main.request.prompt, /参考图角色说明/);
  const { task, attempt, version, request } = await generatedShot(f);
  assert.deepEqual(task.referenceImageIds, f.imageIds);
  assert.equal(attempt.sourceInputImageId, f.inputId);
  assert.equal(attempt.requestSummary.imageCount, 3);
  const roles = ["product_primary", "product_detail", "product_detail"];
  assert.deepEqual(attempt.requestSummary.inputRoles, roles);
  assert.deepEqual(request.images?.map(image => image.role), roles);
  assert.deepEqual(request.images?.map(image => image.filename), ["product-1.png", "product-2.png", "product-3.png"]);
  const keys = f.imageIds.slice(0, 3).map(id => `suites/${f.suite.id}/inputs/${id}/original`);
  assert.deepEqual((attempt.contextSnapshot.inputImages as { objectKey: string }[]).map(image => image.objectKey), keys);
  assert.equal(request.prompt, attempt.promptSnapshot.providerPrompt);
  assert.match(request.prompt, /^参考图角色说明：.*第2–3张图/);
  assert.equal(attempt.promptSnapshot.finalPrompt, task.promptDraft);
  assert.doesNotMatch(task.promptDraft, /参考图角色说明/);
  const redraw = await f.app.request("POST", `/api/suite-tasks/${task.id}/generation`, {
    headers: { "idempotency-key": "multi-edit" }, body: { editSourceVersionId: version.id, additionalPrompt: "增强反光" },
  });
  assert.equal(redraw.status, 202);
  await eventually(async () => (await f.taskRepository.getBatch(redraw.body.data.batchId))?.status === "completed");
  const edit = f.imageRequests.at(-1)!;
  assert.deepEqual(edit.images?.map(image => image.role), ["source", "product", "product", "product"]);
  assert.match(edit.prompt, /^第 1 张为待编辑图/);
  assert.match(edit.prompt, /增强反光/);
  assert.doesNotMatch(edit.prompt, /参考图角色说明/);
  const current = (await f.taskRepository.listTaskVersions(task.id)).versions.find(v => v.isCurrent)!;
  assert.deepEqual((current.contextSnapshot.inputImages as { objectKey: string }[]).map(image => image.objectKey), [version.objectKey, ...keys]);
  const mainRedraw = await f.app.request("POST", `/api/suite-tasks/${main.task.id}/generation`, {
    headers: { "idempotency-key": "main-edit" }, body: { editSourceVersionId: main.version.id, additionalPrompt: "增强反光" },
  });
  assert.equal(mainRedraw.status, 202);
  await eventually(async () => (await f.taskRepository.getBatch(mainRedraw.body.data.batchId))?.status === "completed");
  const mainEdit = f.imageRequests.at(-1)!;
  assert.deepEqual(mainEdit.images?.map(image => image.role), ["source", "product"]);
  assert.match(mainEdit.prompt, /^第 1 张为待编辑图.*\n主图必须使用纯白背景/);
  assert.doesNotMatch(mainEdit.prompt, /参考图角色说明/);
});

test("带线商品的单主体撞色卖点图只发送主视角，接线场景允许三张参考图", async t => {
  const f = await pipelineFixture({ imageCount: 4, multiReference: true, cable: true, featurePrompt: "单主体撞色构图" });
  t.after(() => f.app.dispose());
  await start(f.app, f.suite.id, "single-hero", { ...sceneCards, counts: { ...sceneCards.counts, selling_points: 1 } });
  await waitPipeline(f.app, f.suite.id, ["completed"]);
  for (const [category, count] of [["main", 1], ["feature_benefit", 1], ["lifestyle_use", 3]] as const) {
    const { task, attempt, request } = await generatedShot(f, category);
    assert.deepEqual(task.referenceImageIds, f.imageIds);
    assert.equal(request.images?.length, count);
    assert.equal(attempt.requestSummary.imageCount, count);
    const topology = attempt.contextSnapshot.productTopology as ProductTopology;
    assert.deepEqual(topology.imageRoles.map(role => role.imageId), f.imageIds.slice(0, count));
  }
});

test("画布改选场景图主视角后优先新主图，原主图作为辅助图且不重复", async t => {
  const f = await pipelineFixture({ imageCount: 2, multiReference: true, cable: true });
  t.after(() => f.app.dispose());
  await start(f.app, f.suite.id, "pair", sceneCards);
  await waitPipeline(f.app, f.suite.id, ["completed"]);
  const { task } = await generatedShot(f);
  const url = `/api/suite-tasks/${task.id}`;
  const patch = await f.app.request("PATCH", url, { body: { sourceInputImageId: f.imageIds[1] } });
  assert.equal(patch.status, 200);
  const submitted = await f.app.request("POST", url + "/generation", { headers: { "idempotency-key": "reorder" } });
  assert.equal(submitted.status, 202);
  await eventually(async () => (await f.taskRepository.getBatch(submitted.body.data.batchId))?.status === "completed");
  const { attempts } = await f.taskRepository.listTaskVersions(task.id);
  assert.equal(attempts.length, 2);
  const sceneRequests = f.imageRequests.filter(request => attempts.some(a => a.id === request.requestId));
  assert.equal(sceneRequests.length, 2);
  for (const [i, request] of sceneRequests.entries()) {
    const attempt = attempts.find(a => a.id === request.requestId)!;
    assert.equal(attempt.sourceInputImageId, f.imageIds[i]);
    assert.equal(attempt.requestSummary.imageCount, 2);
    assert.deepEqual(request.images?.map(image => image.role), ["product_primary", "product_detail"]);
    assert.match(request.prompt, /^参考图角色说明：.*第2张图/);
    const keys = [f.imageIds[i], f.imageIds[1 - i]].map(id => `suites/${f.suite.id}/inputs/${id}/original`);
    assert.equal(attempt.sourceObjectKey, keys[0]);
    assert.deepEqual((attempt.contextSnapshot.inputImages as { objectKey: string }[]).map(item => item.objectKey), keys);
  }
});

for (const mode of ["单图", "渠道不支持多图", "辅助图记录被删除且另一张对象缺失"]) {
  test(`套图${mode}时保留单图角色和文件名`, async t => {
    const f = await pipelineFixture({
      imageCount: mode === "单图" ? 1 : 3, multiReference: true, cable: true,
      supportsMultipleImages: mode !== "渠道不支持多图",
      async beforeCategory(_, input) {
        if (input.categoryCode !== "lifestyle_use" || mode !== "辅助图记录被删除且另一张对象缺失") return;
        await f.repository.removeInputImage(f.suite.id, f.imageIds[1]);
        await f.storage.delete(`suites/${f.suite.id}/inputs/${f.imageIds[2]}/original`);
      },
    });
    t.after(() => f.app.dispose());
    await start(f.app, f.suite.id, "single", sceneCards);
    await waitPipeline(f.app, f.suite.id, ["completed"]);
    const { attempt, request } = await generatedShot(f);
    assert.deepEqual((attempt.contextSnapshot.productTopology as ProductTopology).imageRoles.map(role => role.imageId), [f.inputId]);
    assert.equal(attempt.requestSummary.imageCount, 1);
    assert.deepEqual(attempt.requestSummary.inputRoles, ["product"]);
    assert.deepEqual(request.images?.map(image => image.role), ["product"]);
    assert.equal(request.imageFilename, "_.png");
    assert.doesNotMatch(request.prompt, /参考图角色说明/);
  });
}

test("历史精修批次对每个视角分别使用白底基图，来源字段只记录第一张", async t => {
  const f = await pipelineFixture({ imageCount: 2, multiReference: true, cable: true });
  t.after(() => f.app.dispose());
  await seedLegacyRefinePause(f, "Amazon", sceneCards);
  assert.equal((await resume(f.app, f.suite.id, "retry_base_refine", "multi-refine")).status, 202);
  await waitPipeline(f.app, f.suite.id, ["completed"]);
  const bases = await Promise.all(f.imageIds.map(async id => {
    const [base] = await f.repository.listBaseImageVersions(f.suite.id, id);
    return base;
  }));
  const { attempt } = await generatedShot(f);
  assert.equal(attempt.sourceKind, "base");
  assert.equal(attempt.sourceInputImageId, f.imageIds[0]);
  assert.equal(attempt.sourceBaseVersionId, bases[0].id);
  assert.equal(attempt.sourceObjectKey, bases[0].objectKey);
  assert.deepEqual((attempt.contextSnapshot.inputImages as { objectKey: string }[]).map(i => i.objectKey), bases.map(b => b.objectKey));
});

test("中间辅助图丢失时，后续有效图片按实际顺序重新编号", async t => {
  const inspections: VisualQcLlmInput[] = [];
  const f = await pipelineFixture({
    imageCount: 4, multiReference: true, scopedAnchors: true,
    async inspectGeneratedImage(input) {
      inspections.push(input);
      return { issues: [] };
    },
    async beforeCategory(_, input) {
      if (input.categoryCode !== "lifestyle_use") return;
      await f.storage.delete(`suites/${f.suite.id}/inputs/${f.imageIds[1]}/original`);
    },
  });
  t.after(() => f.app.dispose());
  await start(f.app, f.suite.id, "missing-middle", { ...sceneCards, visualQc: true });
  await waitPipeline(f.app, f.suite.id, ["completed"]);
  const { request, attempt } = await generatedShot(f);
  for (const [category, indexes] of [["main", [0]], ["lifestyle_use", [0, 2]]] as const) {
    const shot = await generatedShot(f, category);
    await auditCurrent(f, shot.task.id);
    const inspection = inspections.find(input => input.categoryCode === category)!;
    assert.equal(inspection.referenceImages.length, indexes.length);
    assert.deepEqual(inspection.productTopology, shot.attempt.contextSnapshot.productTopology);
    assert.deepEqual(inspection.productTopology?.imageRoles.map(role => role.imageId), indexes.map(i => f.imageIds[i]));
    assert.deepEqual(inspection.productTopology?.structuralAnchors,
      indexes.map(i => ({ text: `电源线视角${i}`, imageIds: [f.imageIds[i]] })));
  }
  assert.deepEqual(request.images?.map(i => [i.filename, i.role]), [
    ["product-1.png", "product_primary"], ["product-2.png", "product_detail"],
  ]);
  assert.match(request.prompt, /第2张图仅作/);
  const refs = attempt.contextSnapshot.inputImages as { objectKey: string }[];
  assert.equal(refs[1].objectKey, `suites/${f.suite.id}/inputs/${f.imageIds[2]}/original`);
});

async function auditCurrent(f: Awaited<ReturnType<typeof pipelineFixture>>, taskId: string) {
  const result = await f.app.request("POST", `/api/tasks/${taskId}/visual-audit`, { body: {} });
  assert.equal(result.status, 202, JSON.stringify(result.body));
  await eventually(async () => {
    const [current] = (await f.taskRepository.listTaskVersions(taskId)).versions;
    return !!current.contextSnapshot.visualQc && !current.contextSnapshot.visualAuditPending;
  });
}

const cableQc = {
  schemaVersion: "visual-qc-v1", verdict: "repair", repairDirective: "只保留原出线口的一根线",
  issues: [{ kind: "extra_cable", severity: "severe", description: "多出第二根线" }],
};

test("视觉核对只提示，用户点选修复后仅用原始多角度输入纠偏，人工重绘清空质检", async t => {
  const inspections: VisualQcLlmInput[] = [];
  const faulty = await sharp({ create: { width: 20, height: 20, channels: 3, background: "red" } }).png().toBuffer();
  const f = await pipelineFixture({
    imageCount: 2, multiReference: true, cable: true,
    async providerEdit(_, result, request) {
      return request.images?.length === 2 && !request.prompt.includes("拓扑纠偏修正") ? { ...result, bytes: faulty } : result;
    },
    async inspectGeneratedImage(input) {
      if (input.categoryCode === "main") return { issues: [] };
      inspections.push(input);
      return inspections.length === 1 ? cableQc : { schemaVersion: "visual-qc-v1", verdict: "pass", issues: [] };
    },
  });
  t.after(() => f.app.dispose());
  await start(f.app, f.suite.id, "qc", { ...sceneCards, visualAuditMode: "high_risk", maxAuditCount: 1 });
  await waitPipeline(f.app, f.suite.id, ["completed"]);
  const { task: { id: taskId }, attempt, version, request } = await generatedShot(f);
  const state = async () => (await f.app.request("GET", `/api/suites/${f.suite.id}/studio-state`)).body.data;
  const scene = async () => (await state()).cards.find((row: { parentTaskId: string }) => row.parentTaskId === taskId);
  await eventually(async () => (await scene()).visualQc?.status === "warning");
  assert.equal(f.imageRequests.length, 2);
  assert.equal(inspections.length, 1);
  const card = await scene();
  assert.equal(card.visualQc.repairDirective, cableQc.repairDirective);
  assert.deepEqual(card.visualQc, (await f.taskRepository.listTaskVersions(taskId)).versions[0].contextSnapshot.visualQc);
  const repairJob = await f.app.request("POST", `/api/tasks/${taskId}/generate`, {
    headers: { "idempotency-key": "explicit-repair" },
    body: { redrawMode: "from_original", additionalPrompt: "【拓扑纠偏修正】" + card.visualQc.repairDirective },
  });
  assert.equal(repairJob.status, 202);
  await eventually(async () => (await f.taskRepository.getBatch(repairJob.body.data.batchId))?.status === "completed");
  const repair = f.imageRequests.at(-1)!;
  assert.equal((await scene()).visualQc, null);
  await auditCurrent(f, taskId);
  assert.equal(f.imageRequests.length, 3);
  assert.equal(inspections.length, 2);
  assert.deepEqual(inspections[0].productTopology?.structuralAnchors, ["接口在背面", "充电线连接手机"]);
  assert.equal(inspections[0].categoryCode, "lifestyle_use");
  assert.equal(inspections[0].referenceImages.length, 2);
  assert.equal(inspections[0].generatedImage.mimeType, "image/jpeg");
  assert.deepEqual(repair.images, request.images);
  assert.ok(repair.images?.every(image => !image.bytes.equals(faulty)));
  assert.match(repair.prompt, /【拓扑纠偏修正】/);
  assert.equal(version.width, 20);
  const [repaired] = (await f.taskRepository.listTaskVersions(taskId)).versions;
  assert.equal(repaired.width, 16);
  assert.equal(attempt.contextSnapshot.visualQcEnabled, true);
  assert.equal(attempt.contextSnapshot.visualQc, undefined);
  assert.deepEqual(attempt.promptSnapshot, version.promptSnapshot);
  assert.equal(version.promptSnapshot.providerPrompt, request.prompt);
  assert.equal(repaired.promptSnapshot.providerPrompt, repair.prompt);
  assert.equal(repaired.promptSnapshot.redrawMode, "from_original");
  assert.equal((await scene()).visualQc.status, "passed");
  assert.deepEqual((await scene()).visualQc, repaired.contextSnapshot.visualQc);
  const redraw = await f.app.request("POST", `/api/suite-tasks/${taskId}/generation`, {
    headers: { "idempotency-key": "qc-edit" }, body: { editSourceVersionId: repaired.id, additionalPrompt: "增加亮度" },
  });
  assert.equal(redraw.status, 202);
  await eventually(async () => (await f.taskRepository.getBatch(redraw.body.data.batchId))?.status === "completed");
  const [current] = (await f.taskRepository.listTaskVersions(taskId)).versions;
  assert.equal(current.contextSnapshot.visualQcEnabled, false);
  assert.equal(current.promptSnapshot.repairedProviderPrompt, undefined);
  assert.equal((await scene()).visualQc, null);
  assert.equal(inspections.length, 2);
  assert.equal(f.imageRequests.length, 4);
});

for (const disabled of ["default", "config", "env"]) {
  test(`关闭视觉质检（${disabled}）时不请求视觉模型`, async t => {
    const old = process.env.VISUAL_QC_ENABLED;
    t.after(() => {
      if (old === undefined) delete process.env.VISUAL_QC_ENABLED;
      else process.env.VISUAL_QC_ENABLED = old;
    });
    process.env.VISUAL_QC_ENABLED = disabled === "env" ? " false " : "true";
    let checks = 0;
    const f = await pipelineFixture({ async inspectGeneratedImage() { checks++; return cableQc; } });
    t.after(() => f.app.dispose());
    await start(f.app, f.suite.id, "disabled", disabled === "default" ? oneCard : { ...oneCard, visualQc: disabled !== "config" });
    const run = await waitPipeline(f.app, f.suite.id, ["completed"]);
    const [attempt] = (await f.taskRepository.listTaskVersions(run.taskIds[0])).attempts;
    assert.equal(attempt.contextSnapshot.visualQcEnabled, false);
    assert.equal(checks, 0);
    assert.equal(f.providerCallCount(), 1);
  });
}

test("高风险镜头只有旧开关、无额度、零额度或关闭自动核对时不检查", async t => {
  for (const config of [
    { visualQc: true },
    { visualAuditMode: "high_risk" },
    { visualAuditMode: "high_risk", maxAuditCount: 0 },
    { visualAuditMode: "off", maxAuditCount: 2 },
  ]) {
    let checks = 0;
    const f = await pipelineFixture({
      multiReference: true, imageCount: 2, cable: true,
      async inspectGeneratedImage() { checks++; return cableQc; },
    });
    t.after(() => f.app.dispose());
    await start(f.app, f.suite.id, "no-budget", { ...sceneCards, ...config });
    const run = await waitPipeline(f.app, f.suite.id, ["completed"]);
    for (const taskId of run.taskIds) {
      const [version] = (await f.taskRepository.listTaskVersions(taskId)).versions;
      assert.equal(version.contextSnapshot.visualQcEnabled, false);
      assert.equal(version.contextSnapshot.visualAuditPending, undefined);
    }
    assert.equal(checks, 0);
    assert.equal(f.providerCallCount(), 2);
  }
});

for (const failure of ["timeout", "invalid-image"]) {
  test(`纠偏重绘异常（${failure}）时完成套图并保留首图`, async t => {
    let checks = 0;
    const f = await pipelineFixture({
      async inspectGeneratedImage() { return ++checks === 1 ? cableQc : { issues: [] }; },
      async providerEdit(call, image) {
        if (call === 1) return image;
        if (failure === "timeout") throw new Error("IMAGE_TIMEOUT");
        return { ...image, bytes: Buffer.from("broken") };
      },
    });
    t.after(() => f.app.dispose());
    await start(f.app, f.suite.id, "fallback", { ...oneCard, visualQc: true });
    const run = await waitPipeline(f.app, f.suite.id, ["completed"]);
    await auditCurrent(f, run.taskIds[0]);
    assert.equal(f.providerCallCount(), 1);
    const repair = await f.app.request("POST", `/api/tasks/${run.taskIds[0]}/generate`, {
      headers: { "idempotency-key": failure }, body: { redrawMode: "from_original", additionalPrompt: cableQc.repairDirective },
    });
    assert.equal(repair.status, 202);
    await eventually(async () => (await f.taskRepository.getBatch(repair.body.data.batchId))?.status === "failed");
    const { attempts: [attempt, failed], versions: [version] } = await f.taskRepository.listTaskVersions(run.taskIds[0]);
    assert.equal(f.providerCallCount(), 2);
    assert.equal(failed.errorCode, failure === "timeout" ? "TASK_IMAGE_PROVIDER_TIMEOUT" : "INVALID_GENERATED_IMAGE");
    assert.equal(attempt.status, "succeeded");
    assert.equal(version.width, 16);
    assert.equal(version.promptSnapshot.repairedProviderPrompt, undefined);
    const state = await f.app.request("GET", `/api/suites/${f.suite.id}/studio-state`);
    assert.equal(state.body.data.cards[0].visualQc.status, "warning");
    assert.deepEqual(state.body.data.cards[0].visualQc.finalIssues, cableQc.issues);
    assert.equal(state.body.data.cards[0].taskStatus, "failed");
    assert.equal(state.body.data.cards[0].versionId, version.id);
  });
}

test("智能模式分次跳过分组和单个类别，重新规划只允许剩余类别", async t => {
  const inputs: PlanLlmInput[] = [];
  const f = await pipelineFixture({ smartMissing: true, beforePlan: input => inputs.push(input) });
  t.after(() => f.app.dispose());
  const id = f.suite.id;
  await start(f.app, id, "smart-skip", { ...oneCard, mode: "smart" });
  await waitPipeline(f.app, id, ["waiting_human_input"]);
  assert.equal((await resume(f.app, id, "submit_missing_facts", "skip-selling", { counts: { selling_points: 0 } })).status, 202);
  const paused = await waitPipeline(f.app, id, ["waiting_human_input"]);
  assert.deepEqual(paused.config.excludedCategories, ["feature_benefit", "material_detail"]);
  assert.equal((await resume(f.app, id, "submit_missing_facts", "skip-scene", { removedCategories: ["lifestyle_use", "comparison"] })).status, 202);
  const done = await waitPipeline(f.app, id, ["completed"]);
  assert.equal(done.taskIds.length, 1);
  assert.deepEqual(done.config.excludedCategories, ["lifestyle_use", "feature_benefit", "material_detail", "comparison"]);
  assert.equal(inputs.length, 3);
  for (const [index, { dynamicInput }] of inputs.entries()) {
    const categories = JSON.parse(String(dynamicInput.selected_detail_categories));
    assert.deepEqual(Object.keys(JSON.parse(String(dynamicInput.category_requirements))), categories);
    assert.equal(categories.includes("feature_benefit"), index === 0);
    assert.equal(categories.includes("material_detail"), index === 0);
    assert.equal(categories.includes("lifestyle_use"), index < 2);
    assert.equal(categories.includes("comparison"), index < 2);
    assert.ok(categories.includes("size_scale"));
  }
});

test("普通套图按镜头选图并冻结实际质量、类别模板及请求来源", async t => {
  const f = await pipelineFixture({ imageCount: 4, multiReference: true, materialCount: 1 });
  t.after(() => f.app.dispose());
  await start(f.app, f.suite.id, "shots", { ...oneCard, counts: { ...oneCard.counts, selling_points: 2 } });
  const run = await waitPipeline(f.app, f.suite.id, ["completed"]);
  const plan = (await f.planRepository.getLatestSnapshot(f.suite.id))!;
  const requests = await f.categoryPromptRepository.listRequests(run.structureSnapshotId);
  assert.equal(plan.items.length, 3);
  for (const task of await f.taskRepository.listTasks(f.suite.id)) {
    const { attempts: [attempt], versions: [version] } = await f.taskRepository.listTaskVersions(task.id);
    const sent = f.imageRequests.find(image => image.requestId === attempt.id)!;
    const ids = task.categoryCode === "main" ? f.imageIds.slice(0, 1) :
      task.categoryCode === "material_detail" ? [...f.imageIds].reverse().slice(0, 2) : f.imageIds.slice(0, 2);
    assert.equal(attempt.sourceInputImageId, ids[0]);
    assert.equal(sent.images?.length, ids.length);
    assert.deepEqual((attempt.contextSnapshot.inputImages as { objectKey: string }[]).map(image => image.objectKey),
      ids.map(id => `suites/${f.suite.id}/inputs/${id}/original`));
    if (task.categoryCode === "main") assert.doesNotMatch(sent.prompt, /参考图角色说明/);
    if (task.categoryCode === "material_detail") assert.match(sent.prompt, /目标细节/);
    assert.equal(attempt.requestSummary.quality, "high");
    assert.equal(sent.quality, attempt.requestSummary.quality);
    const source = requests.find(row => row.categoryCode === task.categoryCode)!;
    assert.notEqual(source.templateVersionId, plan.templateVersionId);
    assert.equal(plan.categoryOutputs?.[source.categoryCode].categoryTemplateVersionId, source.templateVersionId);
    assert.equal(plan.categoryOutputs?.[source.categoryCode].categoryRequestId, source.id);
    const item = plan.items.find(item => item.id === task.planItemId)!;
    for (const record of [item, item.suggestedParams!, task.generationParams, attempt.contextSnapshot, attempt.promptSnapshot, version.promptSnapshot]) {
      assert.equal(record.categoryTemplateVersionId, source.templateVersionId);
      assert.equal(record.categoryRequestId, source.id);
    }
    assert.equal(version.promptSnapshot.templateVersionId, source.templateVersionId);
    assert.equal(attempt.contextSnapshot.templateVersionId, source.templateVersionId);
  }
});

test("显式任务质量优先，其次采用渠道质量，尝试快照与实际请求一致", async t => {
  const settings: ModelSettingsState = {
    channels: [{ id: "demo", name: "demo", protocol: "openai-compatible", apiKey: "test", baseUrl: "https://offline.invalid",
      models: [{ id: "image", capabilities: ["image"], imageOptions: { sizes: ["1K"], aspectRatios: ["1:1"], sizeMode: "tier", quality: "low" } }] }],
    preferences: { vision: null, video: null, image: { channelId: "demo", modelId: "image" } },
  };
  const requests: ImageEditRequest[] = [];
  const bytes = await sharp({ create: { width: 16, height: 16, channels: 3, background: "white" } }).png().toBuffer();
  t.mock.method(GptImageProvider.prototype, "edit", async (request: ImageEditRequest) => {
    requests.push(request);
    return { bytes, mimeType: "image/png" };
  });
  for (const quality of [undefined, "medium"] as const) {
    const f = await pipelineFixture({ quality, modelSettings: new ModelSettings({ async read() { return settings; }, async update() { throw Error(); } }) });
    t.after(() => f.app.dispose());
    await start(f.app, f.suite.id, "quality");
    const run = await waitPipeline(f.app, f.suite.id, ["completed"]);
    const [attempt] = (await f.taskRepository.listTaskVersions(run.taskIds[0])).attempts;
    assert.equal(attempt.requestSummary.quality, quality ?? "low");
    assert.equal(requests.at(-1)?.quality, quality ?? "low");
  }
});

test("严重缺陷没有指令、复检失败或持平时，交付首图并保留真实告警", async t => {
  const redrawn = await sharp({ create: { width: 32, height: 32, channels: 3, background: "red" } }).png().toBuffer();
  for (const scenario of ["no_directive", "recheck_failed", "tie"]) {
    let checks = 0;
    const f = await pipelineFixture({
      async inspectGeneratedImage() {
        checks++;
        if (scenario === "no_directive") return { ...cableQc, repairDirective: "" };
        if (checks === 2 && scenario === "recheck_failed") throw Error("LLM_TIMEOUT");
        return cableQc;
      },
      async providerEdit(call, result) { return call === 1 ? result : { ...result, bytes: redrawn }; },
    });
    t.after(() => f.app.dispose());
    await start(f.app, f.suite.id, scenario, { ...oneCard, visualQc: true });
    const run = await waitPipeline(f.app, f.suite.id, ["completed"]);
    const { versions: [version] } = await f.taskRepository.listTaskVersions(run.taskIds[0]);
    await auditCurrent(f, run.taskIds[0]);
    assert.equal(f.providerCallCount(), 1);
    assert.equal(checks, 1);
    assert.equal(version.width, 16);
    assert.equal(version.promptSnapshot.repairedProviderPrompt, undefined);
    const state = await f.app.request("GET", `/api/suites/${f.suite.id}/studio-state`);
    const qc = state.body.data.cards[0].visualQc;
    assert.equal(qc.status, "warning");
    assert.equal(qc.repaired, false);
    assert.deepEqual(qc.finalIssues, cableQc.issues);
    if (scenario === "no_directive") assert.equal(qc.repairDirective, undefined);
    else {
      assert.equal(qc.repairDirective, cableQc.repairDirective);
      await auditCurrent(f, run.taskIds[0]);
      const next = (await f.app.request("GET", `/api/suites/${f.suite.id}/studio-state`)).body.data.cards[0];
      assert.equal(next.versionId, version.id);
      assert.equal(next.visualQc.status, "warning");
      assert.deepEqual(next.visualQc.finalIssues, cableQc.issues);
      if (scenario === "recheck_failed") assert.equal(next.visualQc.skippedReason, "inspection_failed");
      assert.equal(f.providerCallCount(), 1);
    }
  }
});

test("四类提示词最多并行两类，进度排除排队项，重试只补失败类", async t => {
  const gates = Array.from({ length: 4 }, () => Promise.withResolvers<void>());
  let active = 0, peak = 0;
  const seen: string[] = [];
  const f = await pipelineFixture({
    materialCount: 1,
    async beforeCategory(call, input) {
      seen.push(input.categoryCode);
      peak = Math.max(++active, peak);
      await gates[call - 1]?.promise;
      active--;
      if (call === 3) throw Error("BAD_RESPONSE");
    },
  });
  t.after(() => { for (const gate of gates) gate.resolve(); return f.app.dispose(); });
  const state = async () => (await f.app.request("GET", `/api/suites/${f.suite.id}/studio-state`)).body.data;
  await start(f.app, f.suite.id, "concurrent", { ...sceneCards, counts: { ...sceneCards.counts, selling_points: 2 } });
  await eventually(async () => seen.length >= 2);
  assert.deepEqual((await state()).planning.categoryProgress, {
    total: 4, completed: 0, failed: 0, activeCategories: seen.slice(0, 2),
  });
  gates[0].resolve();
  await eventually(async () => seen.length >= 3);
  assert.deepEqual((await state()).planning.categoryProgress, {
    total: 4, completed: 1, failed: 0, activeCategories: seen.slice(1, 3),
  });
  gates[1].resolve();
  await eventually(async () => seen.length >= 4);
  assert.equal((await state()).planning.categoryProgress.completed, 2);
  gates[2].resolve();
  gates[3].resolve();
  await waitPipeline(f.app, f.suite.id, ["failed"]);
  assert.deepEqual((await state()).planning.categoryProgress, { total: 4, completed: 3, failed: 1, activeCategories: [] });
  assert.equal((await resume(f.app, f.suite.id, "retry_failed", "retry-category")).status, 202);
  const run = await waitPipeline(f.app, f.suite.id, ["completed"]);
  assert.deepEqual((await state()).planning.categoryProgress, { total: 4, completed: 4, failed: 0, activeCategories: [] });
  assert.equal(peak, 2);
  assert.equal(seen.length, 5);
  assert.equal(seen[4], seen[2]);
  const requests = await f.categoryPromptRepository.listRequests(run.structureSnapshotId);
  assert.equal(new Set(requests.map(row => row.idempotencyKey)).size, 5);
});

test("高风险预算按批次限制，核对未返回时可交付、人工重绘，迟到结果不能写入任一版本", async t => {
  const gate = Promise.withResolvers<void>();
  let checks = 0;
  const f = await pipelineFixture({
    multiReference: true, imageCount: 2, cable: true,
    async inspectGeneratedImage() { checks++; await gate.promise; return cableQc; },
  });
  t.after(() => { gate.resolve(); return f.app.dispose(); });
  await start(f.app, f.suite.id, "risk", {
    ...sceneCards, counts: { ...sceneCards.counts, lifestyle: 3 }, visualAuditMode: "high_risk", maxAuditCount: 1,
  });
  await waitPipeline(f.app, f.suite.id, ["completed"]);
  await eventually(async () => checks > 0);
  const { cards } = (await f.app.request("GET", `/api/suites/${f.suite.id}/studio-state`)).body.data;
  assert.equal(cards.filter(card => card.visualAuditPending).length, 1);
  const target = cards.find(card => card.visualAuditPending);
  assert.ok(target.previewUrl);
  assert.equal(target.categoryCode, "lifestyle_use");
  const id = target.parentTaskId;
  const result = await f.app.request("POST", `/api/tasks/${id}/generate`, {
    headers: { "idempotency-key": "override" }, body: { redrawMode: "from_original" },
  });
  await eventually(async () => (await f.taskRepository.getBatch(result.body.data.batchId))?.status === "completed");
  gate.resolve();
  await f.app.dispose();
  const { versions } = await f.taskRepository.listTaskVersions(id);
  assert.equal(versions.length, 2);
  assert.equal(versions[0].isCurrent, true);
  assert.ok(versions.every(v => !v.contextSnapshot.visualQc && !v.contextSnapshot.visualAuditPending));
  assert.equal(checks, 1);
  assert.equal(f.providerCallCount(), 5);
});
