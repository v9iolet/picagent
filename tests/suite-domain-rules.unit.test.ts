import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import sharp from "sharp";
import { createSuiteStudioApp } from "@picagent/api/app";
import { importPromptRecordsWithPolicy, parseNormalizedPromptMarkdown, validatePromptTemplateContract } from "@picagent/core/prompt-library";
import { MemoryCategoryPromptRepository } from "@picagent/core/repositories/memory-category-prompt-repository";
import { MemoryPipelineRepository } from "@picagent/core/repositories/memory-pipeline-repository";
import { MemoryPlanRepository } from "@picagent/core/repositories/memory-plan-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryTaskRepository } from "@picagent/core/repositories/memory-task-repository";
import { normalizeDetectedDomain, normalizeStylePalette, resolveStylePalette, resolveSuiteDomain, resolveSuiteDomainRule } from "@picagent/core/services/suite-domain-rules";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import type { ImageEditRequest, PlanLlmInput, PlanSnapshot } from "@picagent/core/types";
import { SUITE_DOMAINS } from "@picagent/shared/suite-domains";
import { SUITE_REPAIR_PRESETS } from "@picagent/shared/suite-repair-presets";
import { resolveVisualStyle, VISUAL_STYLES } from "@picagent/shared/visual-styles";
import { waitUntil } from "./wait-until.js";

async function load(name: string) {
  const file = `prompt/normalized/${name}.md`;
  return parseNormalizedPromptMarkdown(await readFile(file, "utf8"), file);
}

test("七类视觉规则仅使用对应的已发布版本，退役后不再匹配", async () => {
  const prompts = new MemoryPromptRepository();
  const rules = await Promise.all(SUITE_DOMAINS.map(({ code }) => load("suite-domain-rule-" + code)));
  assert.equal(rules.length, 7);
  await importPromptRecordsWithPolicy(prompts, rules, { publish: true });
  for (const { code } of SUITE_DOMAINS) {
    const rule = await resolveSuiteDomainRule(prompts, code);
    assert.equal(rule?.code, "suite.domain." + code);
    assert.ok(rule);
    assert.deepEqual(rule.usedBy, ["套图·品类视觉规则"]);
    assert.doesNotMatch(rule.body, /待补|角标|1:1|方图/);
    for (const domainCode of ["general", "auto", "unknown", undefined]) {
      assert.throws(() => validatePromptTemplateContract({ ...rule, applicability: { domainCode } }), /domainCode/);
    }
    await prompts.retireVersion(rule.templateVersionId);
    assert.equal(await resolveSuiteDomainRule(prompts, code), null);
  }
  assert.equal(await resolveSuiteDomainRule(prompts, "general"), null);
});

test("AI 帮写允许无商品卡，发布时校验阶段、输入和结构化输出", async () => {
  const writer = await load("suite-ai-write");
  assert.equal(writer.inputSchema.find(field => field.key === "productCardFacts")?.required, false);
  for (const patch of [{ code: "aplus.ai-write" }, { body: "" }, { inputSchema: [] }, { outputSchema: {} }]) {
    assert.throws(() => validatePromptTemplateContract({ ...writer, ...patch }));
  }
  const structure = await load("general-structure-plan-groups");
  const category = await load("general-category-prompt-groups");
  assert.equal(structure.inputSchema.find(field => field.key === "product_domain")?.required, false);
  for (const field of ["stylePalette", "detectedDomain"]) {
    assert.ok(Object.hasOwn(structure.outputSchema.properties as object, field));
    assert.ok(!(structure.outputSchema.required as string[]).includes(field));
  }
  for (const key of ["domain_visual_rules", "style_palette"]) {
    assert.equal(category.inputSchema.find(field => field.key === key)?.required, false);
  }
});

const detected = { code: "household", confidence: 0.7, reason: "可见杯盖与提手" } as const;
const palette = { primary: "#62462A", secondary: "#BA9672", background: "#FFF4EB", accent: "#D35142", typographyTone: "细明体" };

test("自动识别置信度边界为 0.7，手选优先，非法预测回退通用", () => {
  assert.equal(resolveSuiteDomain("auto", detected), "household");
  assert.equal(resolveSuiteDomain("apparel", detected), "apparel");
  assert.equal(resolveSuiteDomain(undefined, { ...detected, confidence: 0.6999 }), "general");
  for (const raw of [null, { code: "unknown" }, { reason: "" }, { confidence: "1" }, { confidence: NaN }, { confidence: 1.1 }]) {
    assert.equal(resolveSuiteDomain("auto", normalizeDetectedDomain(raw && { ...detected, ...raw })), "general");
  }
});

test("七种风格的三色板有效，异常色值回退所选风格，合法色板保留强调色与字体", () => {
  assert.deepEqual(VISUAL_STYLES.map(s => s.id), [
    "auto", "minimal_luxury", "dark_tech", "natural_lifestyle", "vibrant_promo", "warm_wood", "marble_studio",
  ]);
  for (const style of VISUAL_STYLES) {
    assert.equal(style.palette.length, 3);
    for (const color of style.palette) assert.match(color, /^#[0-9A-F]{6}$/);
    assert.ok(style.iconStroke && style.lightingDirection && style.typographyTone && style.summary);
    assert.deepEqual(resolveStylePalette(style, normalizeStylePalette(palette)), palette);
    const fallback = resolveStylePalette(style, normalizeStylePalette({ ...palette, secondary: "red" }));
    assert.deepEqual([fallback.primary, fallback.secondary, fallback.background], style.palette);
    assert.equal(fallback.typographyTone, style.typographyTone);
  }
  assert.equal(resolveVisualStyle("unknown").id, "auto");
});

async function fixture(manual = false) {
  const repository = new MemorySuiteRepository();
  const prompts = new MemoryPromptRepository();
  // A new publication between phases must not change the version the batch consumes.
  const plans = new class extends MemoryPlanRepository {
    override async appendRevision(snapshot: PlanSnapshot) {
      const saved = await super.appendRevision(snapshot);
      if (snapshot.confirmationStatus === "confirmed" && !snapshot.items.length) {
        const rule = records[manual ? 3 : 2];
        const copy = await prompts.copyVersion(rule.templateVersionId);
        assert.ok(copy);
        await prompts.updateDraft(copy.templateVersionId, { body: "新版本仅适用于下一批" });
        await prompts.publishVersion(copy.templateVersionId);
      }
      return saved;
    }
  }();
  const pipeline = new MemoryPipelineRepository();
  const requests = new MemoryCategoryPromptRepository();
  const tasks = new MemoryTaskRepository();
  const storage = new MemoryStorage();
  const suite = await repository.createSuite("视觉规则联调");
  const imageId = randomUUID();
  const originalKey = `suites/${suite.id}/inputs/${imageId}/original`;
  const solid = (background: string) => sharp({ create: { width: 16, height: 16, channels: 3, background } }).png().toBuffer();
  const original = await solid("red");
  const generated = await solid("blue");
  await storage.put({ key: originalKey, contentType: "image/png", bytes: original });
  await repository.createInputImage({
    id: imageId, suiteId: suite.id, ordinal: 1, originalObjectKey: originalKey, thumbnailObjectKey: originalKey,
    sha256: "a".repeat(64), width: 16, height: 16, mimeType: "image/png", originalFilename: "杯子.png",
    currentBaseVersionId: null, createdAt: new Date().toISOString(),
  });
  const records = await Promise.all(["general-structure-plan-groups", "general-category-prompt-groups",
    "suite-domain-rule-household", "suite-domain-rule-food"].map(load));
  await importPromptRecordsWithPolicy(prompts, records, { publish: true });
  const planInputs: PlanLlmInput[] = [];
  const imageCalls: ImageEditRequest[] = [];
  const app = createSuiteStudioApp({
    repository, storage, promptRepository: prompts, planRepository: plans, taskRepository: tasks,
    pipelineRepository: pipeline, categoryPromptRepository: requests,
    provider: { async edit(input) { imageCalls.push(input); return { bytes: generated, mimeType: "image/png" }; } },
    llmClient: {
      provider: "fake", model: "fake", isFake: true,
      async generatePlan(input) {
        planInputs.push(input);
        const allocation = { reason: "可见商品", sourceImageIds: [imageId], factRefs: [], missingFacts: [] };
        return {
          schemaVersion: "suite-structure-plan-v2", status: "READY_FOR_REVIEW", detectedDomain: detected,
          ...(!manual && { stylePalette: palette }),
          mainAllocation: { ...allocation, category: "main", count: 1 },
          detailImageCount: 1, globalStyleCard: { promptPrefix: "温暖日光" },
          categoryAllocations: JSON.parse(String(input.dynamicInput.selected_detail_categories)).map((category: string) => ({
            ...allocation, category, requirement: "optional", count: category === "lifestyle_use" ? 1 : 0,
          })),
        };
      },
      async generateCategoryPrompt({ categoryCode: category }) {
        return { schemaVersion: "suite-category-prompt-v1", category, items: [{
          stableId: category, category, title: "展示", purpose: "展示", referenceImageIds: [imageId], factRefs: [],
          prompt: "实拍杯身", allowsTextOverlay: "no", textContent: [], aspectRatio: "1:1", suggestedParams: {},
        }] };
      },
    },
  });
  const post = (path: string, body: unknown) => app.request("POST", path, { headers: { "idempotency-key": randomUUID() }, body });
  const result = await post("/api/suites/one-click-generate", { suiteId: suite.id, config: {
    platform: "淘宝", productDomain: manual ? "food" : "auto", visualStyle: "warm_wood",
    counts: { main: 1, selling_points: 0, lifestyle: 1, other: 0 },
  } });
  assert.equal(result.status, 202);
  const run = await waitUntil(() => pipeline.getLatestRun(suite.id), value => !!value && value.status !== "running", 5000);
  assert.equal(run?.status, "completed", run?.errorMessage ?? undefined);
  assert.ok(run?.structureSnapshotId);
  const rule = records[manual ? 3 : 2];
  assert.equal((await prompts.getVersion(rule.templateVersionId))?.status, "retired");
  return { app, suite, run, requests, tasks, planInputs, imageCalls, post, original, originalKey, rule };
}

for (const manual of [false, true]) {
  test(manual ? "手选品类覆盖模型，整套沿用所选风格色板" : "自动命中品类，结构、类别和单卡冻结相同的版本与模型色板", async () => {
    const f = await fixture(manual);
    const code = manual ? "food" : "household";
    const expected = manual ? resolveStylePalette(resolveVisualStyle("warm_wood")) : palette;
    assert.equal(f.planInputs[0].dynamicInput.product_domain, manual ? code : "auto");
    const response = await f.app.request("GET", `/api/suites/${f.suite.id}/studio-state`);
    const { structure } = (response.body as any).data.planning.snapshot;
    assert.deepEqual(structure.detectedDomain, detected);
    function check(fields: Record<string, unknown>) {
      assert.equal(fields.domainCode, code);
      assert.equal(fields.domainRuleVersionId, f.rule.templateVersionId);
      assert.deepEqual(fields.stylePalette, expected);
    }
    check(structure);
    const categories = await f.requests.listRequests(f.run.structureSnapshotId!);
    assert.equal(categories.length, 2);
    for (const request of categories) {
      check(request.requestSummary);
      assert.equal(request.dynamicInput.domain_visual_rules, f.rule.body);
      assert.deepEqual(JSON.parse(String(request.dynamicInput.style_palette)), expected);
    }
    for (const task of await f.tasks.listTasks(f.suite.id)) {
      check(task.generationParams);
      const [version] = (await f.tasks.listTaskVersions(task.id)).versions;
      check(version.promptSnapshot);
      assert.ok(String(version.promptSnapshot.providerPrompt).includes(expected.primary));
    }
  });
}

test("四种返修预设仅影响当次，沿当前图微调与强制从原图重绘使用不同输入", async () => {
  const f = await fixture();
  const [task] = await f.tasks.listTasks(f.suite.id);
  const path = `/api/tasks/${task.id}/generate`;
  for (const invalid of [{ repairPreset: "other" }, { redrawMode: "other" }]) {
    assert.equal((await f.post(path, invalid)).status, 400);
  }
  assert.equal(f.imageCalls.length, 2);
  assert.deepEqual(SUITE_REPAIR_PRESETS.map(p => p.id), ["product_drift", "text", "factuality", "design"]);
  for (const preset of SUITE_REPAIR_PRESETS) {
    const [current] = (await f.tasks.listTaskVersions(task.id)).versions;
    const redrawMode = preset.id === "text" ? "from_current" : "from_original";
    const result = await f.post(redrawMode === "from_current" ? `/api/suite-tasks/${task.id}/generation` : path, {
      redrawMode, repairPreset: preset.id, additionalPrompt: "保留杯柄", editSourceVersionId: current.id,
    });
    assert.equal(result.status, 202, JSON.stringify(result.body));
    const history = await waitUntil(() => f.tasks.listTaskVersions(task.id), h => h.versions[0].id !== current.id, 5000);
    const attempt = history.attempts.at(-1)!;
    const image = f.imageCalls.at(-1)!;
    assert.equal(attempt.sourceObjectKey, redrawMode === "from_current" ? current.objectKey : f.originalKey);
    assert.equal(image.image.equals(f.original), redrawMode === "from_original");
    assert.equal(image.images?.length, 1);
    assert.ok(image.prompt.includes("实拍杯身") && image.prompt.includes(preset.promptDirective) && image.prompt.includes("保留杯柄"));
    assert.equal(attempt.promptSnapshot.repairPreset, preset.id);
    assert.equal(attempt.contextSnapshot.redrawMode, redrawMode);
    assert.equal((await f.tasks.getTask(task.id))?.promptDraft, task.promptDraft);
  }
});
