export interface VisualStyleSpec {
  id: string;
  name: string;
  summary: string;
  /** 主色、辅色、底色 */
  palette: readonly [string, string, string];
  typographyTone: string;
  iconStroke: string;
  lightingDirection: string;
  promptDirective: string;
}

export interface StylePalette {
  primary: string;
  secondary: string;
  background: string;
  accent?: string;
  typographyTone?: string;
}

export const VISUAL_STYLES = [
  {
    id: "auto", name: "AI 智能匹配", summary: "结合商品与市场安排色调",
    palette: ["#253445", "#70879C", "#F6F7F8"],
    typographyTone: "清晰中性黑体", iconStroke: "等宽中细线", lightingDirection: "左前上方柔光",
    promptDirective: "根据商品品类、目标市场与平台，安排富有节奏感的商业视觉风格。",
  },
  {
    id: "minimal_luxury", name: "极简高级商业", summary: "克制留白，突出材质",
    palette: ["#282523", "#A68B65", "#F6F3EE"],
    typographyTone: "细衬线标题与疏朗字距", iconStroke: "纤细直线", lightingDirection: "左上方大面积柔光",
    promptDirective: "采用高质感材质微距、建筑感几何置景、克制的光影对比与高端杂志排版。",
  },
  {
    id: "dark_tech", name: "暗调科技光影", summary: "深色背景与冷色轮廓光",
    palette: ["#E8F4FF", "#50CAFF", "#0C1626"],
    typographyTone: "硬朗几何黑体与等宽数字", iconStroke: "中细折线与直角", lightingDirection: "右后方冷色轮廓光",
    promptDirective: "采用深色质感背景、冷暖轮廓光和高对比科技构图，突出有依据的参数。",
  },
  {
    id: "natural_lifestyle", name: "自然生活氛围", summary: "日光下的真实生活场景",
    palette: ["#354D3C", "#91A580", "#F4F2E8"],
    typographyTone: "舒展人文无衬线体", iconStroke: "柔和圆头细线", lightingDirection: "左侧漫射窗光",
    promptDirective: "使用真实自然日光和温润的居家或户外置景，以亲切的生活视角呈现商品。",
  },
  {
    id: "vibrant_promo", name: "活力营销撞色", summary: "大色块与醒目标题",
    palette: ["#24206B", "#F94539", "#FFE563"],
    typographyTone: "紧凑粗黑体", iconStroke: "高对比粗线", lightingDirection: "前上方明亮硬光",
    promptDirective: "使用明快撞色背景、醒目的主副标题层级和易扫读的卖点图标作为视觉锚点。",
  },
  {
    id: "warm_wood", name: "日系原木温润", summary: "浅木纹与暖白自然光",
    palette: ["#513C2F", "#B88557", "#F8EFDE"],
    typographyTone: "温润细明体", iconStroke: "圆角细线", lightingDirection: "左后方暖色窗光",
    promptDirective: "在浅木色陈列与亚麻质感留白中，用柔暖窗光和自然投影衬托商品。",
  },
  {
    id: "marble_studio", name: "轻奢大理石棚拍", summary: "细纹石材与柔亮反射",
    palette: ["#36353E", "#AF895A", "#F1F0F2"],
    typographyTone: "高对比衬线标题", iconStroke: "精细几何线", lightingDirection: "右上方条形柔光",
    promptDirective: "使用低对比大理石纹台面，控制倒影与条形高光，以细腻明暗过渡勾勒产品轮廓。",
  },
] as const satisfies readonly VisualStyleSpec[];

export function resolveVisualStyle(code: unknown) {
  return VISUAL_STYLES.find(({ id }) => id === code) ?? VISUAL_STYLES[0];
}
