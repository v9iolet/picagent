import assert from "node:assert/strict";
import test from "node:test";
import { createSuiteStudioApp } from "@picagent/api/app";
import { MemoryPlanRepository } from "@picagent/core/repositories/memory-plan-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { structurePlanDynamicInput } from "@picagent/web/features/plan/plan-input.ts";
import { enforceHeroFirstAllocations, prioritizeHeroFirstReferenceIds, normalizeStructureOutput, sanitizeProductTopology, validateStructureOutput } from "@picagent/core/services/structure-plan";
import type { PlanSnapshot } from "@picagent/core/types";
import { DEFAULT_SUITE_CATEGORY_GROUPS, SMART_SUITE_STRUCTURE_PRESET } from "@picagent/shared/suite-categories";

const image = Buffer.from("image");
const dynamicInput = {
  platform: "Amazon",
  output_language: "中文",
  product_name: "结构计划商品",
  human_supplement: "人工确认：包装内含一条充电线。",
  emphasis_requirements: "突出便携",
  design_constraints: "现代简洁，不添加未经确认的文字",
  main_image_count: 1,
  detail_image_count_min: 2,
  detail_image_count_max: 3,
  selected_detail_categories: ["lifestyle_use", "material_detail"],
  category_requirements: { lifestyle_use: "required", material_detail: "optional" },
};
const output = {
  schemaVersion: "suite-structure-plan-v2",
  status: "READY_FOR_REVIEW",
  mainAllocation: { category: "main", count: 1, reason: "主图组", sourceImageIds: ["img-1"], factRefs: ["human_supplement"], missingFacts: [] },
  detailImageCount: 2,
  categoryAllocations: [
    { category: "lifestyle_use", requirement: "required", count: 1, reason: "展示使用场景", sourceImageIds: ["img-1"], factRefs: [], missingFacts: [] },
    { category: "material_detail", requirement: "optional", count: 1, reason: "展示材质", sourceImageIds: ["img-1"], factRefs: [], missingFacts: [] },
  ],
  globalStyleCard: { promptPrefix: "干净、克制、统一的中性背景与自然光" },
};

class ConflictingConfirmationRepository extends MemoryPlanRepository {
  private injected = false;

  override async appendRevision(snapshot: PlanSnapshot) {
    if (!this.injected && snapshot.confirmationStatus === "confirmed") {
      this.injected = true;
      await super.appendRevision(snapshot);
      throw Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505", constraint: "plan_snapshots_suite_id_revision_number_key" });
    }
    return super.appendRevision(snapshot);
  }
}

test("structure plan request preserves V1.1 brief fields without legacy aliases", () => {
  const input = structurePlanDynamicInput({
    platform: "Amazon",
    output_language: "中文",
    product_name: "结构计划商品",
    human_supplement: "人工确认：包装内含一条充电线。",
    emphasis_requirements: "突出便携",
    design_constraints: "现代简洁，不添加未经确认的文字",
  }, {
    main_image_count: 1,
    detail_image_count_min: 2,
    detail_image_count_max: 3,
    selected_detail_categories: ["lifestyle_use"],
    category_requirements: { lifestyle_use: "required" },
  });

  assert.deepEqual(input, {
    platform: "Amazon",
    output_language: "中文",
    product_name: "结构计划商品",
    human_supplement: "人工确认：包装内含一条充电线。",
    emphasis_requirements: "突出便携",
    design_constraints: "现代简洁，不添加未经确认的文字",
    main_image_count: 1,
    detail_image_count_min: 2,
    detail_image_count_max: 3,
    selected_detail_categories: ["lifestyle_use"],
    category_requirements: { lifestyle_use: "required" },
  });
  assert.equal("product_facts" in input, false);
  assert.equal("design_style" in input, false);
  assert.equal("forbidden_content" in input, false);
});

async function setup(llmOutput: unknown = output, plans = new MemoryPlanRepository(), templatePath = "prompt/normalized/general-structure-plan.md") {
  const repository = new MemorySuiteRepository();
  const storage = new MemoryStorage();
  const prompts = new MemoryPromptRepository();
  const template = parseNormalizedPromptMarkdown(await (await import("node:fs/promises")).readFile(templatePath, "utf8"), templatePath);
  const [published] = await prompts.importRecords([template]);
  await prompts.publishVersion(published.templateVersionId);
  const suite = await repository.createSuite("结构计划");
  await repository.createInputImage({ id: "img-1", suiteId: suite.id, ordinal: 1, originalObjectKey: `suites/${suite.id}/img-1`, thumbnailObjectKey: `suites/${suite.id}/img-1-thumb`, sha256: "a".repeat(64), width: 1, height: 1, mimeType: "image/png", originalFilename: "product.png", currentBaseVersionId: null, createdAt: new Date().toISOString() });
  await storage.put({ key: `suites/${suite.id}/img-1`, bytes: image, contentType: "image/png" });
  const inputs: Record<string, unknown>[] = [];
  const app = createSuiteStudioApp({ repository, storage, promptRepository: prompts, planRepository: plans, llmClient: { provider: "fake", model: "structure", isFake: true, async generatePlan(input) { inputs.push(input.dynamicInput); return llmOutput; } } });
  return { app, suite, template, plans, inputs, repository, storage };
}

async function wait(app: Awaited<ReturnType<typeof setup>>["app"], id: string) {
  for (let i = 0; i < 50; i += 1) { const response = await app.request("GET", `/api/plan-attempts/${id}`); const data = (response.body as any).data; if (data.status !== "running") return data; await new Promise((resolve) => setTimeout(resolve, 2)); }
  throw new Error("timeout");
}

test("structure plan can generate and confirm a draft without RAG", async () => {
  const { app, suite, template } = await setup();
  const started = await app.request("POST", `/api/suites/${suite.id}/structure-plan`, { headers: { "idempotency-key": "structure-1" }, body: { templateVersionId: template.templateVersionId, dynamicInput } });
  assert.equal(started.status, 202);
  const terminal = await wait(app, (started.body as any).data.attemptId);
  assert.equal(terminal.status, "succeeded");
  assert.equal(terminal.snapshot.phase, "structure_plan");
  assert.equal(terminal.snapshot.confirmationStatus, "draft");
  assert.equal(terminal.snapshot.schemaVersion, "suite-structure-plan-v2");
  assert.deepEqual(terminal.snapshot.chunks, []);
  assert.equal(terminal.snapshot.dynamicInput.human_supplement, dynamicInput.human_supplement);
  assert.equal(terminal.snapshot.structure.mainAllocation.count, 1);
  assert.equal(terminal.snapshot.structure.mainImageCount, undefined);
  assert.equal("productTopology" in terminal.snapshot.structure, false);
  assert.equal(terminal.snapshot.structure.canProceed, undefined);
  assert.equal(terminal.snapshot.structure.detailImageCount, 2);
  const confirmed = await app.request("POST", `/api/suites/${suite.id}/structure-plan/confirm`, { body: { structure: terminal.snapshot.structure } });
  assert.equal(confirmed.status, 200);
  assert.equal((confirmed.body as any).data.confirmationStatus, "confirmed");
});

test("structure plan rejects an unknown category deterministically", async () => {
  const bad = { ...output, categoryAllocations: [...output.categoryAllocations, { category: "unknown_category", requirement: "optional", count: 0, reason: "", sourceImageIds: ["img-1"], factRefs: [], missingFacts: [] }] };
  const { app, suite, template } = await setup(bad);
  const started = await app.request("POST", `/api/suites/${suite.id}/structure-plan`, { headers: { "idempotency-key": "structure-bad" }, body: { templateVersionId: template.templateVersionId, dynamicInput } });
  const terminal = await wait(app, (started.body as any).data.attemptId);
  assert.equal(terminal.status, "failed");
  assert.equal(terminal.errorCode, "STRUCTURE_PLAN_INVALID");
});

test("structure plan confirmation revalidates human edits deterministically", async () => {
  const cases = [
    { name: "unknown category", mutate: (structure: any) => ({ ...structure, categoryAllocations: [...structure.categoryAllocations, { category: "unknown_category", requirement: "optional", count: 0, reason: "", sourceImageIds: ["img-1"], factRefs: [], missingFacts: [] }] }) },
    { name: "detail count outside range", mutate: (structure: any) => ({ ...structure, detailImageCount: 99 }) },
    { name: "detail allocation sum mismatch", mutate: (structure: any) => ({ ...structure, detailImageCount: 3 }) },
    { name: "required category set to zero", mutate: (structure: any) => ({ ...structure, categoryAllocations: structure.categoryAllocations.map((row: any) => row.category === "lifestyle_use" ? { ...row, count: 0 } : row), detailImageCount: 1 }) },
    { name: "unknown source image", mutate: (structure: any) => ({ ...structure, categoryAllocations: structure.categoryAllocations.map((row: any) => row.category === "lifestyle_use" ? { ...row, sourceImageIds: ["not-an-input"] } : row) }) },
  ];
  for (const item of cases) {
    const { app, suite, template } = await setup();
    const started = await app.request("POST", `/api/suites/${suite.id}/structure-plan`, { headers: { "idempotency-key": `confirm-${item.name}` }, body: { templateVersionId: template.templateVersionId, dynamicInput } });
    const terminal = await wait(app, (started.body as any).data.attemptId);
    const response = await app.request("POST", `/api/suites/${suite.id}/structure-plan/confirm`, { body: { structure: item.mutate(terminal.snapshot.structure) } });
    assert.equal(response.status, 409, item.name);
    assert.equal((response.body as any).error.code, "STRUCTURE_PLAN_INVALID", item.name);
  }
});

test("reconfirming an already-confirmed structure reuses the immutable snapshot", async () => {
  const { app, suite, template } = await setup();
  const started = await app.request("POST", `/api/suites/${suite.id}/structure-plan`, { headers: { "idempotency-key": "confirm-idempotent-plan" }, body: { templateVersionId: template.templateVersionId, dynamicInput } });
  const terminal = await wait(app, (started.body as any).data.attemptId);
  const first = await app.request("POST", `/api/suites/${suite.id}/structure-plan/confirm`, { body: { structure: terminal.snapshot.structure } });
  assert.equal(first.status, 200);
  const firstSnapshot = (first.body as any).data;
  const second = await app.request("POST", `/api/suites/${suite.id}/structure-plan/confirm`, { body: { structure: firstSnapshot.structure } });
  assert.equal(second.status, 200);
  assert.equal((second.body as any).data.id, firstSnapshot.id);
  assert.equal((second.body as any).data.revisionNumber, firstSnapshot.revisionNumber);
});

test("confirmation revision conflict reuses the concurrently written snapshot", async () => {
  const plans = new ConflictingConfirmationRepository();
  const { app, suite, template } = await setup(output, plans);
  const started = await app.request("POST", `/api/suites/${suite.id}/structure-plan`, { headers: { "idempotency-key": "confirm-conflict-plan" }, body: { templateVersionId: template.templateVersionId, dynamicInput } });
  const terminal = await wait(app, (started.body as any).data.attemptId);
  const response = await app.request("POST", `/api/suites/${suite.id}/structure-plan/confirm`, { body: { structure: terminal.snapshot.structure } });
  assert.equal(response.status, 200);
  assert.equal((response.body as any).data.confirmationStatus, "confirmed");
});

test("confirmed review may add a zero-count optional category without changing the plan total", async () => {
  const { app, suite, template } = await setup();
  const started = await app.request("POST", `/api/suites/${suite.id}/structure-plan`, { headers: { "idempotency-key": "confirm-add-category" }, body: { templateVersionId: template.templateVersionId, dynamicInput } });
  const terminal = await wait(app, (started.body as any).data.attemptId);
  const structure = { ...terminal.snapshot.structure, categoryAllocations: [...terminal.snapshot.structure.categoryAllocations, { category: "feature_benefit", requirement: "optional", count: 0, reason: "设计师新增类别，待确认", sourceImageIds: ["img-1"], factRefs: [], missingFacts: [] }] };
  const response = await app.request("POST", `/api/suites/${suite.id}/structure-plan/confirm`, { body: { structure } });
  assert.equal(response.status, 200);
  assert.equal((response.body as any).data.structure.categoryAllocations.at(-1).category, "feature_benefit");
});

test("structure plan rejects main allocation count drift and unknown fact references", async () => {
  for (const [name, bad] of [
    ["main count", { ...output, mainAllocation: { ...output.mainAllocation, count: 2 } }],
    ["fact reference", { ...output, mainAllocation: { ...output.mainAllocation, factRefs: ["invented_fact"] } }],
  ] as const) {
    const { app, suite, template } = await setup(bad);
    const started = await app.request("POST", `/api/suites/${suite.id}/structure-plan`, { headers: { "idempotency-key": `invalid-${name}` }, body: { templateVersionId: template.templateVersionId, dynamicInput } });
    const terminal = await wait(app, (started.body as any).data.attemptId);
    assert.equal(terminal.status, "failed", name);
    assert.equal(terminal.errorCode, "STRUCTURE_PLAN_INVALID", name);
  }
});

test("structure plan accepts designer-entered product facts from emphasis requirements", async () => {
  const input = { ...dynamicInput, human_supplement: "", emphasis_requirements: "容量 10000mAh；尺寸 50*40*15mm；材质 PC+ABS。" };
  const modelOutput = { ...output, mainAllocation: { ...output.mainAllocation, factRefs: ["human_supplement"] }, categoryAllocations: output.categoryAllocations.map((row) => ({ ...row, factRefs: ["human_supplement"] })) };
  const { app, suite, template } = await setup(modelOutput);
  const started = await app.request("POST", `/api/suites/${suite.id}/structure-plan`, { headers: { "idempotency-key": "emphasis-facts" }, body: { templateVersionId: template.templateVersionId, dynamicInput: input } });
  const terminal = await wait(app, (started.body as any).data.attemptId);
  assert.equal(terminal.status, "succeeded");
  assert.equal(terminal.snapshot.dynamicInput.human_supplement, "");
  assert.equal(terminal.snapshot.dynamicInput.emphasis_requirements, input.emphasis_requirements);
  assert.deepEqual(terminal.snapshot.structure.mainAllocation.factRefs, ["human_supplement"]);
});

const groupedCategories = ["feature_benefit", "material_detail", "lifestyle_use", "comparison", "size_scale", "appearance_angles", "included_items", "compatibility_application", "variant_bundle", "packaging_unboxing", "care_instruction"];
const categoryGroups = {
  main: { categories: ["main"], mode: "exact", count: 1 },
  selling_points: { categories: ["feature_benefit", "material_detail"], mode: "exact", count: 3 },
  lifestyle: { categories: ["lifestyle_use"], mode: "exact", count: 2 },
  other: { categories: groupedCategories.slice(3), mode: "max", count: 1 },
};
const groupedInput = {
  ...dynamicInput,
  detail_image_count_min: 5,
  detail_image_count_max: 6,
  selected_detail_categories: groupedCategories,
  category_requirements: Object.fromEntries(groupedCategories.map((category) => [category, "required"])),
  category_groups: JSON.stringify(categoryGroups),
};
function groupedOutput() {
  return {
    ...structuredClone(output),
    detailImageCount: 5,
    categoryAllocations: groupedCategories.map((category) => ({
      category, requirement: "optional", count: category === "feature_benefit" ? 3 : category === "lifestyle_use" ? 2 : 0,
      reason: "按商品事实分配", sourceImageIds: ["img-1"], factRefs: ["human_supplement"], missingFacts: category === "size_scale" ? ["未提供尺寸参数，未生成尺寸图"] : [],
    })),
  };
}
async function generateGrouped(modelOutput = groupedOutput(), input = groupedInput) {
  const fixture = await setup(modelOutput, new MemoryPlanRepository(), "prompt/normalized/general-structure-plan-groups.md");
  const started = await fixture.app.request("POST", `/api/suites/${fixture.suite.id}/structure-plan`, { headers: { "idempotency-key": "grouped" }, body: { templateVersionId: fixture.template.templateVersionId, dynamicInput: input } });
  assert.equal(started.status, 202, JSON.stringify(started.body));
  return { ...fixture, terminal: await wait(fixture.app, (started.body as any).data.attemptId) };
}

test("group exact allocation accepts 3+0 selling points and missing optional facts without pausing", async () => {
  const fixture = await generateGrouped();
  assert.equal(fixture.terminal.status, "succeeded");
  assert.equal(fixture.terminal.snapshot.structure.status, "READY_FOR_REVIEW");
  assert.deepEqual(JSON.parse(String(fixture.inputs[0].category_requirements)), Object.fromEntries(groupedCategories.map((category) => [category, "optional"])));
  const confirmed = await fixture.app.request("POST", `/api/suites/${fixture.suite.id}/structure-plan/confirm`, { body: { structure: fixture.terminal.snapshot.structure } });
  assert.equal(confirmed.status, 200);
});

test("group planning rejects exact underallocation, overallocation, max overflow and duplicate auxiliary images", async () => {
  for (const [name, counts] of [
    ["exact underallocation", { feature_benefit: 2 }],
    ["exact overallocation", { feature_benefit: 4 }],
    ["max group overflow", { comparison: 1, included_items: 1 }],
    ["same max category twice", { comparison: 2 }],
  ] as const) {
    const candidate = groupedOutput();
    for (const row of candidate.categoryAllocations) row.count = counts[row.category as keyof typeof counts] ?? row.count;
    candidate.detailImageCount = candidate.categoryAllocations.reduce((sum, row) => sum + row.count, 0);
    const fixture = await generateGrouped(candidate, { ...groupedInput, detail_image_count_min: 0, detail_image_count_max: 10 });
    assert.equal(fixture.terminal.status, "failed", name);
    assert.equal(fixture.terminal.errorCode, "STRUCTURE_PLAN_INVALID", name);
  }
});

test("NEEDS_HUMAN_INPUT permits exact shortages only with missing facts and skips minimum and total equality", async () => {
  for (const mainMissing of [false, true]) {
    const candidate = groupedOutput();
    candidate.status = "NEEDS_HUMAN_INPUT";
    if (mainMissing) {
      candidate.mainAllocation.count = 0;
      candidate.mainAllocation.missingFacts = ["缺少商品正面参考"];
    } else {
      const row = candidate.categoryAllocations.find((row) => row.category === "feature_benefit")!;
      row.count = 1;
      row.missingFacts = ["缺少核心卖点事实"];
      candidate.detailImageCount = 4; // 已分配 3 张，等待补录后再完成规划。
    }
    const fixture = await generateGrouped(candidate);
    assert.equal(fixture.terminal.status, "succeeded", mainMissing ? "main group" : "selling points");
    const confirmed = await fixture.app.request("POST", `/api/suites/${fixture.suite.id}/structure-plan/confirm`, { body: { structure: fixture.terminal.snapshot.structure } });
    assert.equal(confirmed.status, 409);
    assert.equal((confirmed.body as any).error.code, "STRUCTURE_PLAN_NEEDS_INPUT");
  }
});

test("group confirmation preserves the optional category contract and revalidates locked counts", async () => {
  for (const mutate of [
    (structure: any) => { structure.categoryAllocations[0].requirement = "required"; },
    (structure: any) => { structure.categoryAllocations.pop(); },
    (structure: any) => { structure.categoryAllocations[0].count = 2; structure.detailImageCount = 4; },
  ]) {
    const fixture = await generateGrouped();
    const structure = structuredClone(fixture.terminal.snapshot.structure);
    mutate(structure);
    const response = await fixture.app.request("POST", `/api/suites/${fixture.suite.id}/structure-plan/confirm`, { body: { structure } });
    assert.equal(response.status, 409);
    assert.equal((response.body as any).error.code, "STRUCTURE_PLAN_INVALID");
  }
});

test("waiting grouped plans reject unexplained shortages, overflow and upper-bound violations", async () => {
  for (const [name, mutate, max] of [
    ["missing facts absent", (candidate: any) => { candidate.categoryAllocations[0].count = 1; }, 6],
    ["missing facts blank", (candidate: any) => { candidate.categoryAllocations[0].count = 1; candidate.categoryAllocations[0].missingFacts = ["  "]; }, 6],
    ["facts belong to another group", (candidate: any) => { candidate.categoryAllocations[0].count = 1; candidate.categoryAllocations[2].missingFacts = ["缺少场景事实"]; }, 6],
    ["exact overflow despite missing facts", (candidate: any) => { candidate.categoryAllocations[0].count = 4; candidate.categoryAllocations[0].missingFacts = ["缺少事实"]; }, 6],
    ["actual count exceeds detail max", (candidate: any) => { candidate.detailImageCount = 2; }, 2],
  ] as const) {
    const candidate = groupedOutput();
    candidate.status = "NEEDS_HUMAN_INPUT";
    mutate(candidate);
    const fixture = await generateGrouped(candidate, { ...groupedInput, detail_image_count_min: 0, detail_image_count_max: max });
    assert.equal(fixture.terminal.status, "failed", name);
    assert.equal(fixture.terminal.errorCode, "STRUCTURE_PLAN_INVALID", name);
  }
});

test("grouped requests enforce shared image limits and reject malformed group definitions before calling the model", async () => {
  const invalidInputs = [
    { category_groups: "{" },
    { category_groups: "[]" },
    { category_groups: JSON.stringify({ ...categoryGroups, main: { ...categoryGroups.main, count: 0 } }) },
    { category_groups: JSON.stringify({ ...categoryGroups, main: { ...categoryGroups.main, count: 6 } }) },
    { category_groups: JSON.stringify({ ...categoryGroups, selling_points: { ...categoryGroups.selling_points, count: 8 } }) },
    { category_groups: JSON.stringify({ ...categoryGroups, main: { ...categoryGroups.main, count: 5 }, selling_points: { ...categoryGroups.selling_points, count: 5 } }) },
    { category_groups: JSON.stringify({ ...categoryGroups, other: { ...categoryGroups.other, mode: "exact" } }) },
    { category_groups: JSON.stringify({ ...categoryGroups, other: { ...categoryGroups.other, categories: ["comparison", "comparison"] } }) },
    { category_groups: JSON.stringify({ ...categoryGroups, other: { ...categoryGroups.other, count: 1.5 } }) },
    { main_image_count: 2 },
    { detail_image_count_min: -1 },
    { detail_image_count_max: 11 },
    { detail_image_count_min: 7, detail_image_count_max: 6 },
  ];
  for (const patch of invalidInputs) {
    const fixture = await setup(groupedOutput(), new MemoryPlanRepository(), "prompt/normalized/general-structure-plan-groups.md");
    const response = await fixture.app.request("POST", `/api/suites/${fixture.suite.id}/structure-plan`, { headers: { "idempotency-key": "bad-group-input" }, body: { templateVersionId: fixture.template.templateVersionId, dynamicInput: { ...groupedInput, ...patch } } });
    assert.equal(response.status, 400, JSON.stringify(patch));
    assert.equal((response.body as any).error.code, "PROMPT_INPUT_INVALID");
    assert.equal(fixture.inputs.length, 0);
  }
});

test("shared custom defaults and smart matching allow factual auxiliary images below the requested upper bound", async () => {
  const candidate = groupedOutput();
  candidate.categoryAllocations[0].count = 1;
  candidate.categoryAllocations[1].count = 2;
  candidate.categoryAllocations.find((row) => row.category === "comparison")!.count = 1;
  candidate.detailImageCount = 6;
  const custom = await generateGrouped(candidate, { ...groupedInput, category_groups: JSON.stringify(DEFAULT_SUITE_CATEGORY_GROUPS) });
  assert.equal(custom.terminal.status, "succeeded");
  const smartInput = { ...dynamicInput, ...SMART_SUITE_STRUCTURE_PRESET, selected_detail_categories: groupedCategories };
  const smart = await setup(groupedOutput(), new MemoryPlanRepository(), "prompt/normalized/general-structure-plan-groups.md");
  const started = await smart.app.request("POST", `/api/suites/${smart.suite.id}/structure-plan`, { headers: { "idempotency-key": "smart" }, body: { templateVersionId: smart.template.templateVersionId, dynamicInput: smartInput } });
  const terminal = await wait(smart.app, (started.body as any).data.attemptId);
  assert.equal(terminal.status, "succeeded");
  assert.equal(terminal.snapshot.structure.detailImageCount, 5);
});

const back = { imageId: "img-1", view: "背面", isHeroCandidate: false };
const front = { imageId: "img-2", view: "正面", isHeroCandidate: true };
const topology = { imageRoles: [back, front], structuralAnchors: ["电源线从机头背面引出"] };

test("可选拓扑容忍畸形字段，清洗视角和锚点并移除无效图片", () => {
  for (const productTopology of [undefined, null, "invalid", [], {}, { imageRoles: [null, {}, { ...back, isHeroCandidate: "no" }], structuralAnchors: [" ", 0] }]) {
    const parsed = normalizeStructureOutput({ ...output, productTopology });
    assert.ok(parsed);
    assert.equal("productTopology" in parsed, false);
  }
  const parsed = normalizeStructureOutput({ ...output, productTopology: {
    imageRoles: [{ ...front, view: " " }, { ...back, imageId: " img-1 ", view: " 背面 " }, { ...back, view: "重复" }, front],
    structuralAnchors: [false, " ", " 一 ", "一", "线".repeat(202), ..."三四五六七八九"],
  } });
  assert.deepEqual(parsed?.productTopology, {
    imageRoles: [back, front], structuralAnchors: ["一", "线".repeat(200), ..."三四五六七八"],
  });
  assert.deepEqual(sanitizeProductTopology(topology, ["img-1"]), { ...topology, imageRoles: [back] });
  assert.equal(sanitizeProductTopology({ ...topology, structuralAnchors: [] }, []), undefined);
});

test("仅调整已标为非主视角的主展示类别，优先已有主图，去重并限制三张", () => {
  const side = { ...front, imageId: "side" };
  const draft = normalizeStructureOutput({ ...output, productTopology: { ...topology, imageRoles: [back, front, side] } })!;
  const heroCategories = ["lifestyle_use", "compatibility_application", "feature_benefit", "size_scale", "variant_bundle"];
  const others = ["packaging_unboxing", "material_detail", "appearance_angles", "included_items", "care_instruction", "comparison"];
  const refs = ["img-1", "unknown-role", "side", "img-2", "img-1"];
  const row = draft.categoryAllocations[0];
  draft.categoryAllocations = [
    ...[...heroCategories, ...others].map(category => ({ ...row, category, sourceImageIds: refs })),
    { ...row, count: 0 }, { ...row, sourceImageIds: ["unknown-role"] }, { ...row, sourceImageIds: ["img-2"] },
  ];
  const result = enforceHeroFirstAllocations(draft, ["img-1", "img-2", "side", "unknown-role"]);
  assert.deepEqual(result.mainAllocation.sourceImageIds, ["img-2", "img-1"]);
  assert.deepEqual(draft.mainAllocation.sourceImageIds, ["img-1"]);
  for (const allocation of result.categoryAllocations.slice(0, heroCategories.length)) {
    assert.deepEqual(allocation.sourceImageIds, ["side", "img-1", "unknown-role"]);
  }
  assert.deepEqual(result.categoryAllocations.slice(heroCategories.length), draft.categoryAllocations.slice(heroCategories.length));
  assert.deepEqual(enforceHeroFirstAllocations(draft, ["img-1"]).mainAllocation, draft.mainAllocation);
});

test("结构规划保存草案时修正纯背面主图，人工确认时保留改选结果和拓扑", async () => {
  const fake = { ...front, imageId: "not-an-input" };
  const { app, suite, template, repository, storage } = await setup({
    ...output, productTopology: { ...topology, imageRoles: [fake, back, front] },
  });
  const [first] = await repository.getInputImages(suite.id);
  const originalObjectKey = `suites/${suite.id}/img-2`;
  await repository.createInputImage({ ...first, ordinal: 2, id: "img-2", sha256: "b".repeat(64), originalObjectKey });
  await storage.put({ key: originalObjectKey, bytes: image, contentType: "image/png" });
  const started = await app.request("POST", `/api/suites/${suite.id}/structure-plan`, {
    headers: { "idempotency-key": "hero-first" }, body: { templateVersionId: template.templateVersionId, dynamicInput },
  });
  const { snapshot } = await wait(app, (started.body as any).data.attemptId);
  assert.deepEqual(snapshot.structure.productTopology, topology);
  assert.deepEqual(snapshot.structure.mainAllocation.sourceImageIds, ["img-2", "img-1"]);
  assert.deepEqual(snapshot.structure.categoryAllocations[0].sourceImageIds, ["img-2", "img-1"]);
  assert.deepEqual(snapshot.structure.categoryAllocations[1].sourceImageIds, ["img-1"]);
  const mainAllocation = { ...snapshot.structure.mainAllocation, sourceImageIds: ["img-1", "img-2"] };
  const confirmed = await app.request("POST", `/api/suites/${suite.id}/structure-plan/confirm`, {
    body: { structure: { ...snapshot.structure, mainAllocation } },
  });
  assert.equal(confirmed.status, 200);
  assert.deepEqual((confirmed.body as any).data.structure.mainAllocation, mainAllocation);
  assert.deepEqual((confirmed.body as any).data.structure.productTopology, topology);
});

test("单卡主图位仅在允许范围内前置，优先卡内主视角且纠序后最多三张", () => {
  const roles = { ...topology, imageRoles: [...topology.imageRoles, { ...front, imageId: "side" }] };
  const allowed = ["img-1", "side", "img-2", "macro"];
  const refs = ["img-1", "img-1", "macro", "img-2", "unknown"];
  assert.deepEqual(prioritizeHeroFirstReferenceIds("main", refs, roles, allowed), ["img-2", "img-1", "macro"]);
  assert.deepEqual(prioritizeHeroFirstReferenceIds("feature_benefit", ["img-1"], roles, allowed), ["side", "img-1"]);
  assert.deepEqual(prioritizeHeroFirstReferenceIds("main", refs, roles, ["img-1"]), ["img-1"]);
  assert.deepEqual(prioritizeHeroFirstReferenceIds("material_detail", refs, roles, allowed), ["img-1", "macro", "img-2"]);
  assert.deepEqual(prioritizeHeroFirstReferenceIds("main", ["macro", "img-2"], roles, allowed), ["macro", "img-2"]);
  assert.deepEqual(prioritizeHeroFirstReferenceIds("main", [], roles, allowed), []);
});

test("结构锚点兼容旧文本，按证据图去重、过滤并保留完整结构快照", () => {
  const draft = normalizeStructureOutput({ ...output, productTopology: {
    imageRoles: [back, front],
    structuralAnchors: [
      "圆柱形", { text: " 背夹 ", imageIds: ["img-1", "img-1", "ghost"] },
      { text: "按钮", imageIds: ["img-1"] }, { text: "按钮", imageIds: ["img-2"] },
      { text: "无效", imageIds: ["ghost"] }, { text: "无证据", imageIds: [false] }, { text: " ", imageIds: ["img-1"] },
    ],
  } })!;
  const structure = enforceHeroFirstAllocations(draft, ["img-1", "img-2"]);
  const subset = sanitizeProductTopology(structure.productTopology, ["img-2"]);
  assert.deepEqual(subset, { imageRoles: [front], structuralAnchors: ["圆柱形", { text: "按钮", imageIds: ["img-2"] }] });
  assert.deepEqual(structure.productTopology?.structuralAnchors, [
    "圆柱形", { text: "背夹", imageIds: ["img-1"] }, { text: "按钮", imageIds: ["img-1", "img-2"] },
  ]);
});

test("智能规划校验不能重新分配已排除的类别", () => {
  const input = { ...dynamicInput, detail_image_count_min: 0, excludedCategories: ["lifestyle_use"] };
  const plan = normalizeStructureOutput(output)!;
  assert.equal(validateStructureOutput(plan, input, ["img-1"], ["human_supplement"]), "lifestyle_use");
  plan.categoryAllocations = plan.categoryAllocations.slice(1);
  plan.detailImageCount = 1;
  assert.equal(validateStructureOutput(plan, input, ["img-1"], ["human_supplement"]), null);
});
