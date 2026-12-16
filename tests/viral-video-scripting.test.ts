import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { emptyProductCardFields } from "@picagent/shared/product-card";
import { createSuiteStudioApp } from "@picagent/api/app";
import { renderVideoPromptPlaceholders } from "@picagent/core/providers/video-protocol";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { parseNormalizedPromptMarkdown, validatePromptTemplateContract, ViralPromptContractError } from "@picagent/core/prompt-library";
import {
  appendHookVideoReference, assembleViralVideoScriptPrompt, hasHookVideoReference,
  parseViralVideoScriptPlan, type ViralScriptInput,
} from "@picagent/core/viral-video/scripting";

async function load(name: string) {
  const file = "prompt/normalized/viral-video-" + name + ".md";
  return parseNormalizedPromptMarkdown(await readFile(file, "utf8"), file);
}
const [template, demo, ugc, talking] = await Promise.all(["script-plan", "rule-demo", "rule-ugc", "rule-talking"].map(load));
const input: ViralScriptInput = {
  productImageCount: 3, sellingPoints: "展示杯盖开合", market: "china", language: "pure_music", platformRatio: "douyin-9:16",
  durationSeconds: 10, resolution: "768P", creationMode: "viral_type", viralTypes: { demo: 2, ugc: 1, talking: 0 },
  needPostCopy: true, creator: { profileSummary: "短发达人" }, hook: { name: "推近", intro: "快速推向桌面" },
};

test("编剧按所选类型和数量排序，只拼入各自规则一次，并按商品图顺序分配达人和钩子槽位", () => {
  const { systemPrompt, userPrompt, scriptTypes } = assembleViralVideoScriptPrompt(template, [demo, ugc, talking], input);
  assert.deepEqual(scriptTypes, ["demo", "demo", "ugc"]);
  assert.equal(systemPrompt.split(demo.body).length, 2);
  assert.ok(systemPrompt.includes(ugc.body));
  assert.ok(!systemPrompt.includes(talking.body));
  assert.match(systemPrompt, /本批纯音乐无口播/);
  assert.match(systemPrompt, /每条 videoPrompt 都必须引用 \{\{VIDEO_1\}\}/);
  assert.match(systemPrompt, /只迁移.*动作节奏与镜头手法/);
  assert.match(systemPrompt, /商品外形以商品原图为准/);
  assert.match(systemPrompt, /沿用所选出镜达人/);
  assert.match(systemPrompt, /不得带入钩子中的道具、人物或包装/);
  for (const slot of ["{{IMAGE_1}} 商品图 1（主商品图）", "{{IMAGE_2}} 商品图 2（补充角度）", "{{IMAGE_3}} 商品图 3（补充角度）",
    "{{IMAGE_4}} 出镜达人形象图：短发达人", "{{VIDEO_1}} 仅参考前 3 秒运镜与开场动作节奏：推近"]) assert.ok(userPrompt.includes(slot));
});

test("只有手法说明的钩子不要求引用视频", () => {
  const result = assembleViralVideoScriptPrompt(template, [demo, ugc], {
    ...input, hook: { name: "推近", intro: "快速推向桌面", hasVideo: false },
  });
  assert.match(result.userPrompt, /开头运镜手法参考：推近/);
  assert.doesNotMatch(result.userPrompt, /VIDEO_1/);
  assert.doesNotMatch(result.systemPrompt, /每条 videoPrompt 都必须引用/);
});

test("有视频钩子但未选出镜达人时只要求引用钩子，不指定达人", () => {
  const { systemPrompt } = assembleViralVideoScriptPrompt(template, [demo, ugc], { ...input, creator: null });
  assert.match(systemPrompt, /每条 videoPrompt 都必须引用 \{\{VIDEO_1\}\}/);
  assert.doesNotMatch(systemPrompt, /人物沿用所选出镜达人/);
});

test("识别内部与两种视频模型的钩子引用和前导零，忽略邮箱和其他编号", () => {
  for (const slot of ["{{VIDEO_1}}", "<Video 1>", "@Video1", "{{VIDEO_01}}", "<Video 01>", "@Video001"]) {
    assert.ok(hasHookVideoReference("Match the opening of " + slot + "."));
  }
  assert.ok(!hasHookVideoReference("{{IMAGE_1}} {{VIDEO_2}} <Video 10> @Video10 @Video010 name@Video01.example"));
});

test("长提示词为钩子引用留出空间时保留末尾的商品图和达人图槽位", () => {
  const slots = "{{IMAGE_1}} and {{IMAGE_2}}";
  const prompt = appendHookVideoReference("😀".repeat(4000 - slots.length) + slots);
  assert.ok(prompt.includes("{{IMAGE_1}}") && prompt.includes("{{IMAGE_2}}"));
  assert.ok(hasHookVideoReference(prompt));
  assert.equal([...prompt].length, 4000);
  assert.ok(prompt.isWellFormed());
});

test("英文正文裁短后两个图片槽位仍能分别渲染到 MiniMax-H3 和 Seedance", () => {
  const slots = " @Image1 and @Image2";
  const prompt = appendHookVideoReference("A".repeat(4000 - slots.length) + slots);
  assert.ok([...prompt].length <= 4000);
  assert.match(renderVideoPromptPlaceholders(prompt, "MiniMax-H3", 2, 1), /A <Picture 1> <Picture 2>\n.*<Video 1>/);
  assert.match(renderVideoPromptPlaceholders(prompt, "doubao-seedance-2-0", 2, 1), /A @Image1 @Image2\n.*@Video1/);
});

test("裁短正文时邮箱中的 @Image1 不会被单独保留成图片槽位", () => {
  const tail = " support@Image1.example @Image2";
  const prompt = appendHookVideoReference("A".repeat(4000 - tail.length) + tail);
  assert.doesNotMatch(prompt, /@Image1/);
  assert.match(renderVideoPromptPlaceholders(prompt, "MiniMax-H3", 2, 1), /A <Picture 2>\n/);
});

test("只有媒体槽位且没有空间补齐钩子引用时拒绝分镜", () => {
  assert.throws(() => appendHookVideoReference("{{IMAGE_1}}".repeat(360)), { message: "INVALID_VIRAL_SCRIPT_PLAN" });
});

test("自定义脚本保留原文并要求多条变体", () => {
  const result = assembleViralVideoScriptPrompt(template, [demo], {
    ...input, creationMode: "custom_script", customScriptCount: 2, customScript: "从杯盖切入", hook: null, creator: null, language: "en",
  });
  assert.deepEqual(result.scriptTypes, ["custom_script", "custom_script"]);
  assert.match(result.userPrompt, /从杯盖切入/);
  assert.match(result.systemPrompt, /按所需条数设计变体/);
  assert.ok(!result.systemPrompt.includes(demo.body));
  assert.doesNotMatch(result.userPrompt, /VIDEO_1|IMAGE_4/);
});

const item = {
  slotIndex: 0, scriptType: "demo", title: "杯盖特写", storyboardSummary: "手指搭上杯盖，再切近景。",
  videoPrompt: "{{IMAGE_1}} A hand opens the lid.", postCopy: { title: "看杯盖", description: "近看开合动作", hashtags: ["#杯盖"] },
};
const plan = { schemaVersion: "viral-video-plan-v1", batchTitle: "杯盖", items: [item] };
const options = { needPostCopy: true, scriptTypes: ["demo"] as const };

test("解析 JSON 并按开关保留文案或归一化为 null", () => {
  assert.deepEqual(parseViralVideoScriptPlan(JSON.stringify(plan), options), plan);
  assert.equal(parseViralVideoScriptPlan(plan, { ...options, needPostCopy: false }).items[0].postCopy, null);
  const untitled = { ...plan, batchTitle: " " };
  assert.equal(parseViralVideoScriptPlan(untitled, { ...options, productCardName: "随行杯" }).batchTitle, "随行杯");
  assert.match(parseViralVideoScriptPlan(untitled, options).batchTitle, /^爆款视频 · \d{2}-\d{2} \d{2}:\d{2}$/);
  const videoPrompt = "😀".repeat(4000);
  assert.equal(parseViralVideoScriptPlan({ ...plan, items: [{ ...item, videoPrompt }] }, options).items[0].videoPrompt, videoPrompt);
});

test("损坏的 JSON、版本、槽位数与顺序、提示词及文案字段统一报错", () => {
  const invalidItems = [
    { scriptType: "ugc" }, { slotIndex: 1 }, { videoPrompt: " " }, { videoPrompt: "😀".repeat(4001) },
    { postCopy: null }, { postCopy: { title: "", description: "有效", hashtags: ["ok"] } },
    { postCopy: { title: "标题", hashtags: ["标签"] } }, { postCopy: { ...item.postCopy, hashtags: [" "] } },
  ];
  for (const invalid of ["{", null, { ...plan, schemaVersion: "viral-video-plan-v2" }, { ...plan, items: [] },
    { ...plan, items: [item, item] }, ...invalidItems.map(change => ({ ...plan, items: [{ ...item, ...change }] }))]) {
    assert.throws(() => parseViralVideoScriptPlan(invalid, options), { message: "INVALID_VIRAL_SCRIPT_PLAN" });
  }
  assert.throws(() => parseViralVideoScriptPlan({ ...plan, items: [item, { ...item, slotIndex: 1, scriptType: "ugc" }] },
    { ...options, scriptTypes: ["ugc", "demo"] }), { message: "INVALID_VIRAL_SCRIPT_PLAN" });
});

test("编剧拒绝未知模式，商品卡只向模型提供业务事实", () => {
  const args = { ...input, creationMode: "typo" };
  // Exercise an untyped request reaching the runtime boundary.
  assert.throws(() => assembleViralVideoScriptPrompt(template, [demo, ugc], JSON.parse(JSON.stringify(args))), /INVALID_VIRAL_SCRIPT_SLOTS/);
  const snapshot = { ...emptyProductCardFields(), name: "带盖随行杯", usageDemoHighlights: "手指轻推杯盖",
    cardId: "private-id", coverThumbnailUrl: "private-url", revision: 24, snapshotAt: "private-date" };
  const result = assembleViralVideoScriptPrompt(template, [demo, ugc], { ...input, productCardSnapshot: snapshot });
  assert.match(result.userPrompt, /带盖随行杯/);
  assert.match(result.userPrompt, /手指轻推杯盖/);
  assert.doesNotMatch(result.userPrompt, /cardId|revision|coverThumbnailUrl|snapshotAt|private-/);
});

test("四个阶段校验执行目标、类型与模板编码，编剧强制协议和双模型分段", async () => {
  for (const record of [template, demo, await load("ai-write"), await load("creator-prompt")]) {
    validatePromptTemplateContract(record);
    for (const change of [{ executionTarget: "image_model" }, { kind: "direct_generation" }, { code: "viral-video.rule.short_drama" }] as const) {
      assert.throws(() => validatePromptTemplateContract({ ...record, ...change }), ViralPromptContractError);
    }
  }
  for (const token of ["viral-video-plan-v1", "Sound & Dialogue", "pure_music", "{{VIDEO_1}}", "slotIndex"]) {
    assert.throws(() => validatePromptTemplateContract({ ...template, body: template.body.replaceAll(token, "") }), ViralPromptContractError);
  }
  assert.throws(() => validatePromptTemplateContract({ ...demo, body: " " }), ViralPromptContractError);
});

test("从模板库发布不完整的编剧草稿返回 400，保留原发布版本", async () => {
  const prompts = new MemoryPromptRepository();
  const app = createSuiteStudioApp({ repository: new MemorySuiteRepository(), storage: new MemoryStorage(), promptRepository: prompts });
  await prompts.importRecords([template]);
  await prompts.publishVersion(template.templateVersionId);
  const draft = await prompts.copyVersion(template.templateVersionId);
  assert.ok(draft);
  await prompts.updateDraft(draft.templateVersionId, { userPromptTemplate: "{{batch}} {{mediaSlots}}" });
  const response = await app.request("POST", `/api/prompt-templates/${draft.templateVersionId}/publish`);
  assert.equal(response.status, 400);
  assert.ok("error" in response.body);
  assert.equal(response.body.error.code, "INVALID_PROMPT_TEMPLATE_CONTRACT");
  assert.deepEqual((await prompts.listPublished(template.stage)).map(entry => entry.templateVersionId), [template.templateVersionId]);
});
