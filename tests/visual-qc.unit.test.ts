import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import {
  isHighRiskVisualAuditTarget, MAX_VISUAL_QC_REPAIRS, buildVisualQcRepairPrompt, normalizeVisualQcOutput, prepareVisualQcImage, runVisualQcWithRepair,
} from "@picagent/core/services/visual-qc";
import type { VisualQcLlmInput } from "@picagent/core/types";
import { readVisualQcSummary, type VisualQcIssue } from "@picagent/shared/visual-qc";

const extra: VisualQcIssue = { kind: "extra_cable", severity: "severe", description: "多出一根线" };
const port: VisualQcIssue = { kind: "wrong_port", severity: "severe", description: "接口错位" };
const minor: VisualQcIssue = { kind: "garbled_text", severity: "minor", description: "次要文字不清晰" };
const directive = "从原出线口引出一根完整线材";
const output = (...issues: VisualQcIssue[]) => ({ schemaVersion: "visual-qc-v1", verdict: "repair", issues, repairDirective: directive });
const image = (value: string) => ({ bytes: Buffer.from(value), mimeType: "image/png" });
const first = image("first"), second = image("second"), referenceImages = [image("front"), image("back")];

test("只接受已知缺陷，严重问题必须有明确指令才能重绘", () => {
  const raw = { ...output(extra), issues: [null, { ...extra, kind: "opinion" }, { ...extra, severity: "critical" }, extra] };
  const parsed = normalizeVisualQcOutput("```json\n" + JSON.stringify(raw) + "\n```");
  assert.deepEqual(parsed, output(extra));
  assert.equal(normalizeVisualQcOutput({ ...raw, repairDirective: " " })?.verdict, "warning");
  assert.equal(normalizeVisualQcOutput(output(minor))?.verdict, "pass");
  assert.equal(normalizeVisualQcOutput({ ...raw, schemaVersion: "unknown" }), null);
  assert.equal(normalizeVisualQcOutput("invalid JSON"), null);
  const unsafe = normalizeVisualQcOutput({
    ...output({ ...extra, description: "多线\u0000\uD800" }), repairDirective: "保留一根线\u0000",
  });
  assert.equal(unsafe?.issues[0].description, "多线");
  assert.equal(unsafe?.repairDirective, "保留一根线");
});

test("纠偏段保留原提示词、去重严重问题并忽略轻微瑕疵", () => {
  assert.equal(buildVisualQcRepairPrompt("原提示词", [extra, extra, minor], directive),
    "原提示词\n【拓扑纠偏修正】\n对照商品原图修正：多出一根线\n" + directive);
});

test("旧版本缺省返回 null，兼容部分字段并清洗非法摘要", () => {
  for (const raw of [undefined, null, "bad", { status: "other" }]) assert.equal(readVisualQcSummary(raw), null);
  const summary = readVisualQcSummary({ status: "repaired", initialIssues: [extra, null, {}], finalIssues: 1 });
  assert.equal(summary?.repaired, true);
  assert.deepEqual(summary?.initialIssues, [extra]);
  assert.deepEqual(summary?.finalIssues, []);
  assert.deepEqual(readVisualQcSummary({ status: "passed" })?.initialIssues, []);
});

test("质检图等比缩小为 JPEG，无法解码时回退原字节", async () => {
  const source = await sharp({ create: { width: 800, height: 1600, channels: 3, background: "white" } }).png().toBuffer();
  const small = await prepareVisualQcImage(source, "image/png");
  const meta = await sharp(small.bytes).metadata();
  assert.deepEqual([meta.width, meta.height, meta.format, small.mimeType], [512, 1024, "jpeg", "image/jpeg"]);
  assert.deepEqual(await prepareVisualQcImage(first.bytes, first.mimeType), first);
});

async function run(responses: unknown[], failRedraw = false) {
  const checks: VisualQcLlmInput[] = [], prompts: string[] = [];
  const result = await runVisualQcWithRepair({
    referenceImages, generatedImage: first, categoryCode: "main", basePrompt: "原提示词",
    async resolveVision() {
      return {
        model: "test-vision",
        async inspectGeneratedImage(input) {
          checks.push(input);
          const response = responses.shift();
          if (response instanceof Error) throw response;
          return response;
        },
      };
    },
    async redraw(prompt) {
      prompts.push(prompt);
      if (failRedraw) throw new Error("IMAGE_TIMEOUT");
      return second;
    },
  });
  assert.deepEqual(checks.map(check => check.generatedImage), [first, second].slice(0, checks.length));
  for (const check of checks) assert.deepEqual(check.referenceImages, referenceImages);
  assert.equal(result.visualQc.attemptsChecked, checks.length);
  assert.equal(result.visualQc.model, "test-vision");
  assert.equal(MAX_VISUAL_QC_REPAIRS, 1);
  assert.ok(prompts.length <= MAX_VISUAL_QC_REPAIRS);
  assert.equal(result.repairedProviderPrompt, result.selected === first ? undefined : prompts[0]);
  return { ...result, prompts };
}

test("初检通过或只有轻微瑕疵时不重绘", async () => {
  for (const initial of [output(), output(minor)]) {
    const { selected, visualQc, prompts } = await run([initial]);
    assert.equal(selected, first);
    assert.equal(visualQc.status, "passed");
    assert.deepEqual(visualQc.finalIssues, initial.issues);
    assert.equal(prompts.length, 0);
  }
});

test("复检没有严重问题时保留重绘图", async () => {
  const { selected, visualQc, prompts } = await run([output(extra), output(minor)]);
  assert.equal(selected, second);
  assert.equal(visualQc.status, "repaired");
  assert.equal(visualQc.repaired, true);
  assert.equal(visualQc.attemptsChecked, 2);
  assert.deepEqual(visualQc.initialIssues, [extra]);
  assert.deepEqual(visualQc.finalIssues, [minor]);
  assert.match(prompts[0], /【拓扑纠偏修正】/);
});

test("复检仍有严重问题时按数量择优，持平保留首图，告警描述对应实际选图", async () => {
  for (const [before, after, chosen] of [
    [[extra, port], [port], second], [[extra], [port], first], [[extra], [extra, port], first],
  ] as const) {
    const { selected, visualQc, prompts } = await run([output(...before), output(...after)]);
    assert.equal(selected, chosen);
    assert.equal(visualQc.status, "warning");
    assert.deepEqual(visualQc.finalIssues, chosen === first ? before : after);
    assert.equal(visualQc.repaired, chosen === second);
    assert.equal(prompts.length, 1);
  }
});

test("重绘异常保留首图和原始警告", async () => {
  const { selected, visualQc, prompts } = await run([output(extra)], true);
  assert.equal(selected, first);
  assert.equal(visualQc.status, "warning");
  assert.equal(visualQc.repairDirective, directive);
  assert.deepEqual(visualQc.finalIssues, [extra]);
  assert.equal(prompts.length, 1);
});

test("初检异常、超时或非法输出直接跳过，复检异常保留首图并告警", async () => {
  for (const error of [new Error("LLM_TIMEOUT"), new Error("LLM_FAILED"), "{", {}, null]) {
    const initial = await run([error]);
    assert.equal(initial.selected, first);
    assert.equal(initial.visualQc.status, "skipped");
    assert.equal(initial.prompts.length, 0);
    const recheck = await run([output(extra), error]);
    assert.equal(recheck.selected, first);
    assert.equal(recheck.visualQc.status, "warning");
    assert.equal(recheck.visualQc.skippedReason, "recheck_failed");
    assert.equal(recheck.visualQc.repaired, false);
    assert.deepEqual(recheck.visualQc.finalIssues, [extra]);
  }
});

test("未配置视觉模型或解析渠道失败时安全跳过", async () => {
  for (const resolveVision of [async () => undefined, async () => { throw new Error("unavailable"); }]) {
    const result = await runVisualQcWithRepair({
      resolveVision, referenceImages, generatedImage: first, categoryCode: null, basePrompt: "原提示词",
      redraw: async () => second,
    });
    assert.equal(result.selected, first);
    assert.equal(result.visualQc.status, "skipped");
    assert.equal(result.visualQc.attemptsChecked, 0);
  }
});

test("严重问题无纠偏指令时告警，非空但全部无效的缺陷不能算通过", async () => {
  const warning = await run([{ ...output(extra), repairDirective: " " }]);
  assert.equal(warning.visualQc.status, "warning");
  assert.deepEqual(warning.visualQc.finalIssues, [extra]);
  assert.equal(warning.prompts.length, 0);
  const invalid = { ...output(), issues: [null, { ...extra, kind: "unknown" }] };
  const skipped = await run([invalid]);
  assert.equal(skipped.visualQc.status, "skipped");
  assert.equal(skipped.visualQc.skippedReason, "invalid_issues");
  assert.equal(skipped.prompts.length, 0);
  const recheck = await run([output(extra), invalid]);
  assert.equal(recheck.visualQc.status, "warning");
  assert.equal(recheck.visualQc.skippedReason, "invalid_issues");
  assert.deepEqual(recheck.visualQc.finalIssues, [extra]);
  assert.equal(recheck.selected, first);
});

test("仅高风险镜头或适配图进入自动核对候选池", () => {
  for (const promptDraft of ["双设备接线", "双设备连线", "正面和背面的端口", "将收纳态插脚展开", "跨面接口", "手持遮挡侧面", "前后两侧端口"]) {
    assert.ok(isHighRiskVisualAuditTarget({ categoryCode: "lifestyle_use", promptDraft }), promptDraft);
  }
  assert.ok(isHighRiskVisualAuditTarget({ categoryCode: "compatibility_application" }));
  assert.ok(isHighRiskVisualAuditTarget({ categoryCode: "material_detail" }, {
    imageRoles: [], structuralAnchors: [{ text: "充电线连接手机" }],
  }));
  for (const promptDraft of ["接口在背面", "白底展示折叠收纳结构", "单根电源线", "卧室特写"]) {
    assert.equal(isHighRiskVisualAuditTarget({ categoryCode: "feature_benefit", promptDraft }), false);
  }
});
