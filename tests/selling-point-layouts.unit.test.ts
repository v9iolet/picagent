import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import test from "node:test";
import sharp from "sharp";
import {
  allocateSellingPointLayouts, resolveSellingPointLayouts, SELLING_POINT_LAYOUT_GROUPS,
  SELLING_POINT_LAYOUTS, type LayoutGeometry,
} from "@picagent/shared/selling-point-layouts";

test("15 个版式各有唯一的正方形 WebP 商业样图，版本、分类和合成能力完整", async () => {
  const root = new URL("../apps/web/public/", import.meta.url);
  const files = await readdir(new URL("suite/layouts/", root));
  assert.equal(SELLING_POINT_LAYOUTS.length, 15);
  assert.deepEqual(files.filter(name => name.endsWith(".webp")).sort(), SELLING_POINT_LAYOUTS.map(layout => layout.id + ".webp").sort());
  assert.deepEqual(new Set(SELLING_POINT_LAYOUTS.map(layout => layout.group)), new Set(Object.keys(SELLING_POINT_LAYOUT_GROUPS)));
  assert.deepEqual(SELLING_POINT_LAYOUTS.filter(layout => !layout.autoEligible).map(layout => layout.id),
    ["floating_data_cards", "multi_variant_swatch", "arch_showcase_card"]);
  assert.deepEqual(SELLING_POINT_LAYOUTS.filter(layout => layout.supportsLayeredComposite).map(layout => layout.id),
    ["scene_circle_zoom", "ambient_three_icons", "left_pills_right_hero", "hero_zoom_spec_box", "top_cards_bottom_hero", "floating_data_cards"]);
  for (const layout of SELLING_POINT_LAYOUTS) {
    assert.equal(layout.previewImage, `/suite/layouts/${layout.id}.webp`);
    const image = await sharp(new URL(layout.previewImage.slice(1), root).pathname).metadata();
    assert.equal(image.format, "webp");
    assert.equal(image.width, image.height);
    assert.equal(layout.version, 1);
    assert.ok(layout.requiredFacts >= 1 && layout.requiredFacts <= 3);
    assert.ok(layout.eligibleCategories.length > 0);
  }
});

test("方图与竖图的主体、标题及所有可选区域完整落在画布内", () => {
  for (const layout of SELLING_POINT_LAYOUTS) {
    assert.deepEqual(Object.keys(layout.variants), ["1:1", "3:4"]);
    for (const ratio of ["1:1", "3:4"] as const) {
      const g: LayoutGeometry = layout.variants[ratio];
      assert.ok(g.heroBox && g.titleBox);
      for (const box of [g.heroBox, g.titleBox, g.subtitleBox, g.zoomBox, ...g.featureBoxes ?? [], ...g.panelBoxes ?? []]) {
        if (!box) continue;
        const [x, y, w, h] = box;
        assert.equal(box.length, 4);
        assert.ok(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1 && y + h <= 1, `${layout.id} ${ratio} ${box}`);
      }
      if (layout.id === "scene_circle_zoom") {
        assert.ok(g.zoomBox);
        assert.ok(Math.abs(g.zoomBox[2] * (ratio === "1:1" ? 1 : 0.75) - g.zoomBox[3]) < 1e-9);
      }
    }
  }
});

test("先保留两类首选位置，同级保持顺序，跨类补位不丢失手选版式", () => {
  const ids = ["macro_callout_lines", "scene_circle_zoom", "left_pills_right_hero", "hero_color_block", "floating_data_cards"];
  const layouts = resolveSellingPointLayouts(ids, ids.length);
  for (let feature = 0; feature <= ids.length; feature++) {
    const result = allocateSellingPointLayouts(layouts, { feature_benefit: feature, material_detail: ids.length - feature });
    assert.equal(result.feature_benefit.length, feature);
    assert.deepEqual([...result.feature_benefit, ...result.material_detail].map(layout => layout.id).sort(), [...ids].sort());
  }
  const result = allocateSellingPointLayouts(layouts, { feature_benefit: 4, material_detail: 1 });
  assert.deepEqual(result.material_detail.map(l => l.id), ["macro_callout_lines"]);
  assert.deepEqual(result.feature_benefit.map(l => l.id), ["left_pills_right_hero", "hero_color_block", "floating_data_cards", "scene_circle_zoom"]);
  assert.deepEqual(allocateSellingPointLayouts(layouts, { feature_benefit: 0, material_detail: 0 }), { feature_benefit: [], material_detail: [] });
});
