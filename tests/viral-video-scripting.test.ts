import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parseNormalizedPromptMarkdown } from "../server/prompt-library.js";
import { assembleViralVideoScriptPrompt, parseViralVideoScriptPlan, type ViralScriptInput } from "../server/viral-video/scripting.js";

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
  for (const slot of ["{{IMAGE_1}} 商品图 1（主商品图）", "{{IMAGE_2}} 商品图 2（补充角度）", "{{IMAGE_3}} 商品图 3（补充角度）",
    "{{IMAGE_4}} 出镜达人形象图：短发达人", "{{VIDEO_1}} 仅参考前 3 秒运镜与开场动作节奏：推近"]) assert.ok(userPrompt.includes(slot));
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
