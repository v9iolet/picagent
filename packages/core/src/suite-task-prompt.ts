import { isProductImageRole } from "./product-image-role.js";
import { textOverlayMode, type TextOverlayMode } from "@picagent/shared/suite-categories";
import { suiteVisualSnapshot } from "./services/suite-domain-rules.js";
import { createHash } from "node:crypto";
import { PURE_WHITE_MAIN_IMAGE_REQUIREMENTS } from "@picagent/shared/platform-main-background";
import type { CategoryPromptItem, CategoryPromptRequest, PlanItem, PlanSnapshot, ProductTopology } from "./types.js";

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, stableValue(item)]));
}

export function stableJson(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

export function promptSha256(prompt: string): string {
  return createHash("sha256").update(prompt).digest("hex");
}

function styleText(styleCard: Record<string, unknown>): string {
  if (typeof styleCard.promptPrefix === "string" && styleCard.promptPrefix.trim()) return styleCard.promptPrefix.trim();
  return Object.entries(styleCard).length ? stableJson(styleCard) : "未提供额外风格卡";
}

const STRUCTURED_PROMPT_SECTION_RE = /^(系统安全约束|平台约束|商品事实约束|全局风格卡|当前类别提示词|单卡人工补充)：(.*)$/;

function summarizeHumanSupplement(raw: string, textContent: CategoryPromptItem["textContent"], maxChars = 160): string {
  const texts = [...new Set(textContent.map((entry) => entry.text.trim()).filter(Boolean))];
  if (texts.length > 0) return `本卡确认文案：${texts.join("；")}`;
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const compact = [...new Set(lines)].join("；");
  if (!compact) return "";
  return compact.length > maxChars ? `${compact.slice(0, maxChars - 1)}…` : compact;
}

export const MAX_SUITE_REFERENCE_IMAGES = 3;
const SUITE_ROLE_LABEL = "参考图角色说明：";

export const CABLE_PATTERN = /线材|电源线|充电线|数据线|连接线|自带线|出线口|线缆|接线|电缆|(?:usb|type-c)\s*线|cable|power cord/i;
export const MULTI_DEVICE_PATTERN = /跨设备|多端连接|双端连接|两端连接|双设备|连接(?:手机|平板|电脑|笔记本|外部设备)|connect(?:s|ed|ing)? to (?:a )?(?:phone|laptop|device)/i;

export function resolveSuiteProductImageLimit(
  categoryCode: string | null | undefined,
  options: { productTopology?: ProductTopology; prompt?: string; sellingPointLayoutId?: string } = {},
): number {
  const singleHero = categoryCode === "feature_benefit" && (
    options.sellingPointLayoutId === "hero_color_block" ||
    /hero_color_block|居中撞色大标题|单主体.{0,12}撞色|撞色.{0,12}单主体|single (?:subject|hero).{0,30}color.block/i.test(options.prompt ?? "")
  );
  if (categoryCode === "main" || singleHero) return 1;
  if (categoryCode === "material_detail") return 2;
  const connected = options.productTopology?.structuralAnchors.some(anchor => {
    const text = typeof anchor === "string" ? anchor : anchor.text;
    return CABLE_PATTERN.test(text) || MULTI_DEVICE_PATTERN.test(text);
  });
  return categoryCode === "compatibility_application" || connected ? MAX_SUITE_REFERENCE_IMAGES : 2;
}

export function buildSuiteMultiImageRolePrefix(
  roles: readonly string[], options: { categoryCode?: string | null; prompt?: string } = {},
): string {
  const products = roles.flatMap((role, i) => isProductImageRole(role) ? [i + 1] : []);
  if (!products.length || roles.length <= 1) return "";
  const primary = roles.indexOf("product_primary") + 1 || products[0];
  const others = products.filter(index => index !== primary);
  const detail = options.categoryCode === "material_detail";
  const base = detail ? "目标细节与材质基准" : "商品主展示视角与主体基准";
  const prefix = `${SUITE_ROLE_LABEL}第${primary}张图为${base}`;
  const guide = roles.at(-1) === "layout_reference"
    ? `第${roles.length}张图（最后一张）仅约束画面分区与留白位置，不提供商品依据，严禁照抄线框、方框边框或占位符。` : "";
  if (!others.length) return `${prefix}，仅此图提供商品外观依据。${guide}`;
  const indices = others.length === 2 && others[1] === others[0] + 1 ? others.join("–") : others.join("、");
  const panels = detail || /拼图|拼格|多格|[二三四九]宫格|分屏|放大窗|放大框|放大镜|圆形视窗|局部放大|局部细节|局部特写|collage|multi.panel|inset|grid/i.test(options.prompt ?? "");
  const count = panels ? "局部放大窗或分格仅展示同一商品的不同细节" :
    ["appearance_angles", "variant_bundle", "included_items", "comparison"].includes(options.categoryCode ?? "")
      ? "商品数量和视角遵循本卡构图" : "整张图只生成一件该商品";
  return `${prefix}，第${indices}张图仅作同一商品的结构补充参考；${count}，不得复制辅助图的拍摄朝向或背景。${guide}`;
}

export function stripSuiteMultiImageRolePrefix(prompt: string): string {
  const whiteLine = `${PURE_WHITE_MAIN_IMAGE_REQUIREMENTS}\n`;
  const offset = prompt.startsWith(whiteLine) ? whiteLine.length : 0;
  if (!prompt.startsWith(SUITE_ROLE_LABEL, offset)) return prompt;
  const end = prompt.indexOf("\n", offset);
  return prompt.slice(0, offset) + (end === -1 ? "" : prompt.slice(end + 1));
}

/** Extracts a concise, positive image-generation prompt from a frozen audit finalPrompt. */
export function buildProviderImagePrompt(
  finalPrompt: string,
  options?: { categoryCode?: string | null; pureWhiteMain?: boolean; inputRoles?: readonly string[] },
): string {
  const body = providerPromptBody(finalPrompt, options);
  if (!body || !options?.inputRoles || body.includes(SUITE_ROLE_LABEL)) return body;
  const prefix = buildSuiteMultiImageRolePrefix(options.inputRoles, { categoryCode: options.categoryCode, prompt: body });
  if (!prefix) return body;
  if (body.startsWith(PURE_WHITE_MAIN_IMAGE_REQUIREMENTS)) {
    return [PURE_WHITE_MAIN_IMAGE_REQUIREMENTS, prefix, body.slice(PURE_WHITE_MAIN_IMAGE_REQUIREMENTS.length).trimStart()].filter(Boolean).join("\n");
  }
  return `${prefix}\n${body}`;
}

function providerPromptBody(
  finalPrompt: string,
  options?: { categoryCode?: string | null; pureWhiteMain?: boolean },
): string {
  const normalized = finalPrompt.replace(/\r\n/g, "\n").trim();
  if (!normalized) return "";

  const lines = normalized.split("\n");
  const hasStructuredSection = lines.some((line) => STRUCTURED_PROMPT_SECTION_RE.test(line.trimStart()));
  const isPureWhiteMain =
    options?.pureWhiteMain === true ||
    (options?.pureWhiteMain !== false &&
      options?.categoryCode === "main" &&
      normalized.includes(PURE_WHITE_MAIN_IMAGE_REQUIREMENTS));

  if (!hasStructuredSection) {
    return isPureWhiteMain && !normalized.includes(PURE_WHITE_MAIN_IMAGE_REQUIREMENTS)
      ? `${PURE_WHITE_MAIN_IMAGE_REQUIREMENTS}\n${normalized}`
      : normalized;
  }

  const hasCategorySection = lines.some((line) => /^\s*当前类别提示词：/.test(line));
  const sections: Array<{ label: string | null; lines: string[] }> = [];
  let current: { label: string | null; lines: string[] } | null = null;
  for (const rawLine of lines) {
    const match = rawLine.trimStart().match(STRUCTURED_PROMPT_SECTION_RE);
    if (match) {
      current = { label: match[1], lines: match[2].trim() ? [match[2].trim()] : [] };
      sections.push(current);
    } else if (current) {
      // A style-overridden freehand prompt puts plain text directly after "全局风格卡：..." without "当前类别提示词：".
      if (current.label === "全局风格卡" && !hasCategorySection && rawLine.trim()) {
        current = { label: null, lines: [rawLine.trim()] };
        sections.push(current);
      } else if (rawLine.trim()) {
        current.lines.push(rawLine.trim());
      }
    } else if (rawLine.trim()) {
      current = { label: null, lines: [rawLine.trim()] };
      sections.push(current);
    }
  }

  const output: string[] = [];
  if (isPureWhiteMain) {
    output.push(PURE_WHITE_MAIN_IMAGE_REQUIREMENTS);
  }
  for (const section of sections) {
    const body = section.lines.join("\n").trim();
    if (!body) continue;
    switch (section.label) {
      case "系统安全约束":
      case "平台约束":
      case "商品事实约束":
        break;
      case "全局风格卡":
        if (body !== "未提供额外风格卡") output.push(`全局风格卡：${body}`);
        break;
      case "当前类别提示词":
        output.push(body);
        break;
      case "单卡人工补充":
        if (body !== "无") output.push(`单卡人工补充：${body}`);
        break;
      default:
        output.push(body);
        break;
    }
  }
  return output.join("\n").trim() || normalized;
}

/** The order here is part of the image-generation contract. */
export function composeSuiteTaskPrompt(input: {
  globalStyleCard?: Record<string, unknown>;
  categoryPrompt: string;
  platformConstraints?: string;
  factConstraints?: string;
  manualAddition?: string;
}): string {
  const platform = input.platformConstraints?.trim() || "遵守目标平台的图片、文字和商品展示规则。";
  const facts = input.factConstraints?.trim() || "只呈现已确认的商品事实；不得编造尺寸、材质、配件、兼容关系、功效或卖点。";
  const manual = input.manualAddition?.trim() || "无";
  return [
    "系统安全约束：不得生成违法、危险或误导性内容。",
    `平台约束：${platform}`,
    `商品事实约束：${facts}`,
    `全局风格卡：${styleText(input.globalStyleCard ?? {})}`,
    `当前类别提示词：${input.categoryPrompt.trim()}`,
    `单卡人工补充：${manual}`,
  ].join("\n");
}

function expectedCategories(snapshot: PlanSnapshot): Array<{ code: string; count: number }> {
  if (!snapshot.structure) return [];
  const result: Array<{ code: string; count: number }> = [];
  const mainCount = "mainAllocation" in snapshot.structure ? snapshot.structure.mainAllocation.count : snapshot.structure.mainImageCount;
  if (mainCount > 0) result.push({ code: "main", count: mainCount });
  for (const raw of snapshot.structure.categoryAllocations) {
    const row = raw as Record<string, unknown>;
    const count = Number(row.count);
    if (typeof row.category === "string" && Number.isInteger(count) && count > 0) result.push({ code: row.category, count });
  }
  return result;
}

function requestItems(request: CategoryPromptRequest): CategoryPromptItem[] {
  return request.status === "succeeded" && request.items.length === request.requestedCount ? request.items : [];
}

function stablePlanItemId(planSnapshotId: string, categoryCode: string, stableId: string): string {
  const hex = createHash("sha256").update(`${planSnapshotId}:${categoryCode}:${stableId}`).digest("hex").slice(0, 32).split("");
  hex[12] = "5";
  hex[16] = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8).join("")}-${hex.slice(8, 12).join("")}-${hex.slice(12, 16).join("")}-${hex.slice(16, 20).join("")}-${hex.slice(20).join("")}`;
}

function itemKey(item: PlanItem): string {
  return item.id || `${item.categoryCode ?? item.imageType}:${item.title}:${item.purpose}`;
}

const headlineCategories = new Set(["feature_benefit", "material_detail", "lifestyle_use"]);
const extraOverlay = /副标(?:题)?|角标|参数[栏框]|卖点胶囊|\b(?:subtitles?|subheadings?|badges?|spec(?:ification)?s? bars?|selling[- ]point (?:pills?|capsules?))\b/iu;
const iconDirection = /(?:排版|加上|添加|加入|渲染|绘制|展示|放置|标注|印上|配以|搭配|摆放|设置).{0,12}图标|图标\s*[:：“"]|\b(?:add|render|place|include|draw)\b.{0,30}\bicons?\b/iu;
const overlayDirection = /(?:排版|加上|添加|渲染|绘制|展示|写上|放置|标注|印上).{0,8}(?:标题|文案)|(?:主标题|上图文案)\s*[:：“"]|\b(?:add|render|place|include)\b.{0,30}\b(?:title|headline|text)\b/iu;

// Keep the saved category response and the eventual task consistent, even on older templates.
export function applyTextOverlay(item: CategoryPromptItem, mode: TextOverlayMode): CategoryPromptItem {
  const minimal = mode === "minimal" && headlineCategories.has(item.category);
  if (mode !== "none" && !minimal) return item;
  const title = minimal ? item.textContent[0] : undefined;
  const headline = title?.text.split(/[\r\n。！？!?]|\.\s/u)[0].trim();
  const textContent = title && headline ? [{ ...title, text: headline }] : [];
  // Discard explicit typesetting directions for rejected copy, retaining the product description.
  const rejected = item.textContent.map(line => line.text.trim()).filter(text => text && text !== headline);
  const prompt = item.prompt.split(/(?<=[。；;，,\n])|(?<=\.)(?=\s)/u).filter(sentence => {
    const direction = headline ? sentence.replaceAll(headline, "") : sentence;
    if (extraOverlay.test(direction) || iconDirection.test(direction)) return false;
    if (rejected.some(text => (headline?.includes(text) ? direction : sentence).includes(text))) return false;
    return !!headline || !overlayDirection.test(sentence);
  }).join("").trim() || "以商品实拍原图为依据，按当前类别构图，保持商品外观与印刷内容。";
  return { ...item, prompt, textContent, allowsTextOverlay: textContent.length ? "yes" : "no" };
}

/** Converts every currently successful category output into immutable plan items. */
export function materializeCategoryPlanItems(snapshot: PlanSnapshot, requests: CategoryPromptRequest[]): PlanItem[] | null {
  if (snapshot.phase !== "structure_plan" || snapshot.confirmationStatus !== "confirmed" || !snapshot.structure) return null;
  if ("status" in snapshot.structure ? snapshot.structure.status !== "READY_FOR_REVIEW" : !snapshot.structure.canProceed) return null;
  const byCategory = new Map<string, CategoryPromptRequest>();
  for (const request of requests) if (requestItems(request).length) byCategory.set(request.categoryCode, request);
  const expected = expectedCategories(snapshot);
  if (!expected.length) return null;

  const style = snapshot.structure.globalStyleCard;
  const visuals = suiteVisualSnapshot(snapshot.structure);
  const mode = textOverlayMode(snapshot.dynamicInput.text_overlay_mode ?? snapshot.humanInput?.textOverlayMode);
  const platform = typeof snapshot.dynamicInput.platform_text_rule === "string"
    ? snapshot.dynamicInput.platform_text_rule
    : typeof snapshot.dynamicInput.text_strategy === "string" ? snapshot.dynamicInput.text_strategy : undefined;
  const factsById = new Map(snapshot.chunks.map((chunk) => [chunk.sourceChunkId, chunk]));
  const rawSupplement = typeof snapshot.dynamicInput.human_supplement === "string"
    ? snapshot.dynamicInput.human_supplement.trim()
    : "";
  const rawEmphasis = typeof snapshot.dynamicInput.emphasis_requirements === "string"
    ? snapshot.dynamicInput.emphasis_requirements.trim()
    : "";
  const humanSupplement = !rawSupplement
    ? rawEmphasis
    : !rawEmphasis || rawSupplement === rawEmphasis || rawSupplement.endsWith(`【本次补充说明】\n${rawEmphasis}`)
      ? rawSupplement
      : `${rawSupplement}\n${rawEmphasis}`;
  const items: PlanItem[] = [...snapshot.items];
  const existingKeys = new Set(items.map(itemKey));
  for (const { code } of expected) {
    const request = byCategory.get(code);
    if (!request || request.requestedCount !== expected.find((entry) => entry.code === code)?.count) continue;
    for (const raw of requestItems(request)) {
      const output = applyTextOverlay(raw, mode);
      const id = stablePlanItemId(request.planSnapshotId, code, output.stableId);
      const key = id;
      if (existingKeys.has(key)) continue;
      const factParts: string[] = [];
      const seenFactParts = new Set<string>();
      for (const ref of output.factRefs) {
        const text = ref === "human_supplement"
          ? summarizeHumanSupplement(
            humanSupplement,
            code !== "main" && output.allowsTextOverlay !== "no" ? output.textContent : [],
          )
          : (factsById.get(ref)?.content ?? "").trim();
        if (text && !seenFactParts.has(text)) {
          seenFactParts.add(text);
          factParts.push(text);
        }
      }
      const factText = factParts.join("\n");
      let categoryPrompt = output.prompt.trim();
      if (mode === "none") categoryPrompt += "\n全套禁止添加营销文字、标题、角标、参数与图标，保留商品及包装本体真实印刷字。此规则优先于风格与版式。";
      if (mode === "minimal" && headlineCategories.has(code)) {
        categoryPrompt += output.textContent.length
          ? "\n只排一句简短主标题，不加副标、图标、角标或多行参数。"
          : "\n无已确认标题，不加营销文字或图标。";
      }
      if (code !== "main" && output.allowsTextOverlay !== "no" && output.textContent.length > 0) {
        const missingOverlayTexts = [...new Set(
          output.textContent
            .map((entry) => entry.text.trim())
            .filter((text) => text.length > 0 && !categoryPrompt.includes(text)),
        )];
        if (missingOverlayTexts.length > 0) {
          const quoted = missingOverlayTexts.map((text) => `"${text}"`).join("、");
          categoryPrompt = `${categoryPrompt}\n上图渲染文案（准确呈现）：${quoted}`;
        }
      }
      const pureWhiteMain = code === "main" && snapshot.requestSummary.useOriginalImages === true &&
        snapshot.dynamicInput.main_image_background === "pure_white_required";
      const platformConstraints = pureWhiteMain
        ? [PURE_WHITE_MAIN_IMAGE_REQUIREMENTS + "此要求优先于风格与场景要求。", platform].filter(Boolean).join(" ")
        : platform;
      const palette = visuals.stylePalette;
      const styleSpec = visuals.styleSpec;
      const styleDetails = palette && !(code === "main" && snapshot.dynamicInput.main_image_background === "pure_white_required")
        ? [
            `非商品区域主色 ${palette.primary}、辅色 ${palette.secondary}、底色 ${palette.background}`,
            palette.accent && `强调色 ${palette.accent}`, styleSpec?.lightingDirection,
            output.allowsTextOverlay !== "no" && palette.typographyTone,
            mode === "standard" && output.allowsTextOverlay !== "no" && styleSpec && `图标采用${styleSpec.iconStroke}`,
          ].filter(Boolean).join("，")
        : "";
      const globalStyleCard = styleDetails ? { promptPrefix: `${styleText(style).replace(/[。！？.!?]+$/u, "")}。设计参考（色号不上图）：${styleDetails}` } : style;
      const prompt = composeSuiteTaskPrompt({ globalStyleCard, categoryPrompt, platformConstraints, factConstraints: factText || undefined });
      const { sellingPointLayoutId, sellingPointLayoutVersion } = output;
      const binding = sellingPointLayoutId && sellingPointLayoutVersion
        ? { sellingPointLayoutId, sellingPointLayoutVersion } : {};
      items.push({
        ...binding,
        id, ordinal: items.length + 1, imageType: code === "main" ? "main" : "detail", title: output.title, purpose: output.purpose,
        categoryTemplateVersionId: request.templateVersionId, categoryRequestId: request.id,
        prompt, categoryCode: code, referenceImageIds: output.referenceImageIds, factRefs: output.factRefs, allowsTextOverlay: output.allowsTextOverlay,
        textContent: output.textContent, aspectRatio: output.aspectRatio, globalStyleCard: style,
        // Plan items persist these values in suggested_params_json. Null leaves quality to the channel
        // instead of inheriting the legacy medium default from the task repositories.
        suggestedParams: {
          quality: null, ...output.suggestedParams, ...visuals, ...binding, textOverlayMode: mode,
          categoryTemplateVersionId: request.templateVersionId, categoryRequestId: request.id,
        },
        promptSha256: promptSha256(prompt),
      });
    }
  }
  return items.length ? items : null;
}
