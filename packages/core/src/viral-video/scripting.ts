import type { ViralLeafType, ViralVideoForm } from "@picagent/shared/viral-video";
import { isViralLeafType } from "@picagent/shared/viral-video";
import { formatProductCardFacts, type ProductCardSnapshot } from "@picagent/shared/product-card";
import type { PromptTemplateRuntime } from "../prompt-library.js";
import { asRecord } from "../api-response.js";

type ScriptType = ViralLeafType | "custom_script";
type Template = Pick<PromptTemplateRuntime, "code" | "body" | "userPromptTemplate">;
const maxVideoPromptLength = 4000;
const hookReference = "\nUse only the opening action rhythm and camera technique from {{VIDEO_1}}.";

export function hasHookVideoReference(videoPrompt: string) {
  // The video protocol also accepts the two model-specific spellings.
  return /\{\{VIDEO_0*1\}\}|<Video 0*1>|(?<![A-Za-z0-9._%+-])@Video0*1(?!\d)/.test(videoPrompt);
}

export function appendHookVideoReference(videoPrompt: string) {
  let overflow = [...videoPrompt].length + hookReference.length - maxVideoPromptLength;
  if (overflow <= 0) return videoPrompt + hookReference;

  // Trim only generated prose, keeping media slots intact for rendering and retries.
  const parts = videoPrompt.split(/(\{\{(?:IMAGE|VIDEO)_-?\d+\}\}|<(?:Picture|Video) -?\d+>|(?<![A-Za-z0-9._%+-])@(?:Image|Video)-?\d+)/);
  for (let i = parts.length - 1; i >= 0 && overflow > 0; i -= 2) {
    const chars = [...parts[i]];
    if (!chars.length) continue;
    // Keep a separator between slots and after truncated prose so @ImageN stays renderable.
    const beforeSlot = i < parts.length - 1;
    const keep = Math.max(beforeSlot && i > 0 ? 1 : 0, chars.length - overflow);
    if (beforeSlot && keep > 0) chars[keep - 1] = " ";
    parts[i] = chars.slice(0, keep).join("");
    overflow -= chars.length - keep;
  }
  if (overflow > 0) throw new Error("INVALID_VIRAL_SCRIPT_PLAN");
  return parts.join("").trimEnd() + hookReference;
}

export function renderViralPrompt(text: string, fields: Record<string, string>) {
  return text.replace(/\{\{(\w+)\}\}/g, (token, key: string) => Object.hasOwn(fields, key) ? fields[key] : token);
}

export interface ViralScriptInput extends ViralVideoForm {
  needPostCopy: boolean;
  productCardSnapshot?: ProductCardSnapshot | null;
  creator?: { profileSummary: string } | null;
  hook?: { name: string; intro: string; hasVideo?: boolean } | null;
}

function requestedTypes(input: ViralVideoForm): ScriptType[] {
  const types: ScriptType[] = [];
  function add(type: ScriptType, count: number) {
    if (!Number.isInteger(count) || count < 0 || types.length + count > 5) throw new Error("INVALID_VIRAL_SCRIPT_SLOTS");
    for (let i = 0; i < count; i++) types.push(type);
  }
  if (input.creationMode === "custom_script") {
    if (!input.customScript?.trim()) throw new Error("INVALID_VIRAL_SCRIPT_SLOTS");
    add("custom_script", input.customScriptCount ?? 0);
  } else if (input.creationMode === "viral_type") {
    for (const [code, count] of Object.entries(input.viralTypes ?? {})) {
      if (!isViralLeafType(code)) throw new Error("INVALID_VIRAL_SCRIPT_SLOTS");
      add(code, count);
    }
  } else {
    throw new Error("INVALID_VIRAL_SCRIPT_SLOTS");
  }
  if (!types.length) throw new Error("INVALID_VIRAL_SCRIPT_SLOTS");
  return types;
}

export function assembleViralVideoScriptPrompt(template: Template, rules: Template[], input: ViralScriptInput) {
  const scriptTypes = requestedTypes(input);
  const { productImageCount, creator, hook } = input;
  if (!Number.isInteger(productImageCount) || productImageCount < 1 || productImageCount > 5) throw new Error("VIRAL_IMAGES_REQUIRED");
  const mediaSlots = Array.from({ length: productImageCount }, (_, i) =>
    "{{IMAGE_" + (i + 1) + "}} 商品图 " + (i + 1) + (i ? "（补充角度）" : "（主商品图）"));
  if (creator) mediaSlots.push("{{IMAGE_" + (productImageCount + 1) + "}} 出镜达人形象图：" + creator.profileSummary);
  if (hook?.hasVideo === false) mediaSlots.push("开头运镜手法参考：" + hook.name + "，" + hook.intro);
  else if (hook) mediaSlots.push("{{VIDEO_1}} 仅参考前 3 秒运镜与开场动作节奏：" + hook.name + "，" + hook.intro);

  const instructions: string[] = [];
  for (const type of new Set(scriptTypes)) {
    if (type === "custom_script") {
      instructions.push("保留自定义脚本的剧情主线，按所需条数设计变体，分别更换开场切入点、景别和台词句式。");
    } else {
      const rule = rules.find(item => item.code === "viral-video.rule." + type);
      if (!rule) throw new Error("PROMPT_TEMPLATE_NOT_FOUND");
      instructions.push(renderViralPrompt(rule.userPromptTemplate + "\n" + rule.body, { scriptType: type }));
    }
  }
  if (hook) {
    instructions.push([
      hook.hasVideo === false ? "本批钩子仅有文字说明，不得引用视频占位符。" : "每条 videoPrompt 都必须引用 {{VIDEO_1}}。",
      "开头只迁移钩子前 3 秒的动作节奏与镜头手法。商品外形以商品原图为准。",
      creator ? "人物沿用所选出镜达人。" : "",
      "不得带入钩子中的道具、人物或包装。",
    ].join(""));
  }
  if (input.language === "pure_music") instructions.push("本批纯音乐无口播，严禁台词。人物闭唇，以纯器乐 BGM 和环境音推进节奏。");
  const batch = {
    market: input.market, language: input.language, platformRatio: input.platformRatio, durationSeconds: input.durationSeconds,
    resolution: input.resolution, needPostCopy: input.needPostCopy,
    productCardFacts: input.productCardSnapshot ? formatProductCardFacts(input.productCardSnapshot) : undefined,
    sellingPoints: input.sellingPoints, customScript: input.creationMode === "custom_script" ? input.customScript : undefined,
  };
  const fields = { batch: JSON.stringify(batch), mediaSlots: mediaSlots.join("\n"), scriptTypes: JSON.stringify(scriptTypes) };
  return {
    systemPrompt: [renderViralPrompt(template.body, fields), ...instructions].join("\n\n"),
    userPrompt: renderViralPrompt(template.userPromptTemplate, fields),
    scriptTypes,
  };
}

export function parseViralVideoScriptPlan(raw: unknown, options: {
  scriptTypes: readonly ScriptType[];
  needPostCopy: boolean;
  productCardName?: string;
}) {
  function invalid(): never { throw new Error("INVALID_VIRAL_SCRIPT_PLAN"); }
  function nonempty(value: unknown) {
    if (typeof value !== "string" || !value.trim()) return invalid();
    return value.trim();
  }
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { return invalid(); }
  }
  const plan = asRecord(raw);
  if (plan.schemaVersion !== "viral-video-plan-v1" || !Array.isArray(plan.items) ||
      plan.items.length < 1 || plan.items.length > 5 || plan.items.length !== options.scriptTypes.length) return invalid();
  const items = plan.items.map((value: unknown, index: number) => {
    const item = asRecord(value);
    const scriptType = options.scriptTypes[index];
    if (item.scriptType !== scriptType || item.slotIndex !== index) return invalid();
    const videoPrompt = nonempty(item.videoPrompt);
    if ([...videoPrompt].length > maxVideoPromptLength) return invalid();
    let postCopy = null;
    if (options.needPostCopy) {
      const copy = asRecord(item.postCopy);
      if (!Array.isArray(copy.hashtags) || !copy.hashtags.length) return invalid();
      postCopy = { title: nonempty(copy.title), description: nonempty(copy.description), hashtags: copy.hashtags.map(nonempty) };
    }
    return { slotIndex: index, scriptType, title: nonempty(item.title), storyboardSummary: nonempty(item.storyboardSummary), videoPrompt, postCopy };
  });
  if (plan.batchTitle != null && typeof plan.batchTitle !== "string") return invalid();
  let title = plan.batchTitle?.trim() || options.productCardName?.trim();
  if (!title) {
    const now = new Date();
    const [month, day, hour, minute] = [now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes()]
      .map(value => String(value).padStart(2, "0"));
    title = `爆款视频 · ${month}-${day} ${hour}:${minute}`;
  }
  return { schemaVersion: "viral-video-plan-v1" as const, batchTitle: [...title].slice(0, 24).join(""), items };
}
