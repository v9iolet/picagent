export const VIRAL_TYPES = {
  ugc: { name: "UGC 种草测评", description: "第一人称上手体验与口语化分享。" },
  short_drama: { name: "带货短剧", description: "以戏剧冲突开场，让商品推动剧情转折。" },
  demo: { name: "产品演示", description: "以多角度特写和动态实测呈现效果。" },
  talking: { name: "口播带货", description: "达人面对镜头讲解痛点、卖点与行动号召。" },
  tvc: { name: "品牌广告 TVC", description: "用影棚布光和电影感运镜表现材质与品牌调性。" },
  painpoint: { name: "痛点解决", description: "先展现使用困境，再演示商品如何解决。" },
  unboxing: { name: "开箱测评", description: "第一视角展示拆箱、配件与初次使用体验。" },
  reaction: { name: "反应围观", description: "通过第三方现场反应呈现产品吸引力。" },
} as const;

export const VIRAL_SHORT_DRAMA_TYPES = {
  ceo_drama: { parent: "short_drama", name: "霸总反转", description: "以身份反转推动商品登场。" },
  family_drama: { parent: "short_drama", name: "家庭冲突", description: "让商品化解家庭成员间的矛盾。" },
  time_travel_drama: { parent: "short_drama", name: "穿越反差", description: "用时代错位展现商品带来的变化。" },
  period_drama: { parent: "short_drama", name: "古风剧场", description: "在古风情境中让商品推动故事。" },
  animation_drama: { parent: "short_drama", name: "动画卡通", description: "通过动画角色的动作演绎使用场景。" },
  modern_drama: { parent: "short_drama", name: "现代都市", description: "在都市生活情节中演示商品。" },
} as const;

export type ViralLeafType = Exclude<keyof typeof VIRAL_TYPES, "short_drama"> | keyof typeof VIRAL_SHORT_DRAMA_TYPES;
export function isViralLeafType(code: string): code is ViralLeafType {
  return code !== "short_drama" && (Object.prototype.hasOwnProperty.call(VIRAL_TYPES, code) || Object.prototype.hasOwnProperty.call(VIRAL_SHORT_DRAMA_TYPES, code));
}

export const VIRAL_MARKETS = {
  north_america: "北美", europe: "欧洲", china: "中国", japan: "日本", korea: "韩国",
  southeast_asia: "东南亚", indonesia: "印尼", brazil: "巴西", mexico: "墨西哥", global_other: "全球/其他",
} as const;
export const VIRAL_LANGUAGES = {
  "zh-Hans": "中文", en: "英语", ja: "日语", ko: "韩语", es: "西班牙语", "pt-BR": "葡萄牙语",
  th: "泰语", ms: "马来语", fil: "菲律宾语", id: "印尼语", pure_music: "纯音乐无口播",
} as const;
export const VIRAL_MARKET_DEFAULT_LANGUAGE = {
  north_america: "en", europe: "en", china: "zh-Hans", japan: "ja", korea: "ko",
  southeast_asia: "en", indonesia: "id", brazil: "pt-BR", mexico: "es", global_other: "en",
} as const satisfies Record<keyof typeof VIRAL_MARKETS, keyof typeof VIRAL_LANGUAGES>;

export const VIRAL_PLATFORM_RATIOS = {
  "douyin-9:16": "抖音", "tiktok_reels-9:16": "TikTok/Reels", "xiaohongshu-9:16": "小红书",
  "taobao-1:1": "淘宝主图视频", "youtube-16:9": "YouTube", "amazon-16:9": "Amazon",
} as const;

export function parseViralPlatformRatio(value: string) {
  if (!Object.prototype.hasOwnProperty.call(VIRAL_PLATFORM_RATIOS, value)) return null;
  const [platform, aspectRatio] = value.split("-");
  return { platform, aspectRatio };
}

export const VIRAL_HOOK_CATEGORIES = {
  sensory_impact: "视觉冲击", painpoint_strike: "痛点直击", suspense_reveal: "悬念揭示",
  talking_hook: "情绪口播", scene_transition: "转场卡点", product_closeup: "质感特写",
} as const;
export const VIRAL_CREATOR_ATTRIBUTES = {
  gender: { female: "女", male: "男", any: "不限" },
  ethnicity: { east_asian: "东亚", white_western: "欧美白人", latino: "拉丁裔", black: "黑人", middle_eastern: "中东", south_asian: "南亚", mixed: "混血" },
  age: { teen: "青少年", young_adult: "青年", middle_aged: "中年", mature: "熟龄" },
  bodyType: { slim: "纤瘦", standard: "标准", athletic: "健美", curvy: "丰满" },
} as const;

export interface ViralVideoForm {
  productImageCount: number;
  productCardId?: string | null;
  sellingPoints: string;
  market: string;
  language: string;
  platformRatio: string;
  durationSeconds: number;
  resolution: string;
  creationMode: "viral_type" | "custom_script";
  viralTypes?: Record<string, number>;
  customScript?: string;
  customScriptCount?: number;
}

export const VIRAL_DURATION_PRESETS = [5, 8, 10, 15] as const;

interface VideoOptions {
  durations: readonly number[];
  resolutions: readonly string[];
  aspectRatios: readonly string[];
}

function inCountRange(n: unknown, min: number): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= min && n <= 5;
}

export function validateViralVideoForm(form: ViralVideoForm, options: VideoOptions): string[] {
  const errors: string[] = [];
  if (!inCountRange(form.productImageCount, 1)) errors.push("请上传 1–5 张商品原图");
  const hasProductCard = typeof form.productCardId === "string" && form.productCardId.trim().length > 0;
  if (typeof form.sellingPoints !== "string" || [...form.sellingPoints].length > 1000 ||
      (!hasProductCard && !form.sellingPoints.trim())) errors.push("请检查商品卖点，无商品卡时必填，最多 1000 字");
  if (!Object.prototype.hasOwnProperty.call(VIRAL_MARKETS, form.market)) errors.push("请选择目标市场");
  if (!Object.prototype.hasOwnProperty.call(VIRAL_LANGUAGES, form.language)) errors.push("请选择视频语言");
  const preset = parseViralPlatformRatio(form.platformRatio);
  if (!preset || !options.aspectRatios.includes(preset.aspectRatio)) errors.push("请选择模型支持的平台比例");
  const { durationSeconds } = form;
  if (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 30 || !options.durations.includes(durationSeconds)) {
    errors.push("请选择模型支持的时长");
  }
  if (!options.resolutions.includes(form.resolution)) errors.push("请选择模型支持的分辨率");
  if (form.creationMode === "viral_type") {
    const counts = Object.entries(form.viralTypes ?? {});
    if (counts.some(([key, n]) => !isViralLeafType(key) || !inCountRange(n, 0)) ||
        !inCountRange(counts.reduce((sum, [, n]) => sum + n, 0), 1)) errors.push("请按具体视频类型选择，共 1–5 条");
  } else if (form.creationMode === "custom_script") {
    if (typeof form.customScript !== "string" || !form.customScript.trim() || [...form.customScript].length > 2000) errors.push("自定义脚本须填写 1–2000 字");
    if (!inCountRange(form.customScriptCount, 1)) errors.push("生成条数须为 1–5 条");
  } else errors.push("请选择创作模式");
  return errors;
}
