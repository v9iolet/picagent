import { SUITE_CATEGORY_GROUPS } from "./suite-categories.js";

export const VISUAL_STYLES = [
  { id: "auto", name: "AI 智能匹配", promptDirective: "根据商品品类、目标市场与平台，安排富有节奏感的商业视觉风格。" },
  { id: "minimal_luxury", name: "极简高级商业", promptDirective: "采用高质感材质微距、建筑感几何置景、克制的光影对比与高端杂志排版。" },
  { id: "dark_tech", name: "暗调科技光影", promptDirective: "采用深色质感背景、冷暖轮廓光和高对比科技构图，突出有依据的参数。" },
  { id: "natural_lifestyle", name: "自然生活氛围", promptDirective: "使用真实自然日光和温润的居家或户外置景，以亲切的生活视角呈现商品。" },
  { id: "vibrant_promo", name: "活力营销撞色", promptDirective: "使用明快撞色背景、醒目的主副标题层级和易扫读的卖点图标作为视觉锚点。" },
] as const;

export function resolveVisualStyle(code: unknown) {
  return VISUAL_STYLES.find(({ id }) => id === code) ?? VISUAL_STYLES[0];
}

export const SELLING_POINT_LAYOUT_GROUPS = {
  full_bleed: "整幅聚焦",
  accent_badges: "点缀标注",
  window_bands: "窗带分区",
  collage_grid: "拼格矩阵",
} as const;

export type SellingPointCategory = (typeof SUITE_CATEGORY_GROUPS.selling_points.categories)[number];
export type LayoutBox = readonly [x: number, y: number, width: number, height: number];
export interface LayoutGeometry {
  heroBox: LayoutBox;
  titleBox: LayoutBox;
  subtitleBox?: LayoutBox;
  featureBoxes?: readonly LayoutBox[];
  zoomBox?: LayoutBox;
  panelBoxes?: readonly LayoutBox[];
}

interface LayoutDefinition {
  id: string;
  version: number;
  name: string;
  tag: string;
  summary: string;
  group: keyof typeof SELLING_POINT_LAYOUT_GROUPS;
  eligibleCategories: readonly [SellingPointCategory, ...SellingPointCategory[]];
  autoEligible: boolean;
  requiredFacts: 1 | 2 | 3;
  previewImage: `/suite/layouts/${string}.webp`;
  supportsLayeredComposite: boolean;
  variants: Record<"1:1" | "3:4", LayoutGeometry>;
  promptDirective: { composition: string; textHierarchy: string; lighting: string };
}

export const SELLING_POINT_LAYOUTS = [
  {
    id: "hero_color_block",
    version: 1,
    group: "full_bleed",
    eligibleCategories: ["feature_benefit", "material_detail"],
    autoEligible: true,
    requiredFacts: 1,
    previewImage: "/suite/layouts/hero_color_block.webp",
    supportsLayeredComposite: false,
    variants: {
      "1:1": {
        heroBox: [0.22, 0.26, 0.56, 0.58],
        titleBox: [0.08, 0.08, 0.84, 0.14],
        subtitleBox: [0.15, 0.87, 0.7, 0.09],
      },
      "3:4": {
        heroBox: [0.12, 0.25, 0.76, 0.57],
        titleBox: [0.07, 0.09, 0.86, 0.12],
        subtitleBox: [0.12, 0.85, 0.76, 0.08],
      },
    },
    name: "居中撞色大标题",
    tag: "核心卖点",
    summary: "大标题与居中主体，适合聚焦单一卖点。",
    promptDirective: {
      composition: "商品居中，优先利用商品自身的撞色，背景简洁衬托主体，上下留出文案区。",
      textHierarchy: "顶部放大号主标，底部以较小字号放一句已确认的卖点补充。",
      lighting: "使用柔和定向主光和清晰接触阴影，使主体与背景清晰分离。",
    },
  },
  {
    id: "macro_callout_lines",
    version: 1,
    group: "accent_badges",
    eligibleCategories: ["material_detail", "feature_benefit"],
    autoEligible: true,
    requiredFacts: 1,
    previewImage: "/suite/layouts/macro_callout_lines.webp",
    supportsLayeredComposite: false,
    variants: {
      "1:1": {
        heroBox: [0.03, 0.04, 0.94, 0.76],
        titleBox: [0.1, 0.82, 0.8, 0.09],
        subtitleBox: [0.14, 0.91, 0.72, 0.06],
        featureBoxes: [[0.06, 0.12, 0.33, 0.1], [0.56, 0.62, 0.38, 0.1]],
      },
      "3:4": {
        heroBox: [0.03, 0.05, 0.94, 0.73],
        titleBox: [0.07, 0.8, 0.86, 0.1],
        subtitleBox: [0.1, 0.91, 0.8, 0.06],
        featureBoxes: [[0.06, 0.1, 0.4, 0.09], [0.54, 0.64, 0.4, 0.09]],
      },
    },
    name: "微距材质标注",
    tag: "工艺细节",
    summary: "全屏微距配细指示线，突出工艺与纹理。",
    promptDirective: {
      composition: "用全幅斜向微距展示真实纹理，细指示线从留白区连到具体的工艺细节。",
      textHierarchy: "底部排列主副标题，指示线旁仅放简短、可核实的细节标注。",
      lighting: "低角度侧向掠射光凸显纹理，保留暗部细节和材质本色。",
    },
  },
  {
    id: "scene_circle_zoom",
    version: 1,
    group: "accent_badges",
    eligibleCategories: ["material_detail", "feature_benefit"],
    autoEligible: true,
    requiredFacts: 1,
    previewImage: "/suite/layouts/scene_circle_zoom.webp",
    supportsLayeredComposite: true,
    variants: {
      "1:1": {
        heroBox: [0.1, 0.43, 0.75, 0.51],
        titleBox: [0.06, 0.11, 0.48, 0.13],
        subtitleBox: [0.06, 0.25, 0.46, 0.12],
        zoomBox: [0.59, 0.07, 0.34, 0.34],
      },
      "3:4": {
        heroBox: [0.07, 0.42, 0.86, 0.51],
        titleBox: [0.05, 0.07, 0.46, 0.14],
        subtitleBox: [0.05, 0.22, 0.46, 0.12],
        zoomBox: [0.55, 0.09, 0.4, 0.3],
      },
    },
    name: "场景主图＋圆形放大镜",
    tag: "场景细节",
    summary: "在自然场景里展示商品，用圆形视窗放大细节。",
    promptDirective: {
      composition: "在真实使用场景中安排主体，右上角圆形视窗展示同一商品的局部细节。",
      textHierarchy: "左上留白放主标题和简短副标，避免遮挡主体及放大视窗。",
      lighting: "以自然日光串联场景与局部，放大细节保持与主图一致的色温。",
    },
  },
  {
    id: "ambient_three_icons",
    version: 1,
    group: "window_bands",
    eligibleCategories: ["feature_benefit"],
    autoEligible: true,
    requiredFacts: 3,
    previewImage: "/suite/layouts/ambient_three_icons.webp",
    supportsLayeredComposite: true,
    variants: {
      "1:1": {
        heroBox: [0.09, 0.2, 0.82, 0.61],
        titleBox: [0.07, 0.04, 0.86, 0.13],
        featureBoxes: [[0.04, 0.85, 0.29, 0.12], [0.35, 0.85, 0.3, 0.12], [0.67, 0.85, 0.29, 0.12]],
      },
      "3:4": {
        heroBox: [0.07, 0.21, 0.86, 0.56],
        titleBox: [0.07, 0.06, 0.86, 0.12],
        featureBoxes: [[0.04, 0.8, 0.29, 0.16], [0.35, 0.8, 0.3, 0.16], [0.67, 0.8, 0.29, 0.16]],
      },
    },
    name: "氛围大图＋底部三图标",
    tag: "卖点速览",
    summary: "氛围主图配底部三栏，集中呈现短卖点。",
    promptDirective: {
      composition: "画面中部用大幅氛围主图展示产品，底部划分为三栏圆形图标位。",
      textHierarchy: "顶部以大标题概括主题；底部图标与短标签一一对应，仅使用已确认事实。",
      lighting: "以定向氛围光塑造主体轮廓和明显明暗层次，底栏使用对比明确的底色。",
    },
  },
  {
    id: "top_hero_bottom_trio",
    version: 1,
    group: "collage_grid",
    eligibleCategories: ["material_detail", "feature_benefit"],
    autoEligible: true,
    requiredFacts: 3,
    previewImage: "/suite/layouts/top_hero_bottom_trio.webp",
    supportsLayeredComposite: false,
    variants: {
      "1:1": {
        heroBox: [0.44, 0.04, 0.52, 0.55],
        titleBox: [0.05, 0.05, 0.38, 0.23],
        panelBoxes: [[0, 0.62, 0.33, 0.38], [0.34, 0.62, 0.32, 0.38], [0.67, 0.62, 0.33, 0.38]],
      },
      "3:4": {
        heroBox: [0.17, 0.2, 0.76, 0.43],
        titleBox: [0.06, 0.04, 0.88, 0.14],
        panelBoxes: [[0, 0.66, 0.33, 0.34], [0.34, 0.66, 0.32, 0.34], [0.67, 0.66, 0.33, 0.34]],
      },
    },
    name: "上主图＋下三宫格细节",
    tag: "多处特写",
    summary: "用上方主图交代外观，用下方三格呈现局部。",
    promptDirective: {
      composition: "上半区展示产品主体，底部横排三格不同的局部特写，保留清晰的分隔线。",
      textHierarchy: "标题放上半区左上留白；下方每格底部以黑底说明条承载极短标签。",
      lighting: "主图使用柔和侧光，特写保留与主图一致的材质与色温，突出细部起伏。",
    },
  },
  {
    id: "left_pills_right_hero",
    version: 1,
    group: "accent_badges",
    eligibleCategories: ["feature_benefit"],
    autoEligible: true,
    requiredFacts: 3,
    previewImage: "/suite/layouts/left_pills_right_hero.webp",
    supportsLayeredComposite: true,
    variants: {
      "1:1": {
        heroBox: [0.43, 0.06, 0.53, 0.87],
        titleBox: [0.05, 0.06, 0.37, 0.26],
        featureBoxes: [[0.05, 0.38, 0.34, 0.12], [0.05, 0.54, 0.34, 0.12], [0.05, 0.7, 0.34, 0.12]],
      },
      "3:4": {
        heroBox: [0.45, 0.22, 0.52, 0.68],
        titleBox: [0.06, 0.05, 0.88, 0.14],
        featureBoxes: [[0.05, 0.29, 0.37, 0.13], [0.05, 0.46, 0.37, 0.13], [0.05, 0.63, 0.37, 0.13]],
      },
    },
    name: "左胶囊卖点＋右主体",
    tag: "功能展示",
    summary: "左侧卖点胶囊便于扫读，右侧斜角主体带出动感。",
    promptDirective: {
      composition: "左侧纵排三枚图标胶囊，右侧用倾斜的三分之四视角展示商品。",
      textHierarchy: "左上主标优先，胶囊内由图标和简洁短卖点构成，保持充足间距。",
      lighting: "顺着倾斜方向安排斜射光或轮廓光，用疏密对比强调动势。",
    },
  },
  {
    id: "hero_zoom_spec_box",
    version: 1,
    group: "window_bands",
    eligibleCategories: ["material_detail", "feature_benefit"],
    autoEligible: true,
    requiredFacts: 1,
    previewImage: "/suite/layouts/hero_zoom_spec_box.webp",
    supportsLayeredComposite: true,
    variants: {
      "1:1": {
        heroBox: [0.03, 0.27, 0.48, 0.63],
        titleBox: [0.06, 0.05, 0.88, 0.14],
        zoomBox: [0.54, 0.32, 0.29, 0.36],
        subtitleBox: [0.54, 0.7, 0.42, 0.17],
      },
      "3:4": {
        heroBox: [0.04, 0.21, 0.57, 0.54],
        titleBox: [0.06, 0.06, 0.88, 0.11],
        zoomBox: [0.63, 0.35, 0.33, 0.3],
        subtitleBox: [0.4, 0.77, 0.55, 0.15],
      },
    },
    name: "主体＋右侧局部放大框",
    tag: "参数解析",
    summary: "整机与框选局部并列，适合解释一个具体参数。",
    promptDirective: {
      composition: "左侧展示商品全貌，从准确的框选位置引线至右栏矩形放大框，下留解析区。",
      textHierarchy: "顶部主标题概括参数主题，放大框下只标注有依据的参数及简短解释。",
      lighting: "以干净侧光描绘边缘，放大框照明与整机图一致，确保标注可读。",
    },
  },
  {
    id: "top_cards_bottom_hero",
    version: 1,
    group: "window_bands",
    eligibleCategories: ["feature_benefit"],
    autoEligible: true,
    requiredFacts: 3,
    previewImage: "/suite/layouts/top_cards_bottom_hero.webp",
    supportsLayeredComposite: true,
    variants: {
      "1:1": {
        heroBox: [0.1, 0.34, 0.8, 0.62],
        titleBox: [0.07, 0.03, 0.86, 0.09],
        featureBoxes: [[0.04, 0.14, 0.29, 0.15], [0.35, 0.14, 0.3, 0.15], [0.67, 0.14, 0.29, 0.15]],
      },
      "3:4": {
        heroBox: [0.07, 0.36, 0.86, 0.6],
        titleBox: [0.06, 0.04, 0.88, 0.1],
        featureBoxes: [[0.04, 0.16, 0.29, 0.16], [0.35, 0.16, 0.3, 0.16], [0.67, 0.16, 0.29, 0.16]],
      },
    },
    name: "顶三卖点卡＋下仰拍质感",
    tag: "质感强调",
    summary: "顶部三张信息卡，搭配下方低角度商品大图。",
    promptDirective: {
      composition: "标题下方横排三枚圆角信息卡，中下方用低机位仰拍放大商品主体和体积感。",
      textHierarchy: "顶部放简短主标，卡片使用同级短卖点及小图标，只填入能够确认的文案。",
      lighting: "底部承托面配以渐层光和边缘高光，强调体积与材质质感。",
    },
  },
  {
    id: "split_scene_closeup",
    version: 1,
    group: "window_bands",
    eligibleCategories: ["feature_benefit", "material_detail"],
    autoEligible: true,
    requiredFacts: 1,
    previewImage: "/suite/layouts/split_scene_closeup.webp",
    supportsLayeredComposite: false,
    variants: {
      "1:1": {
        heroBox: [0.52, 0.08, 0.46, 0.77],
        titleBox: [0.05, 0.87, 0.9, 0.1],
        panelBoxes: [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]],
      },
      "3:4": {
        heroBox: [0.5, 0.17, 0.47, 0.65],
        titleBox: [0.06, 0.86, 0.88, 0.1],
        panelBoxes: [[0, 0, 0.48, 1], [0.48, 0, 0.52, 1]],
      },
    },
    name: "左右双拼人景与特写",
    tag: "使用与质感",
    summary: "左栏交代实际使用，右栏突出同一商品的特写。",
    promptDirective: {
      composition: "画面左右分屏，左侧呈现人物使用或真实场景，右侧用近景突出同一商品。",
      textHierarchy: "使用低干扰的短标题对应两栏含义，给人物和商品各自留足空间。",
      lighting: "左栏采用环境光，右栏用方向性光突出质感，两栏以相近色温呼应。",
    },
  },
  {
    id: "floating_data_cards",
    version: 1,
    group: "accent_badges",
    eligibleCategories: ["feature_benefit"],
    autoEligible: false,
    requiredFacts: 3,
    previewImage: "/suite/layouts/floating_data_cards.webp",
    supportsLayeredComposite: true,
    variants: {
      "1:1": {
        heroBox: [0.39, 0.18, 0.58, 0.75],
        titleBox: [0.06, 0.04, 0.88, 0.12],
        featureBoxes: [[0.05, 0.23, 0.3, 0.17], [0.05, 0.44, 0.3, 0.17], [0.05, 0.65, 0.3, 0.17]],
      },
      "3:4": {
        heroBox: [0.41, 0.2, 0.56, 0.69],
        titleBox: [0.06, 0.05, 0.88, 0.11],
        featureBoxes: [[0.05, 0.25, 0.33, 0.14], [0.05, 0.43, 0.33, 0.14], [0.05, 0.61, 0.33, 0.14]],
      },
    },
    name: "悬浮数据卡",
    tag: "参数对照",
    summary: "用悬浮卡突出有依据的关键参数。",
    promptDirective: {
      composition: "主体靠右，左侧纵排三张通透悬浮数据卡，避开商品轮廓。",
      textHierarchy: "顶部概括主题，卡内突出已核实的数字和单位，缺少数据时减少卡片。",
      lighting: "以轮廓光勾勒商品，柔和投影拉开数据卡与背景的距离。",
    },
  },
  {
    id: "grid_matrix_quad",
    version: 1,
    group: "collage_grid",
    eligibleCategories: ["material_detail"],
    autoEligible: true,
    requiredFacts: 3,
    previewImage: "/suite/layouts/grid_matrix_quad.webp",
    supportsLayeredComposite: false,
    variants: {
      "1:1": {
        heroBox: [0, 0.16, 0.5, 0.42],
        titleBox: [0.06, 0.03, 0.88, 0.1],
        panelBoxes: [[0, 0.16, 0.5, 0.42], [0.5, 0.16, 0.5, 0.42], [0, 0.58, 0.5, 0.42], [0.5, 0.58, 0.5, 0.42]],
      },
      "3:4": {
        heroBox: [0, 0.14, 0.5, 0.43],
        titleBox: [0.06, 0.03, 0.88, 0.09],
        panelBoxes: [[0, 0.14, 0.5, 0.43], [0.5, 0.14, 0.5, 0.43], [0, 0.57, 0.5, 0.43], [0.5, 0.57, 0.5, 0.43]],
      },
    },
    name: "四宫格细节矩阵",
    tag: "细节对照",
    summary: "用规整四格呈现同一商品的不同细节。",
    promptDirective: {
      composition: "标题下用等宽两行两列展示四处可见细节，各格保持统一尺度。",
      textHierarchy: "顶部短标题统领四格，每格只放一个可核实的细节标签。",
      lighting: "各格沿用相同方向的侧光，保持材质色彩真实一致。",
    },
  },
  {
    id: "radial_feature_ring",
    version: 1,
    group: "accent_badges",
    eligibleCategories: ["feature_benefit"],
    autoEligible: true,
    requiredFacts: 3,
    previewImage: "/suite/layouts/radial_feature_ring.webp",
    supportsLayeredComposite: false,
    variants: {
      "1:1": {
        heroBox: [0.29, 0.23, 0.42, 0.7],
        titleBox: [0.06, 0.06, 0.88, 0.14],
        featureBoxes: [[0.04, 0.3, 0.21, 0.19], [0.75, 0.3, 0.21, 0.19], [0.04, 0.55, 0.21, 0.19], [0.75, 0.55, 0.21, 0.19]],
      },
      "3:4": {
        heroBox: [0.27, 0.24, 0.46, 0.64],
        titleBox: [0.06, 0.06, 0.88, 0.12],
        featureBoxes: [[0.03, 0.26, 0.22, 0.18], [0.75, 0.26, 0.22, 0.18], [0.03, 0.59, 0.22, 0.18], [0.75, 0.59, 0.22, 0.18]],
      },
    },
    name: "环绕卖点图标",
    tag: "功能速览",
    summary: "围绕居中商品，用图标展示相关功能。",
    promptDirective: {
      composition: "主体居中，紧凑图标沿左右弧线环绕，确保商品轮廓完整。",
      textHierarchy: "顶部放主题，环绕图标各配一条已确认的短标签，按事实数量调整。",
      lighting: "中心聚光塑造主体，外围明暗均匀，图标轮廓清晰。",
    },
  },
  {
    id: "asymmetric_trio_grid",
    version: 1,
    group: "collage_grid",
    eligibleCategories: ["feature_benefit", "material_detail"],
    autoEligible: true,
    requiredFacts: 2,
    previewImage: "/suite/layouts/asymmetric_trio_grid.webp",
    supportsLayeredComposite: false,
    variants: {
      "1:1": {
        heroBox: [0.03, 0.26, 0.51, 0.69],
        titleBox: [0.04, 0.04, 0.49, 0.2],
        panelBoxes: [[0, 0, 0.56, 1], [0.57, 0, 0.43, 0.49], [0.57, 0.5, 0.43, 0.5]],
      },
      "3:4": {
        heroBox: [0.05, 0.19, 0.9, 0.39],
        titleBox: [0.06, 0.04, 0.88, 0.13],
        panelBoxes: [[0, 0, 1, 0.6], [0, 0.61, 0.49, 0.39], [0.5, 0.61, 0.5, 0.39]],
      },
    },
    name: "不规则三宫格场景",
    tag: "场景组合",
    summary: "大幅使用场景搭配两处局部特写。",
    promptDirective: {
      composition: "一大两小错落分格，大格展示商品使用场景，小格展示相关动作或细节。",
      textHierarchy: "大格留白放短主标，两处小格配准确的细节说明。",
      lighting: "主景使用自然环境光，细节格延续相同方向和色温。",
    },
  },
  {
    id: "multi_variant_swatch",
    version: 1,
    group: "full_bleed",
    eligibleCategories: ["feature_benefit", "material_detail"],
    autoEligible: false,
    requiredFacts: 2,
    previewImage: "/suite/layouts/multi_variant_swatch.webp",
    supportsLayeredComposite: false,
    variants: {
      "1:1": {
        heroBox: [0.11, 0.2, 0.5, 0.72],
        titleBox: [0.06, 0.04, 0.88, 0.12],
        featureBoxes: [[0.65, 0.3, 0.31, 0.11], [0.65, 0.44, 0.31, 0.11], [0.65, 0.58, 0.31, 0.11], [0.65, 0.72, 0.31, 0.11]],
      },
      "3:4": {
        heroBox: [0.11, 0.18, 0.78, 0.55],
        titleBox: [0.06, 0.05, 0.88, 0.1],
        featureBoxes: [[0.06, 0.76, 0.42, 0.09], [0.52, 0.76, 0.42, 0.09], [0.06, 0.87, 0.42, 0.09], [0.52, 0.87, 0.42, 0.09]],
      },
    },
    name: "多款式色块悬浮",
    tag: "款式对照",
    summary: "突出主款，以悬浮色块说明可选款式。",
    promptDirective: {
      composition: "放大主款，侧边或底部排列悬浮色块，只展示有依据的款式和颜色。",
      textHierarchy: "主标概括款式特色，色块配真实款名，款式不足时删去多余色块。",
      lighting: "中性柔光保持商品与色块准确显色，避免彩色光污染。",
    },
  },
  {
    id: "arch_showcase_card",
    version: 1,
    group: "full_bleed",
    eligibleCategories: ["material_detail", "feature_benefit"],
    autoEligible: false,
    requiredFacts: 1,
    previewImage: "/suite/layouts/arch_showcase_card.webp",
    supportsLayeredComposite: false,
    variants: {
      "1:1": {
        heroBox: [0.28, 0.35, 0.44, 0.55],
        titleBox: [0.07, 0.06, 0.86, 0.13],
        subtitleBox: [0.1, 0.2, 0.8, 0.07],
        panelBoxes: [[0.19, 0.29, 0.62, 0.66]],
      },
      "3:4": {
        heroBox: [0.21, 0.36, 0.58, 0.54],
        titleBox: [0.06, 0.06, 0.88, 0.11],
        subtitleBox: [0.09, 0.18, 0.82, 0.07],
        panelBoxes: [[0.12, 0.28, 0.76, 0.66]],
      },
    },
    name: "拱形高级质感卡",
    tag: "质感陈列",
    summary: "以拱形陈列空间衬托商品质感。",
    promptDirective: {
      composition: "拱形壁龛内居中陈列单一商品，底部留出展台与接触阴影。",
      textHierarchy: "拱顶上方居中排主标题与一行精简副标，避免文字覆盖商品。",
      lighting: "斜向柔光塑造拱壁层次与商品高光，保留细腻的阴影过渡。",
    },
  },
] as const satisfies readonly LayoutDefinition[];

export type SellingPointLayout = LayoutDefinition & { id: (typeof SELLING_POINT_LAYOUTS)[number]["id"] };

export function resolveSellingPointLayouts(ids: unknown, maxCount: number): SellingPointLayout[] {
  if (!Array.isArray(ids) || !Number.isInteger(maxCount) || maxCount <= 0) return [];
  const layouts: SellingPointLayout[] = [];
  for (const id of new Set(ids)) {
    const layout = SELLING_POINT_LAYOUTS.find((entry) => entry.id === id);
    if (layout) layouts.push(layout);
    if (layouts.length === maxCount) break;
  }
  return layouts;
}

// Keep preview assets and rendering coordinates out of both planner prompts.
export function sellingPointLayoutInput(layouts: readonly SellingPointLayout[]): string {
  return JSON.stringify(layouts.map(({ id, version, name, eligibleCategories, autoEligible, requiredFacts, promptDirective }) =>
    ({ id, version, name, eligibleCategories, autoEligible, requiredFacts, promptDirective })));
}

export function allocateSellingPointLayouts(
  layouts: readonly SellingPointLayout[],
  counts: Record<SellingPointCategory, number>,
): Record<SellingPointCategory, SellingPointLayout[]> {
  const result: Record<SellingPointCategory, SellingPointLayout[]> = { feature_benefit: [], material_detail: [] };
  // Reserve first choices across both categories before filling any remaining slots.
  let pending = [...layouts];
  for (const rank of [0, 1]) {
    pending = pending.filter((layout) => {
      const category = layout.eligibleCategories[rank];
      if (!category || result[category].length >= counts[category]) return true;
      result[category].push(layout);
      return false;
    });
  }
  // A manual choice still takes precedence over AI fill when only the other category has room.
  for (const layout of pending) {
    const category = SUITE_CATEGORY_GROUPS.selling_points.categories.find((key) => result[key].length < counts[key]);
    if (!category) break;
    result[category].push(layout);
  }
  return result;
}
