import { createHash } from "node:crypto";
import sharp from "sharp";
import { SELLING_POINT_LAYOUTS, type LayoutBox, type SellingPointLayout } from "@picagent/shared/selling-point-layouts";
import { layoutRenderModeSchema } from "@picagent/shared/creation-schemas";
import type { ImageProvider } from "../types.js";

export function layoutRatio(ratio: string) {
  const [w, h] = ratio.split(":").map(Number);
  return w > 0 && h > 0 && w / h < 0.875 ? "3:4" : "1:1";
}

export function layoutRenderSettings(layout: SellingPointLayout, requested: unknown, provider: ImageProvider | undefined, count: number) {
  const mode = layoutRenderModeSchema.safeParse(requested).data ??
    layoutRenderModeSchema.safeParse(process.env.SUITE_LAYOUT_RENDER_MODE).data ?? "visual_guide";
  if (mode === "text_only") return { layoutRenderMode: mode };
  if (!provider?.supportsMultipleImages) {
    return { layoutRenderMode: "text_only", layoutGuideDegradedReason: "multi_image_unsupported" } as const;
  }
  if (count + 1 > (provider.maxReferenceImages ?? 10)) {
    return { layoutRenderMode: "text_only", layoutGuideDegradedReason: "image_limit" } as const;
  }
  if (mode === "layered_composite" && !layout.supportsLayeredComposite) {
    return { layoutRenderMode: "visual_guide", layeredFallbackReason: "unsupported_layout" } as const;
  }
  return { layoutRenderMode: mode };
}

// Only geometry enters the SVG. Each of the 30 variants has one canonical raster.
const cache = new Map<string, Buffer>();
export async function generateSuiteLayoutGuide(layoutId: string, requestedRatio: string) {
  const layout: SellingPointLayout | undefined = SELLING_POINT_LAYOUTS.find(item => item.id === layoutId);
  if (!layout) throw new Error("INVALID_LAYOUT");
  const ratio = layoutRatio(requestedRatio);
  const key = [layout.id, layout.version, ratio].join("/");
  let png = cache.get(key);
  if (!png) {
    const width = 768, height = ratio === "1:1" ? 768 : 1024;
    const { heroBox, titleBox, subtitleBox, featureBoxes, zoomBox, panelBoxes } = layout.variants[ratio];
    function rect([x, y, w, h]: LayoutBox, fill: string, radius = 0) {
      return `<rect x="${x * width}" y="${y * height}" width="${w * width}" height="${h * height}" rx="${radius}" fill="${fill}" stroke="#868686" stroke-width="2"/>`;
    }
    const svg = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`,
      '<rect width="100%" height="100%" fill="#ededed"/>',
      ...panelBoxes?.map(box => rect(box, "#ccc", layoutId === "arch_showcase_card" ? 150 : 0)) ?? [],
      rect(heroBox, "#999", 12), rect(titleBox, "#fff", 6),
      subtitleBox && rect(subtitleBox, "#fafafa", 5),
      ...featureBoxes?.map(box => {
        const [x, y, w, h] = box;
        const r = Math.min(w * width / 5, h * height / 3);
        return rect(box, "#fafafa", layoutId === "left_pills_right_hero" ? height * h / 2 : 12)
          + `<circle cx="${x * width + r * 1.5}" cy="${(y + h / 2) * height}" r="${r}" fill="#bcbcbc"/>`;
      }) ?? [],
      zoomBox && rect(zoomBox, "#ddd", layoutId === "scene_circle_zoom" ? width : 15),
      '<rect x="3%" y="3%" width="94%" height="94%" stroke="#666" fill="none" stroke-dasharray="8 6" stroke-width="2"/>',
      "</svg>",
    ].join("");
    png = await sharp(Buffer.from(svg)).png().toBuffer();
    cache.set(key, png);
  }
  return {
    bytes: Buffer.from(png), mimeType: "image/png" as const, sha256: createHash("sha256").update(png).digest("hex"),
    layoutId: layout.id, layoutVersion: layout.version, ratio,
  };
}
