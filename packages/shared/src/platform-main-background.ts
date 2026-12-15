const international = {
  targetMarket: "美国", outputLanguage: "英文",
  defaultCounts: { main: 1, selling_points: 3, lifestyle: 2, other: 1 },
};
const domestic = {
  targetMarket: "中国", outputLanguage: "中文",
  defaultCounts: { main: 0, selling_points: 3, lifestyle: 2, other: 2 },
};
const southeastAsia = { ...international, targetMarket: "泰国", outputLanguage: "泰语" };

export const SUITE_PLATFORM_DEFAULTS: Readonly<Record<string, typeof international>> = {
  amazon: international, walmart: international, tiktok_shop: international, ebay: international,
  etsy: international, shopee: southeastAsia, lazada: southeastAsia, aliexpress: international,
  temu: international, shopify: international, taobao: domestic, jd: domestic, pinduoduo: domestic,
  "1688": domestic, douyin: domestic, xiaohongshu: domestic,
};

export const SUITE_MARKET_LANGUAGES: Readonly<Record<string, string>> = {
  美国: "英文", 中国: "中文", 英国: "英文", 德国: "德语", 法国: "法语", 日本: "日语", 泰国: "泰语",
};

export function suitePlatformDefaults(code: string) {
  return Object.hasOwn(SUITE_PLATFORM_DEFAULTS, code) ? SUITE_PLATFORM_DEFAULTS[code] : undefined;
}

type PlatformBackground = { marketScope?: string; mainImageBackground?: string };

export const PURE_WHITE_MAIN_IMAGE_REQUIREMENTS =
  "主图必须使用纯白背景（RGB 255,255,255），商品主体完整清晰，不得添加文字、Logo、水印、边框或装饰。";

export function requiresPureWhiteMainImage(platform?: PlatformBackground | null) {
  return platform?.marketScope === "overseas" || platform?.mainImageBackground === "pure_white_required";
}
