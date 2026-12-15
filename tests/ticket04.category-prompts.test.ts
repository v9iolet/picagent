import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { createSuiteStudioApp } from "@picagent/api/app";
import { MemoryCategoryPromptRepository } from "@picagent/core/repositories/memory-category-prompt-repository";
import { MemoryPlanRepository } from "@picagent/core/repositories/memory-plan-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import type { PlanSnapshot, ProductTopology } from "@picagent/core/types";

const image = Buffer.from("fake-image");

async function fixture(outputFor: (category: string, count: number) => unknown, options: { topology?: ProductTopology; confirmed?: boolean; emphasisRequirements?: string; comparison?: boolean; dynamicInput?: Record<string, unknown>; templatePath?: string } = {}) {
  const repository = new MemorySuiteRepository();
  const storage = new MemoryStorage();
  const prompts = new MemoryPromptRepository();
  const templatePath = options.templatePath ?? "prompt/normalized/general-category-prompt.md";
  const markdown = await (await import("node:fs/promises")).readFile(templatePath, "utf8");
  const template = parseNormalizedPromptMarkdown(markdown, templatePath);
  const [published] = await prompts.importRecords([template]);
  await prompts.publishVersion(published.templateVersionId);
  const suite = await repository.createSuite("类别提示词");
  await repository.createInputImage({ id: "img-1", suiteId: suite.id, ordinal: 1, originalObjectKey: `input/${suite.id}/img-1`, thumbnailObjectKey: `input/${suite.id}/img-1-thumb`, sha256: "a".repeat(64), width: 1, height: 1, mimeType: "image/png", originalFilename: "product.png", currentBaseVersionId: null, createdAt: new Date().toISOString() });
  await storage.put({ key: `input/${suite.id}/img-1`, bytes: image, contentType: "image/png" });
  const plans = new MemoryPlanRepository();
  const snapshot: PlanSnapshot = {
    id: randomUUID(), suiteId: suite.id, revisionNumber: 1, revisionKind: "human", parentSnapshotId: null,
    templateVersionId: published.templateVersionId, dynamicInput: { platform: "Amazon", output_language: "中文", human_supplement: "人工确认：包装内含一条充电线。", ...(options.emphasisRequirements ? { emphasis_requirements: options.emphasisRequirements } : {}) }, humanInput: {}, chunks: [], inputImageIds: ["img-1"], baseVersionIds: [], provider: { name: "fake", model: "fake", isFake: true }, requestSummary: {}, rawOutputSummary: {}, schemaVersion: "suite-structure-plan-v2", items: [], phase: "structure_plan", confirmationStatus: options.confirmed === false ? "draft" : "confirmed", confirmedAt: new Date().toISOString(), structure: { status: "READY_FOR_REVIEW", mainAllocation: { category: "main", count: 1, reason: "主图组", sourceImageIds: ["img-1"], factRefs: ["human_supplement"], missingFacts: [] }, detailImageCount: 2, categoryAllocations: [{ category: "lifestyle_use", requirement: "required", count: 1, reason: "使用场景", sourceImageIds: ["img-1"], factRefs: ["human_supplement"], missingFacts: [] }, { category: "material_detail", requirement: "optional", count: 1, reason: "材质", sourceImageIds: ["img-1"], factRefs: [], missingFacts: [] }], globalStyleCard: { promptPrefix: "干净中性的统一电商摄影风格" } }, createdAt: new Date().toISOString(),
  };
  Object.assign(snapshot.dynamicInput, options.dynamicInput);
  if (options.comparison && snapshot.structure && "mainAllocation" in snapshot.structure) {
    snapshot.structure.categoryAllocations.push({ category: "comparison", requirement: "optional", count: 1, reason: "同款规格对比", sourceImageIds: ["img-1"], factRefs: ["human_supplement"], missingFacts: [] });
    snapshot.structure.detailImageCount += 1;
  }
  if (options.topology && snapshot.structure && "mainAllocation" in snapshot.structure) {
    const [first] = await repository.getInputImages(suite.id);
    const originalObjectKey = `input/${suite.id}/img-2`;
    await repository.createInputImage({ ...first, ordinal: 2, id: "img-2", sha256: "b".repeat(64), originalObjectKey });
    await storage.put({ key: originalObjectKey, bytes: Buffer.from("front"), contentType: "image/jpeg" });
    snapshot.inputImageIds.push("img-2");
    snapshot.structure.mainAllocation.sourceImageIds = ["img-2", "img-1", "img-2"];
    snapshot.structure.productTopology = options.topology;
  }
  await plans.appendRevision(snapshot);
  const categoryRequests = new MemoryCategoryPromptRepository();
  let calls = 0;
  const inputs: Array<Parameters<NonNullable<import("@picagent/core/types").LlmClient["generateCategoryPrompt"]>>[0]> = [];
  const app = createSuiteStudioApp({ repository, storage, promptRepository: prompts, planRepository: plans, categoryPromptRepository: categoryRequests, llmClient: { provider: "fake", model: "qwen-test", isFake: true, async generatePlan() { return {}; }, async generateCategoryPrompt(input) { calls += 1; inputs.push(input); return outputFor(input.categoryCode, input.requestedCount); } } });
  return { app, suite, snapshot, template: published, prompts, categoryRequests, inputs, get calls() { return calls; } };
}

function output(category: string, count: number, override: Partial<Record<string, unknown>> = {}) {
  return { schemaVersion: "suite-category-prompt-v1", category, items: Array.from({ length: count }, (_, index) => ({ stableId: `${category}-${index + 1}`, category, title: `${category}-${index + 1}`, purpose: "独立职责", referenceImageIds: ["img-1"], factRefs: [], prompt: `完整提示词 ${index + 1}`, allowsTextOverlay: "platform_default", textContent: [], aspectRatio: "1:1", suggestedParams: {} })), ...override };
}

async function waitForStatus(app: Awaited<ReturnType<typeof fixture>>["app"], suiteId: string, expected: string, timeout = 200) {
  for (let i = 0; i < timeout; i += 1) {
    const response = await app.request("GET", `/api/suites/${suiteId}/category-prompts`);
    const data = (response.body as any).data;
    if (data.status === expected || (expected === "failed" && data.requests.some((item: any) => item.status === expected))) return data;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error("category prompt timeout");
}

test("requires a confirmed structure plan and generates one request per category", async () => {
  const fixtureData = await fixture((category, count) => output(category, count));
  assert.equal((await fixtureData.app.request("GET", `/api/suites/${fixtureData.suite.id}/category-prompts`)).body.data.status, "pending");
  const blocked = await fixtureData.app.request("POST", `/api/suites/${fixtureData.suite.id}/category-prompts`, { headers: { "idempotency-key": "blocked" }, body: { planSnapshotId: randomUUID() } });
  assert.equal(blocked.status, 409);
  const started = await fixtureData.app.request("POST", `/api/suites/${fixtureData.suite.id}/category-prompts`, { headers: { "idempotency-key": "start-1" }, body: { planSnapshotId: fixtureData.snapshot.id, templateVersionId: fixtureData.template.templateVersionId } });
  assert.equal(started.status, 202);
  const terminal = await waitForStatus(fixtureData.app, fixtureData.suite.id, "succeeded");
  assert.equal(terminal.expectedRequestCount, 3);
  assert.equal(terminal.requests.length, 3);
  assert.deepEqual(terminal.requests.map((request: any) => request.categoryCode), ["main", "lifestyle_use", "material_detail"]);
  assert.equal(terminal.requests.reduce((sum: number, request: any) => sum + request.items.length, 0), 3);
  const mainInput = fixtureData.inputs.find((input) => input.categoryCode === "main");
  assert.deepEqual(mainInput?.approvedFactRefs, ["human_supplement"]);
  assert.equal(mainInput?.dynamicInput.human_supplement, "人工确认：包装内含一条充电线。");
  assert.deepEqual(mainInput?.dynamicInput.reference_image_ids, ["img-1"]);
  const materialInput = fixtureData.inputs.find((input) => input.categoryCode === "material_detail");
  assert.deepEqual(materialInput?.approvedFactRefs, []);
  assert.deepEqual(materialInput?.chunks, []);
});

test("category prompt input derives human_supplement from emphasis requirements without mutating snapshot", async () => {
  const emphasis = "容量 10000mAh；尺寸 50*40*15mm。";
  const fixtureData = await fixture((category, count) => output(category, count), { emphasisRequirements: emphasis });
  await fixtureData.app.request("POST", `/api/suites/${fixtureData.suite.id}/category-prompts`, { headers: { "idempotency-key": "emphasis-category" }, body: { planSnapshotId: fixtureData.snapshot.id, templateVersionId: fixtureData.template.templateVersionId } });
  await waitForStatus(fixtureData.app, fixtureData.suite.id, "succeeded");
  const mainInput = fixtureData.inputs.find((input) => input.categoryCode === "main");
  assert.equal(mainInput?.dynamicInput.human_supplement, `人工确认：包装内含一条充电线。\n${emphasis}`);
  assert.equal(fixtureData.snapshot.dynamicInput.human_supplement, "人工确认：包装内含一条充电线。");
  assert.equal(fixtureData.snapshot.dynamicInput.emphasis_requirements, emphasis);
});

test("wrong count fails only that category and retry does not rebuild successes", async () => {
  let attempts = 0;
  const fixtureData = await fixture((category, count) => {
    attempts += 1;
    return category === "material_detail" && attempts === 3 ? output(category, count - 1) : output(category, count);
  });
  await fixtureData.app.request("POST", `/api/suites/${fixtureData.suite.id}/category-prompts`, { headers: { "idempotency-key": "start-2" }, body: { planSnapshotId: fixtureData.snapshot.id, templateVersionId: fixtureData.template.templateVersionId } });
  const failed = await waitForStatus(fixtureData.app, fixtureData.suite.id, "failed");
  const successfulIds = failed.requests.filter((item: any) => item.status === "succeeded").map((item: any) => item.id);
  assert.equal(failed.requests.find((item: any) => item.categoryCode === "material_detail").status, "failed");
  const retry = await fixtureData.app.request("POST", `/api/suites/${fixtureData.suite.id}/category-prompts/material_detail/retry`, { headers: { "idempotency-key": "retry-1" }, body: { templateVersionId: fixtureData.template.templateVersionId } });
  assert.equal(retry.status, 202);
  let recovered: any;
  for (let i = 0; i < 200; i += 1) {
    const response = await fixtureData.app.request("GET", `/api/suites/${fixtureData.suite.id}/category-prompts`);
    recovered = (response.body as any).data;
    if (recovered.requests.filter((item: any) => item.categoryCode === "material_detail").at(-1)?.status === "succeeded") break;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.deepEqual(recovered.requests.filter((item: any) => successfulIds.includes(item.id)).map((item: any) => item.id), successfulIds);
  assert.equal(recovered.requests.filter((item: any) => item.categoryCode === "material_detail").at(-1).status, "succeeded");
  assert.equal(recovered.status, "succeeded");
});

test("类别重试拒绝吞掉已选版式的旧模板，并沿用原请求的版式分配", async t => {
  let failMaterial = true;
  const f = await fixture((category, count) => {
    if (category === "material_detail" && failMaterial) return output(category, 0);
    const result = output(category, count);
    result.items[0].suggestedParams = { sellingPointLayoutId: "floating_data_cards", sellingPointLayoutVersion: 99 };
    return result;
  }, {
    templatePath: "prompt/normalized/general-category-prompt-groups.md",
    dynamicInput: { selling_point_layouts: JSON.stringify([{ id: "macro_callout_lines" }]) },
  });
  t.after(() => f.app.dispose());
  const path = `/api/suites/${f.suite.id}/category-prompts`;
  const post = (url: string, key: string, templateVersionId: string) =>
    f.app.request("POST", url, { headers: { "idempotency-key": key }, body: { templateVersionId } });
  assert.equal((await post(path, "start", f.template.templateVersionId)).status, 202);
  await waitForStatus(f.app, f.suite.id, "failed");
  const legacyPath = "prompt/normalized/general-category-prompt.md";
  const legacy = parseNormalizedPromptMarkdown(await (await import("node:fs/promises")).readFile(legacyPath, "utf8"), legacyPath);
  const [version] = await f.prompts.importRecords([legacy]);
  await f.prompts.publishVersion(version.templateVersionId);
  const retry = path + "/material_detail/retry";
  const rejected = await post(retry, "old", version.templateVersionId);
  assert.equal(rejected.status, 409);
  assert.ok("error" in rejected.body);
  assert.equal(rejected.body.error.code, "CATEGORY_TEMPLATE_LAYOUTS_UNSUPPORTED");
  assert.equal(f.calls, 3);
  await f.prompts.publishVersion(f.template.templateVersionId);
  failMaterial = false;
  assert.equal((await post(retry, "new", f.template.templateVersionId)).status, 202);
  await waitForStatus(f.app, f.suite.id, "succeeded");
  const requests = await f.categoryRequests.listRequests(f.snapshot.id);
  const [first, second] = requests.filter(request => request.categoryCode === "material_detail");
  assert.equal(second.dynamicInput.selling_point_layouts, first.dynamicInput.selling_point_layouts);
  assert.equal(second.items[0].sellingPointLayoutId, "macro_callout_lines");
  assert.equal(second.items[0].sellingPointLayoutVersion, 1);
  for (const request of requests) {
    for (const item of request.items) {
      assert.equal(item.suggestedParams.sellingPointLayoutId, undefined);
      assert.equal(item.suggestedParams.sellingPointLayoutVersion, undefined);
    }
  }
});

test("same category batch idempotency key does not duplicate model calls", async () => {
  const fixtureData = await fixture((category, count) => output(category, count));
  const body = { planSnapshotId: fixtureData.snapshot.id, templateVersionId: fixtureData.template.templateVersionId };
  await fixtureData.app.request("POST", `/api/suites/${fixtureData.suite.id}/category-prompts`, { headers: { "idempotency-key": "same" }, body });
  await waitForStatus(fixtureData.app, fixtureData.suite.id, "succeeded");
  await fixtureData.app.request("POST", `/api/suites/${fixtureData.suite.id}/category-prompts`, { headers: { "idempotency-key": "same" }, body });
  assert.equal(fixtureData.calls, 3);
  assert.equal((await fixtureData.categoryRequests.listRequests(fixtureData.snapshot.id)).length, 3);
});

test("different client keys do not duplicate an active or successful category request", async () => {
  const fixtureData = await fixture((category, count) => output(category, count));
  const body = { planSnapshotId: fixtureData.snapshot.id, templateVersionId: fixtureData.template.templateVersionId };
  await fixtureData.app.request("POST", `/api/suites/${fixtureData.suite.id}/category-prompts`, { headers: { "idempotency-key": "client-a" }, body });
  await waitForStatus(fixtureData.app, fixtureData.suite.id, "succeeded");
  const second = await fixtureData.app.request("POST", `/api/suites/${fixtureData.suite.id}/category-prompts`, { headers: { "idempotency-key": "client-b" }, body });
  assert.equal(second.status, 202);
  assert.equal(fixtureData.calls, 3);
  assert.equal((await fixtureData.categoryRequests.listRequests(fixtureData.snapshot.id)).length, 3);
});

test("normalizes the observed QWEN array and snake_case category output without losing its composition constraints", async () => {
  const fixtureData = await fixture((category) => [{ version: "v1", category_code: category, category_name: "主图", requested_count: 1, items: [{ item_id: `${category}-observed-1`, image_role: "商品主图", composition: "居中完整展示", camera: "正面平视", subject: "黑色无线鼠标", style: "干净电商产品摄影", reference_image_ids: ["img-1"], text_content: [], negative_constraints: ["不得增加配件"] }] }]);
  await fixtureData.app.request("POST", `/api/suites/${fixtureData.suite.id}/category-prompts`, { headers: { "idempotency-key": "observed-shape" }, body: { planSnapshotId: fixtureData.snapshot.id, templateVersionId: fixtureData.template.templateVersionId } });
  const terminal = await waitForStatus(fixtureData.app, fixtureData.suite.id, "succeeded");
  const main = terminal.requests.find((request: any) => request.categoryCode === "main");
  assert.equal(main.items[0].stableId, "main-observed-1");
  assert.match(main.items[0].prompt, /构图：居中完整展示/);
  assert.match(main.items[0].prompt, /负面约束：不得增加配件/);
});

test("comparison prompts receive self-comparison guardrails, aspect ratio and platform background from the frozen plan", async () => {
  const fixtureData = await fixture((category, count) => output(category, count), {
    comparison: true,
    templatePath: "prompt/normalized/general-category-prompt-groups.md",
    dynamicInput: { aspect_ratio: "3:4", main_image_background: "pure_white_required", target_market_country: "美国" },
  });
  const started = await fixtureData.app.request("POST", `/api/suites/${fixtureData.suite.id}/category-prompts`, { headers: { "idempotency-key": "comparison" }, body: { planSnapshotId: fixtureData.snapshot.id, templateVersionId: fixtureData.template.templateVersionId } });
  assert.equal(started.status, 202);
  const terminal = await waitForStatus(fixtureData.app, fixtureData.suite.id, "succeeded");
  assert.equal(terminal.requests.find((request: any) => request.categoryCode === "comparison").status, "succeeded");
  const comparison = fixtureData.inputs.find((input) => input.categoryCode === "comparison")!;
  assert.equal(comparison.dynamicInput.category_name, "对比图");
  assert.equal("product_topology" in comparison.dynamicInput, false);
  assert.match(comparison.templateBody, /只做有事实依据的自身对比/);
  assert.match(comparison.templateBody, /每一条最终 prompt.*不出现竞品品牌、竞品商品/);
  assert.match(comparison.templateBody, /不用最好、第一等无依据比较/);
  for (const input of fixtureData.inputs) {
    assert.equal(input.dynamicInput.aspect_ratio, "3:4");
    assert.equal(input.dynamicInput.main_image_background, "pure_white_required");
    assert.equal(input.dynamicInput.target_market_country, "美国");
  }
});

test("类别视觉图按确认顺序去重，只有声明 product_topology 的模板收到拓扑", async () => {
  const topology = {
    imageRoles: [
      { imageId: "img-2", view: "正面", isHeroCandidate: true },
      { imageId: "ghost-img", view: "无效图", isHeroCandidate: true },
    ],
    structuralAnchors: ["开关位于侧面"],
  };
  const expectedTopology = {
    imageRoles: [{ imageId: "img-2", view: "正面", isHeroCandidate: true }],
    structuralAnchors: ["开关位于侧面"],
  };
  for (const grouped of [true, false]) {
    const templatePath = `prompt/normalized/general-category-prompt${grouped ? "-groups" : ""}.md`;
    const { app, suite, snapshot, inputs } = await fixture(output, { topology, templatePath });
    const response = await app.request("POST", `/api/suites/${suite.id}/category-prompts`, {
      headers: { "idempotency-key": "ordered" }, body: { planSnapshotId: snapshot.id },
    });
    assert.equal(response.status, 202);
    await waitForStatus(app, suite.id, "succeeded");
    const main = inputs.find(input => input.categoryCode === "main")!;
    assert.deepEqual(main.inputImageIds, ["img-2", "img-1"]);
    assert.deepEqual(main.dynamicInput.reference_image_ids, main.inputImageIds);
    assert.deepEqual(main.visionImages?.map(({ id, bytes }) => [id, bytes.toString()]), [["img-2", "front"], ["img-1", "fake-image"]]);
    if (grouped) assert.deepEqual(JSON.parse(String(main.dynamicInput.product_topology)), expectedTopology);
    else assert.equal("product_topology" in main.dynamicInput, false);
  }
});

test("第二阶段修正倒序主图，场景图不引入未分配的正面图，细节图保留原顺序", async t => {
  const topology = {
    imageRoles: [
      { imageId: "img-1", view: "背面", isHeroCandidate: false },
      { imageId: "img-2", view: "正面", isHeroCandidate: true },
    ], structuralAnchors: [],
  };
  const { app, suite, snapshot } = await fixture((category, count) => {
    const result = output(category, count);
    if (category === "main") result.items[0].referenceImageIds.push("img-2");
    return result;
  }, { topology });
  t.after(() => app.dispose());
  const response = await app.request("POST", `/api/suites/${suite.id}/category-prompts`, {
    headers: { "idempotency-key": "hero-first" }, body: { planSnapshotId: snapshot.id },
  });
  assert.equal(response.status, 202);
  const { requests } = await waitForStatus(app, suite.id, "succeeded");
  assert.deepEqual(requests.map(request => request.items[0].referenceImageIds), [["img-2", "img-1"], ["img-1"], ["img-1"]]);
});

test("类别只收到当前证据图的视角、锚点和防错规则，非相关类别不注入长规则", async t => {
  const templatePath = "prompt/normalized/general-category-prompt-groups.md";
  const topology = {
    imageRoles: [
      { imageId: "img-1", view: "正面", isHeroCandidate: true },
      { imageId: "img-2", view: "背面", isHeroCandidate: false },
    ],
    structuralAnchors: ["整体圆形", { text: "背夹位于挂孔下方，侧边屏齐平", imageIds: ["img-2"] }],
  };
  const { app, suite, snapshot, inputs } = await fixture(output, {
    topology, templatePath, dynamicInput: { human_supplement: "保温杯，不锈钢内胆" },
  });
  t.after(() => app.dispose());
  await app.request("POST", `/api/suites/${suite.id}/category-prompts`, {
    headers: { "idempotency-key": "subset" }, body: { planSnapshotId: snapshot.id },
  });
  await waitForStatus(app, suite.id, "succeeded");
  const main = inputs.find(input => input.categoryCode === "main")!;
  assert.deepEqual(JSON.parse(String(main.dynamicInput.product_topology)), topology);
  assert.match(String(main.dynamicInput.conditional_topology_rules), /挂孔.*夹持/s);
  assert.match(String(main.dynamicInput.conditional_topology_rules), /跨面拼贴/);
  assert.doesNotMatch(String(main.dynamicInput.conditional_topology_rules), /出线|线材|接线/);
  assert.doesNotMatch(main.templateBody, /机头|电源线|挂绳环|同端紧邻/);
  for (const input of inputs.filter(input => input.categoryCode !== "main")) {
    assert.deepEqual(JSON.parse(String(input.dynamicInput.product_topology)), {
      imageRoles: [topology.imageRoles[0]], structuralAnchors: ["整体圆形"],
    });
    assert.equal("conditional_topology_rules" in input.dynamicInput, false);
  }
});

test("按卖点和类别区分充电线、跨设备和收纳规则，并兼容旧模板", async t => {
  for (const [description, grouped] of [["内含数据线", true], ["自带线连接手机", true], ["自带线连接手机", false]] as const) {
    const { app, suite, snapshot, inputs } = await fixture(output, {
      templatePath: `prompt/normalized/general-category-prompt${grouped ? "-groups" : ""}.md`,
      dynamicInput: { human_supplement: description },
    });
    t.after(() => app.dispose());
    await app.request("POST", `/api/suites/${suite.id}/category-prompts`, {
      headers: { "idempotency-key": "rules" }, body: { planSnapshotId: snapshot.id },
    });
    await waitForStatus(app, suite.id, "succeeded");
    for (const input of inputs) {
      const rules = input.dynamicInput.conditional_topology_rules;
      if (!grouped) {
        assert.equal(rules, undefined);
        continue;
      }
      assert.match(String(rules), /单段连续/);
      assert.equal(String(rules).includes("同端紧邻"), description.includes("连接手机") || input.categoryCode === "lifestyle_use");
      assert.equal(String(rules).includes("收纳态"), description.includes("自带线"));
      assert.doesNotMatch(String(rules), /挂孔|跨面拼贴/);
    }
  }
});
