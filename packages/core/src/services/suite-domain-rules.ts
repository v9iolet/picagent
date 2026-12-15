import { isSuiteDomain, type DetectedDomain, type SuiteDomainCode } from "@picagent/shared/suite-domains";
import { resolveVisualStyle, type StylePalette, type VisualStyleSpec } from "@picagent/shared/visual-styles";
import { asRecord } from "../api-response.js";
import type { PlanStructure, PromptRepository, StructurePlanV2 } from "../types.js";

export function normalizeDetectedDomain(value: unknown): DetectedDomain | undefined {
  const { code, confidence, reason } = asRecord(value);
  if ((!isSuiteDomain(code) && code !== "general") || typeof confidence !== "number" ||
      !Number.isFinite(confidence) || confidence < 0 || confidence > 1 ||
      typeof reason !== "string" || !reason.trim()) return;
  return { code, confidence, reason: reason.trim() };
}

export function resolveSuiteDomain(productDomain: unknown, detected?: DetectedDomain): SuiteDomainCode | "general" {
  if (isSuiteDomain(productDomain)) return productDomain;
  return detected && detected.confidence >= 0.7 && detected.confidence <= 1 && isSuiteDomain(detected.code)
    ? detected.code : "general";
}

export async function resolveSuiteDomainRule(
  prompts: Pick<PromptRepository, "listPublished" | "getPublishedVersion">,
  domainCode: SuiteDomainCode | "general",
) {
  if (domainCode === "general") return null;
  const published = await prompts.listPublished("suite_domain_rule");
  const match = published.find(item => item.applicability?.domainCode === domainCode && item.code === `suite.domain.${domainCode}`);
  return match ? prompts.getPublishedVersion(match.templateVersionId, "suite_domain_rule") : null;
}

function hex(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

export function normalizeStylePalette(value: unknown): StylePalette | undefined {
  const { primary, secondary, background, accent, typographyTone } = asRecord(value);
  if (!hex(primary) || !hex(secondary) || !hex(background)) return;
  return {
    primary, secondary, background,
    ...(hex(accent) && { accent }),
    ...(typeof typographyTone === "string" && typographyTone.trim() && typographyTone.length <= 60 &&
      { typographyTone: typographyTone.trim().replace(/\s+/g, " ") }),
  };
}

export function resolveStylePalette(style: VisualStyleSpec, palette?: StylePalette): StylePalette {
  const [primary, secondary, background] = style.palette;
  return { primary, secondary, background, typographyTone: style.typographyTone, ...palette };
}

// Resolve once per structure. The private request summary holds the text used on category retries.
export async function freezeSuiteVisuals(
  prompts: PromptRepository, draft: StructurePlanV2, dynamicInput: Record<string, unknown>, humanInput: Record<string, unknown>,
) {
  const domainCode = resolveSuiteDomain(dynamicInput.product_domain ?? humanInput.productDomain, draft.detectedDomain);
  const rule = await resolveSuiteDomainRule(prompts, domainCode);
  const styleSpec = resolveVisualStyle(humanInput.visualStyleId ?? dynamicInput.visual_style);
  const stylePalette = resolveStylePalette(styleSpec, draft.stylePalette);
  return {
    structure: { ...draft, domainCode, domainRuleVersionId: rule?.templateVersionId ?? null, stylePalette, styleSpec },
    ...(rule && { domainVisualRules: rule.body }),
  };
}

export function suiteVisualSnapshot(structure?: PlanStructure) {
  if (!structure || !("mainAllocation" in structure)) return {};
  const { domainCode, domainRuleVersionId, stylePalette, styleSpec } = structure;
  return {
    ...(domainCode && { domainCode, domainRuleVersionId: domainRuleVersionId ?? null }),
    ...(stylePalette && { stylePalette }),
    ...(styleSpec && { styleSpec }),
  };
}
