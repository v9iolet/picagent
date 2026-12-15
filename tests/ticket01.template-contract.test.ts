import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parseNormalizedPromptMarkdown, validatePromptTemplateContract } from "@picagent/core/prompt-library";
import { conditionalTopologyRules } from "@picagent/core/services/structure-plan";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";

test("V1.1 normalized templates expose the V2 structure contract and isolated category stage", async () => {
  const structure = parseNormalizedPromptMarkdown(await readFile("prompt/normalized/general-structure-plan.md", "utf8"), "prompt/normalized/general-structure-plan.md");
  const category = parseNormalizedPromptMarkdown(await readFile("prompt/normalized/general-category-prompt.md", "utf8"), "prompt/normalized/general-category-prompt.md");
  assert.equal(structure.code, "general.structure-plan");
  assert.equal(structure.stage, "structure_plan");
  assert.equal((structure.outputSchema.properties as Record<string, any>).schemaVersion.const, "suite-structure-plan-v2");
  assert.ok(structure.inputSchema.some((field) => field.key === "human_supplement"));
  assert.ok(structure.inputSchema.some((field) => field.key === "emphasis_requirements"));
  assert.ok(structure.inputSchema.some((field) => field.key === "design_constraints"));
  assert.ok((structure.outputSchema.required as string[]).includes("mainAllocation"));
  assert.ok(!(structure.outputSchema.required as string[]).includes("mainImageCount"));
  assert.ok(!(structure.outputSchema.required as string[]).includes("canProceed"));
  assert.equal(category.code, "general.category-prompt");
  assert.equal(category.stage, "category_prompt");
  assert.equal((category.outputSchema.properties as Record<string, any>).schemaVersion.const, "suite-category-prompt-v1");
  assert.equal(category.inputSchema.find((field) => field.key === "requested_count")?.required, true);
  assert.equal(category.inputSchema.find((field) => field.key === "human_supplement")?.required, false);
  assert.equal(category.inputSchema.find((field) => field.key === "approved_fact_refs")?.required, true);
});

test("the old one-shot output contract cannot be relabeled as a V1.1 template", async () => {
  const source = await readFile("prompt/normalized/general-plan-combined.md", "utf8");
  const relabeled = source.replace("code: general.plan.combined", "code: general.structure-plan").replace("stage: plan", "stage: structure_plan");
  assert.throws(() => parseNormalizedPromptMarkdown(relabeled, "legacy-relabeled.md"), /incompatible output schema|one-shot plan contract|missing input field/);
});

test("V1.1 versions publish independently while legacy plan remains readable", async () => {
  const prompts = new MemoryPromptRepository();
  const structure = parseNormalizedPromptMarkdown(await readFile("prompt/normalized/general-structure-plan.md", "utf8"), "prompt/normalized/general-structure-plan.md");
  const legacy = parseNormalizedPromptMarkdown(await readFile("prompt/normalized/general-plan-combined.md", "utf8"), "prompt/normalized/general-plan-combined.md");
  const [structureDraft, legacyDraft] = await prompts.importRecords([structure, legacy]);
  await prompts.publishVersion(structureDraft.templateVersionId);
  await prompts.publishVersion(legacyDraft.templateVersionId);
  assert.deepEqual((await prompts.listPublished("structure_plan")).map((item) => item.code), ["general.structure-plan"]);
  assert.deepEqual((await prompts.listPublished("plan")).map((item) => item.code), ["general.plan.combined"]);
  assert.equal((await prompts.getPublishedVersion(legacyDraft.templateVersionId, "plan"))?.stage, "plan");
});

test("V1.1 contract validator rejects a wrong stage/code pairing", () => {
  assert.throws(() => validatePromptTemplateContract({
    code: "general.wrong",
    kind: "planner",
    stage: "structure_plan",
    executionTarget: "llm",
    inputSchema: [],
    outputSchema: { properties: { schemaVersion: { const: "suite-structure-plan-v2" } } },
    body: "suite-structure-plan-v2",
  }), /template code/);
});

test("grouped planning versions publish through the existing lifecycle and preserve historical versions", async () => {
  for (const stage of ["structure-plan", "category-prompt"]) {
    const oldPath = `prompt/normalized/general-${stage}.md`;
    const newPath = `prompt/normalized/general-${stage}-groups.md`;
    const oldRecord = parseNormalizedPromptMarkdown(await readFile(oldPath, "utf8"), oldPath);
    const newRecord = parseNormalizedPromptMarkdown(await readFile(newPath, "utf8"), newPath);
    validatePromptTemplateContract(newRecord);
    if (stage === "structure-plan") {
      assert.deepEqual(newRecord.outputSchema.required, oldRecord.outputSchema.required);
      assert.equal(newRecord.outputSchema.additionalProperties, false);
      assert.ok("productTopology" in (newRecord.outputSchema.properties as object));
      assert.match(newRecord.userPromptTemplate ?? "", /{{visual_references}}/);
      assert.match(newRecord.body, /商品视角识别与物理拓扑锚点/);
      assert.match(newRecord.body, /structuralAnchors.*imageIds/);
      const anchors = (newRecord.outputSchema.properties as Record<string, any>).productTopology.properties.structuralAnchors;
      assert.deepEqual(anchors.items.oneOf.map((item: { type: string }) => item.type), ["string", "object"]);
      assert.equal(anchors.items.oneOf[1].properties.imageIds.items.type, "string");
    } else {
      const field = newRecord.inputSchema.find(({ key }) => key === "product_topology");
      assert.equal(field?.required, false);
      assert.equal(field?.type, "textarea");
      const conditional = newRecord.inputSchema.find(({ key }) => key === "conditional_topology_rules");
      assert.equal(conditional?.required, false);
      assert.equal(conditional?.type, "textarea");
      assert.match(newRecord.body, /conditional_topology_rules/);
      assert.doesNotMatch(newRecord.body, /单根完整物理路径|同端紧邻|挂绳环|异位拼贴|细引线/);
      assert.equal(conditionalTopologyRules("main", "不锈钢保温杯"), "");
      const rules = conditionalTopologyRules("compatibility_application", "侧边屏，自带线连接手机");
      assert.match(rules, /单根完整物理路径/);
      assert.match(rules, /出线口与受电口同端紧邻.*禁止.*同向并排竖放/);
      assert.match(rules, /原收纳位保持空槽、不再保留挂绳环/);
      assert.match(rules, /异位拼贴.*齐平.*机身顶部.*方头/);
      assert.match(rules, /禁止绘制.*细引线/);
    }
    assert.equal(newRecord.code, oldRecord.code);
    assert.notEqual(newRecord.templateVersionId, oldRecord.templateVersionId);
    for (const key of ["aspect_ratio", "main_image_background", "target_market_country", "visual_style", "selling_point_layouts", ...(stage === "structure-plan" ? ["category_groups"] : [])]) {
      assert.equal(newRecord.inputSchema.find((field) => field.key === key)?.required, false, key);
    }
    assert.equal(newRecord.inputSchema.some((field) => field.key === "target_market"), false);
    const prompts = new MemoryPromptRepository();
    const [oldVersion, newVersion] = await prompts.importRecords([oldRecord, newRecord]);
    await prompts.publishVersion(oldVersion.templateVersionId);
    await prompts.publishVersion(newVersion.templateVersionId);
    assert.equal((await prompts.listPublished(newVersion.stage))[0].templateVersionId, newVersion.templateVersionId);
    assert.equal((await prompts.getVersion(oldVersion.templateVersionId))?.body, oldRecord.body);
    assert.equal((await prompts.listVersions(oldVersion.templateId)).length, 2);
  }
});
