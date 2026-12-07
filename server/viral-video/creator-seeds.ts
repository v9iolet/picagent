import type { CreatorMarket } from "../../shared/viral-video-creators.js";
import type { CreatorRecord } from "./creator-record.js";

const portraits: [string, string, CreatorMarket[], string, string][] = [
  ["58000000-0000-4000-8000-000000000001", "林青", ["china"], "齐肩直发，穿青绿色上衣，正面微笑。Front-facing, smiling, with straight shoulder-length hair and a teal top.", "/viral-video/creators/portrait-1.webp"],
  ["58000000-0000-4000-8000-000000000002", "Jordan", ["north_america"], "短卷发，穿靛蓝色上衣，正面微笑。Front-facing, smiling, with short curls and an indigo top.", "/viral-video/creators/portrait-2.webp"],
  ["58000000-0000-4000-8000-000000000003", "Camille", ["europe"], "侧分短发，穿莓红色上衣，正面微笑。Front-facing, smiling, with short side-parted hair and a berry-red top.", "/viral-video/creators/portrait-3.webp"],
  ["58000000-0000-4000-8000-000000000004", "Ayu", ["southeast_asia", "indonesia"], "齐肩直发，穿姜黄色上衣，正面微笑。Front-facing, smiling, with straight shoulder-length hair and an ochre top.", "/viral-video/creators/portrait-4.webp"],
  ["58000000-0000-4000-8000-000000000005", "葵", ["japan"], "短卷发，穿雾蓝色上衣，正面微笑。Front-facing, smiling, with short curls and a dusty blue top.", "/viral-video/creators/portrait-5.webp"],
  ["58000000-0000-4000-8000-000000000006", "智允", ["korea"], "侧分短发，穿紫色上衣，正面微笑。Front-facing, smiling, with short side-parted hair and a violet top.", "/viral-video/creators/portrait-6.webp"],
  ["58000000-0000-4000-8000-000000000007", "Luz", ["brazil", "mexico"], "齐肩直发，穿珊瑚色上衣，正面微笑。Front-facing, smiling, with straight shoulder-length hair and a coral top.", "/viral-video/creators/portrait-7.webp"],
  ["58000000-0000-4000-8000-000000000008", "Alex", ["global_other"], "短卷发，穿墨绿色上衣，正面微笑。Front-facing, smiling, with short curls and a forest green top.", "/viral-video/creators/portrait-8.webp"],
];

export const creatorSeeds: CreatorRecord[] = portraits.map(([id, name, regionKeys, profileSummary, externalImageUrl]) => ({
  id, name, regionKeys, profileSummary, externalImageUrl, sourceKind: "system_preset", formSnapshot: null,
  isBuiltin: true, sortOrder: 0, objectKey: null, thumbnailObjectKey: null, createdAt: "2026-01-01T00:00:00.000Z",
}));
