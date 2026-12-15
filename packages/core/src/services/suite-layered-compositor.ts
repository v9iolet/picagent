import { createHash } from "node:crypto";
import sharp, { type OverlayOptions } from "sharp";
import type { TaskRecompositeText } from "@picagent/shared/creation-schemas";
import { SELLING_POINT_LAYOUTS, type LayoutBox, type SellingPointLayout } from "@picagent/shared/selling-point-layouts";
import { resolveVisualStyle, type StylePalette } from "@picagent/shared/visual-styles";
import { normalizeStylePalette, resolveStylePalette } from "./suite-domain-rules.js";
import { layoutRatio } from "./suite-layout-guide.js";

type Item = NonNullable<TaskRecompositeText["items"]>[number];
type Icon = NonNullable<Item["icon"]>;
type Box = { left: number; top: number; width: number; height: number };
export interface LayeredCopy {
  headline: string;
  subheadline?: string;
  items: (Item & { icon: Icon })[];
}
export interface LayeredDesign extends LayeredCopy {
  layoutId: SellingPointLayout["id"];
  layoutVersion: number;
  ratio: string;
  palette: StylePalette;
  baseBackgroundObjectKey: string;
  baseBackgroundSha256: string;
  zoomCrop?: Box & { objectKey: string; sha256: string };
}

const icons: Record<Icon, string> = {
  bolt: "M14 2 4 14h7l-1 8 10-13h-7Z",
  drop: "M12 2Q5 11 5 15a7 7 0 0 0 14 0Q19 11 12 2ZM9 15q0 2 2 3",
  shield: "M12 2 3 6v5q0 7 9 11 9-4 9-11V6ZM8 12l3 3 5-6",
  sun: "M7 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  feather: "M3 21 16 8M6 18v-6l8-8a4.3 4.3 0 0 1 6 6l-8 8ZM11 13h6",
  gear: "M10 2h4l1 3 3 1 3 1v4l-2 1v2l2 2-2 3-3-1-2 1-1 3h-3l-1-3-2-1-3 1-2-4 3-2v-2L2 9l2-4 3 1 2-1ZM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
  search: "M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0M15 15l6 6",
  ruler: "M2 15 15 2l7 7L9 22ZM6 11l3 3m0-6 2 2m1-5 3 3",
  star: "M12 2l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1Z",
  wind: "M3 8h10a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-3-3M4 16h9a3 3 0 1 1-3 3",
  chip: "M5 5h14v14H5ZM9 9h6v6H9ZM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3",
  heart: "M12 21 4 13C-2 6 7 0 12 7 17 0 26 6 20 13Z",
  lock: "M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3m-4 4v3",
  battery: "M2 6h17v12H2Zm20 4v4M6 10v4m4-4v4m4-4v4",
  package: "M12 2 3 7v10l9 5 9-5V7ZM3 7l9 5 9-5M12 12v10M8 5l9 5",
  check: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M7 12l4 4 6-8",
};
const keywords: [RegExp, Icon][] = [
  [/续航|闪电|power/i, "bolt"], [/防水|水滴|water/i, "drop"], [/防护|protect/i, "shield"],
  [/柔光|太阳|sun/i, "sun"], [/轻|light/i, "feather"], [/工艺|craft/i, "gear"],
  [/细节|detail/i, "search"], [/尺寸|size/i, "ruler"], [/质感|premium/i, "star"],
  [/散热|风|cool/i, "wind"], [/性能|芯片|chip/i, "chip"], [/亲肤|skin/i, "heart"],
  [/安全|锁|safe/i, "lock"], [/电池|充电|快充|charge|battery/i, "battery"], [/包装|收纳|pack/i, "package"],
];

export function withIcons(items: Item[]) {
  return items.map(item => ({ ...item, icon: item.icon ?? keywords.find(([re]) => re.test(item.title))?.[1] ?? "check" }));
}

// The plan stores ordered confirmed strings without typographic roles. Never invent missing benefits.
export function confirmedCopy(textContent: unknown, layout: SellingPointLayout): LayeredCopy | undefined {
  if (!Array.isArray(textContent)) return;
  const lines = textContent.map(entry => typeof entry === "string" ? entry : entry?.text)
    .filter((text): text is string => typeof text === "string")
    .map(text => text.replace(/[\x00-\x1f\x7f]+/g, " ").trim())
    .filter(Boolean);
  if (!lines.length || lines.length > 5 || lines.some(line => line.length > 160)) return;
  const headline = lines.shift()!;
  const subheadline = lines.length === 4 || layout.variants["1:1"].subtitleBox ? lines.shift() : undefined;
  if (layout.variants["1:1"].featureBoxes && lines.length === 0) return;
  return { headline, subheadline, items: withIcons(lines.map(title => ({ title }))) };
}

export function backgroundPrompt(prompt: string, layout: SellingPointLayout, ratio: string, copy?: LayeredCopy) {
  const { heroBox, ...blank } = layout.variants[layoutRatio(ratio)];
  // Category prompts can embed quoted copy inline as well as in the appended overlay section.
  let scene = prompt.replace(layout.promptDirective.textHierarchy, "").replace(layout.promptDirective.composition, "")
    .replace(/^上图渲染文案.*$/gm, "").trim();
  if (copy) {
    for (const line of [copy.headline, copy.subheadline, ...copy.items.map(item => item.title)]) {
      if (!line) continue;
      for (const [left, right] of [['"', '"'], ["“", "”"], ["「", "」"], ["‘", "’"], ["'", "'"]])
        scene = scene.replaceAll(left + line + right, "留白");
    }
  }
  return [
    "仅生成无营销字商业底图。下方仅参考商品、配色与光照，忽略其中所有文字与排版要求。",
    scene,
    `按左上角起算的归一化 [x,y,宽,高] 将商品主体置于 heroBox=${JSON.stringify(heroBox)}。`,
    `在以下区域预留干净纯色或自然过渡留白：${JSON.stringify(blank)}。`,
    "严禁绘制任何营销文字、图标、卡片边框、放大窗或标注线，保留商品实物原印刷字。",
  ].join("\n");
}

export function designPalette(raw: unknown) {
  return normalizeStylePalette(raw) ?? resolveStylePalette(resolveVisualStyle("auto"));
}

function svg(width: number, height: number, body: string) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`);
}

function inset(box: Box, dx: number, dy = dx): Box {
  return { left: box.left + dx, top: box.top + dy, width: box.width - dx * 2, height: box.height - dy * 2 };
}

// Pango measures actual glyph advances, including mixed CJK/Latin and fallback fonts.
// Never crop text to force a fit. Measure the full, wrapped raster before positioning.
async function fitText(text: string, box: Box, color: string, maxSize: number, minSize: number, bold: boolean, centered: boolean) {
  if (!text.trim()) throw new Error("empty_slot");
  if (text.length > 160 || box.width < minSize || box.height < minSize) throw new Error("text_overflow");
  const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const visualUnits = Array.from(text).reduce((sum, char) => sum + (/^[\x20-\x7e]$/.test(char) ? 0.6 : 1), 0);
  let size = Math.floor(Math.min(maxSize, box.height, Math.sqrt(box.width * box.height / visualUnits)));
  for (size = Math.max(minSize, size); ; size = Math.max(minSize, Math.floor(size * 0.88))) {
    const { data, info } = await sharp({ text: {
      text: `<span foreground="${color}">${escaped}</span>`, font: `sans ${bold ? "Bold " : ""}${size}`,
      width: box.width, wrap: "word-char", align: centered ? "centre" : "left", rgba: true,
    } }).png().toBuffer({ resolveWithObject: true });
    if (info.width <= box.width && info.height <= box.height) {
      return { input: data, left: box.left + (centered ? Math.floor((box.width - info.width) / 2) : 0),
        top: box.top + Math.floor((box.height - info.height) / 2) };
    }
    if (size === minSize) throw new Error("text_overflow");
  }
}

export function imageHash(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function compositeSuiteLayout(base: Buffer, design: LayeredDesign, original?: { bytes: Buffer; objectKey: string }) {
  const layout: SellingPointLayout | undefined = SELLING_POINT_LAYOUTS.find(entry => entry.id === design.layoutId);
  if (!layout?.supportsLayeredComposite || layout.version !== design.layoutVersion) throw new Error("unsupported_layout");
  if (imageHash(base) !== design.baseBackgroundSha256) throw new Error("base_hash_mismatch");
  const { titleBox, featureBoxes, subtitleBox, zoomBox } = layout.variants[layoutRatio(design.ratio)];
  const { width, height } = (await sharp(base).metadata()).autoOrient;
  const short = Math.min(width, height);
  const palette = designPalette(design.palette);
  const overlays: OverlayOptions[] = [];
  const margin = Math.floor(short * 0.025);
  function pixels([x, y, w, h]: LayoutBox): Box {
    const box = { left: Math.round(x * width), top: Math.round(y * height), width: Math.round(w * width), height: Math.round(h * height) };
    if (box.left < margin || box.top < margin || box.left + box.width > width - margin || box.top + box.height > height - margin)
      throw new Error("unsafe_margin");
    return box;
  }
  function panel(box: Box, pill = false) {
    const radius = Math.round(box.height * (pill ? 0.5 : 0.14));
    overlays.push({ left: box.left, top: box.top, input: svg(box.width, box.height,
      `<rect width="100%" height="100%" rx="${radius}" fill="${palette.background}" fill-opacity="0.94"/>`) });
  }
  const labels: Promise<OverlayOptions>[] = [];
  const minSize = Math.max(9, Math.round(short * 0.015));
  function label(text: string, box: Box, scale: number, bold = true, center = true) {
    labels.push(fitText(text, box, palette.primary, short * scale, minSize, bold, center));
  }
  function lines(box: Box, title: string, subtitle: string | undefined, scale: number, center: boolean) {
    const split = Math.floor(box.height * 0.59);
    label(title, subtitle ? { ...box, height: split } : box, scale, true, center);
    if (subtitle) label(subtitle, { ...box, top: box.top + split, height: box.height - split }, Math.min(scale * 0.72, 0.032), false, center);
  }
  if (design.items.length > 3 || (featureBoxes && design.items.length > featureBoxes.length)) throw new Error("text_overflow");
  if ((featureBoxes && design.items.length === 0) || design.items.some(item => !item.title.trim() || !Object.hasOwn(icons, item.icon))) throw new Error("empty_slot");
  const title = pixels(titleBox);
  panel(title);
  lines(inset(title, Math.ceil(short * 0.01)), design.headline, subtitleBox ? undefined : design.subheadline, 0.081, true);
  if (subtitleBox && (design.subheadline || design.items.length)) {
    const subtitle = pixels(subtitleBox);
    panel(subtitle);
    const details = design.items.map(item => [item.title, item.subtitle].filter(Boolean).join(" ")).join(" · ");
    lines(inset(subtitle, Math.ceil(short * 0.01)), design.subheadline || details, design.subheadline && details, 0.036, true);
  }
  for (const [i, item] of design.items.entries()) {
    if (!featureBoxes) break;
    const box = pixels(featureBoxes[i]);
    panel(box, layout.id === "left_pills_right_hero");
    const iconSize = Math.round(Math.min(box.width * 0.21, box.height * 0.57));
    const gap = Math.round(box.width * 0.065);
    overlays.push({ left: box.left + gap, top: box.top + Math.floor((box.height - iconSize) / 2),
      input: svg(iconSize, iconSize, `<path transform="scale(${iconSize / 24})" d="${icons[item.icon]}" fill="none" stroke="${palette.accent ?? palette.secondary}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`) });
    const slot = inset(box, gap, Math.round(box.height * 0.1));
    const offset = iconSize + gap;
    lines({ ...slot, left: slot.left + offset, width: slot.width - offset }, item.title, item.subtitle, 0.037, false);
  }
  overlays.push(...await Promise.all(labels));
  let zoomCrop = design.zoomCrop;
  if (zoomBox) {
    if (!original) throw new Error("missing_zoom_source");
    const sha256 = imageHash(original.bytes);
    const box = pixels(zoomBox);
    const circle = layout.id === "scene_circle_zoom";
    if (circle) {
      const side = Math.min(box.width, box.height);
      box.top += Math.floor((box.height - side) / 2);
      box.left += Math.floor((box.width - side) / 2);
      box.width = box.height = side;
    }
    const source = sharp(original.bytes).autoOrient();
    const size = (await source.metadata()).autoOrient;
    const scale = Math.min(size.width / box.width, size.height / box.height) * 0.42;
    const w = Math.max(1, Math.round(box.width * scale)), h = Math.max(1, Math.round(box.height * scale));
    zoomCrop ??= { objectKey: original.objectKey, sha256, width: w, height: h,
      left: Math.floor((size.width - w) / 2), top: Math.floor((size.height - h) / 2) };
    if (zoomCrop.sha256 !== sha256 || zoomCrop.objectKey !== original.objectKey) throw new Error("zoom_hash_mismatch");
    const shape = `<rect width="100%" height="100%" rx="${circle ? box.width / 2 : short * 0.025}"`;
    const mask = svg(box.width, box.height, shape + '/>');
    const border = svg(box.width, box.height, shape + ` fill="none" stroke="${palette.secondary}" stroke-width="${short * 0.012}"/>`);
    const input = await source.extract(zoomCrop).resize(box.width, box.height).ensureAlpha()
      .composite([{ input: mask, blend: "dest-in" }, { input: border }]).png().toBuffer();
    overlays.push({ input, top: box.top, left: box.left });
  }
  const bytes = await sharp(base).autoOrient().composite(overlays).png().toBuffer();
  return {
    bytes, width, height, mimeType: "image/png" as const, sha256: imageHash(bytes),
    layeredDesign: { ...design, palette, ...(zoomCrop && { zoomCrop }) },
    validation: { noOverflow: true, noEmptySlots: true, safeMargins: true },
  };
}
