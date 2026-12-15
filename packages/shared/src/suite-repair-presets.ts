// 提炼自 general-repair-*.md。两种重绘模式共用，不要求提供上一版图片。
export const SUITE_REPAIR_PRESETS = [
  {
    id: "product_drift", name: "外观跑偏还原",
    promptDirective: "还原商品的轮廓、比例、结构、颜色、材质、Logo 和包装，去除错误部件、纹理、配件和文字。只调整跑偏的商品细节。",
  },
  {
    id: "text", name: "错字纠偏",
    promptDirective: "逐字核对已确认文案，纠正错别字、乱码和伪字，调整字距、行距与对齐，保持构图、商品外观、色彩和信息层级。",
  },
  {
    id: "factuality", name: "信息真实性校正",
    promptDirective: "删除无法由商品事实确认的参数、认证、功效、销量、价格、型号和绝对化承诺，缺少依据的内容直接略去，不画占位文字。",
  },
  {
    id: "design", name: "商业质感提升",
    promptDirective: "保持商品外观和已确认文案，优化主体识别度、版式层级、材质、光影与留白，提升商业设计完成度。",
  },
] as const;

export type SuiteRepairPreset = (typeof SUITE_REPAIR_PRESETS)[number]["id"];
export const REDRAW_MODES = ["from_original", "from_current"] as const;
export type RedrawMode = (typeof REDRAW_MODES)[number];

export function resolveSuiteRepairPreset(id: unknown) {
  return SUITE_REPAIR_PRESETS.find(preset => preset.id === id);
}
