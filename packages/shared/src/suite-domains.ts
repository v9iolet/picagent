import type { StylePalette, VisualStyleSpec } from "./visual-styles.js";

export const SUITE_DOMAINS = [
  { code: "electronics", name: "3C数码" },
  { code: "beauty", name: "美妆个护" },
  { code: "apparel", name: "服饰鞋包" },
  { code: "food", name: "食品饮料" },
  { code: "furniture", name: "家具家装" },
  { code: "household", name: "百货杯壶" },
  { code: "seafood", name: "生鲜海产" },
] as const;

export const SUITE_DOMAIN_OPTIONS = [{ code: "auto", name: "自动识别" }, ...SUITE_DOMAINS] as const;
export type SuiteDomainCode = (typeof SUITE_DOMAINS)[number]["code"];
export type ProductDomain = (typeof SUITE_DOMAIN_OPTIONS)[number]["code"];

export interface DetectedDomain {
  code: SuiteDomainCode | "general";
  confidence: number;
  reason: string;
}

// Existing structure plans may predate any of these fields.
export interface SuiteVisualSnapshot {
  detectedDomain?: DetectedDomain;
  domainCode?: SuiteDomainCode | "general";
  domainRuleVersionId?: string | null;
  stylePalette?: StylePalette;
  styleSpec?: VisualStyleSpec;
}

export function isSuiteDomain(code: unknown): code is SuiteDomainCode {
  return SUITE_DOMAINS.some(domain => domain.code === code);
}
