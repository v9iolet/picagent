import type { HookRecord } from "../../shared/viral-video-hooks.js";

const seeds = [
  {
    id: "05700000-0000-4000-8000-000000000001",
    name: "手掌遮镜揭晓",
    categoryCode: "sensory_impact",
    intro: "手掌快速盖住镜头，移开时切到商品已经展开的近景，让第一帧和揭晓帧形成反差。",
    durationSeconds: 3,
    sortOrder: 10,
  },
  {
    id: "05700000-0000-4000-8000-000000000002",
    name: "痛点翻车瞬间对比",
    categoryCode: "painpoint_strike",
    intro: "固定机位记录一次典型使用失败，动作停在最尴尬的一帧，再从同角度接入商品演示。",
    durationSeconds: 5,
    sortOrder: 20,
  },
  {
    id: "05700000-0000-4000-8000-000000000003",
    name: "排雷淘汰反转种草",
    categoryCode: "suspense_reveal",
    intro: "俯拍桌上三个候选物，手指连续划走两件，最后停顿半拍再揭开留下的商品。",
    durationSeconds: 5,
    sortOrder: 30,
  },
  {
    id: "05700000-0000-4000-8000-000000000004",
    name: "急停怼脸提问",
    categoryCode: "talking_hook",
    intro: "人物从画外快步靠近，停在近景直视镜头问出一个具体使用难题，随即举起商品。",
    durationSeconds: 4,
    sortOrder: 40,
  },
  {
    id: "05700000-0000-4000-8000-000000000005",
    name: "指尖响拍换场",
    categoryCode: "scene_transition",
    intro: "让手指在画面中央打响，跟着节拍从杂乱台面切到收拾好的同一机位。",
    durationSeconds: 3,
    sortOrder: 50,
  },
  {
    id: "05700000-0000-4000-8000-000000000006",
    name: "微距光影开箱",
    categoryCode: "product_closeup",
    intro: "用侧光扫过包装纹理，镜头随盒盖上移，让商品的第一个细节填满画面。",
    durationSeconds: 4,
    sortOrder: 60,
  },
  {
    id: "05700000-0000-4000-8000-000000000007",
    name: "落物定格亮相",
    categoryCode: "sensory_impact",
    intro: "让商品从画面上沿落入掌心，在接住的一刻快速推近并定格品牌细节。",
    durationSeconds: 3,
    sortOrder: 70,
  },
  {
    id: "05700000-0000-4000-8000-000000000008",
    name: "双手忙乱实录",
    categoryCode: "painpoint_strike",
    intro: "第一视角拍下双手同时处理多件物品的狼狈过程，切到商品介入后的单手操作。",
    durationSeconds: 5,
    sortOrder: 80,
  },
  {
    id: "05700000-0000-4000-8000-000000000009",
    name: "同动作跨场接力",
    categoryCode: "scene_transition",
    intro: "在家中拿起商品，把切点卡在手臂摆动中段，再接户外相同方向的动作。",
    durationSeconds: 4,
    sortOrder: 90,
  },
] as const;

export const builtinHooks: HookRecord[] = seeds.map((seed) => ({
  ...seed,
  createdAt: "2026-01-01T00:00:00.000Z",
  isBuiltin: true,
  videoSourceKind: "upload",
  videoObjectKey: null,
  coverObjectKey: null,
  externalVideoUrl: null,
  externalCoverUrl: null,
  width: null,
  height: null,
}));

// Static project photography doubles as a cover for technique-only presets.
const photos = [
  "/guide/product-upload/angle-1-front.webp",
  "/guide/product-upload/bad-1-partial.webp",
  "/replica/showcase/case3-after.webp",
  "/suite/showcase/03-model-lifestyle.webp",
  "/suite/showcase/02-scene-display.webp",
  "/guide/product-upload/angle-2-tilt.webp",
  "/suite/showcase/01-main-white.webp",
  "/replica/showcase/case2-before.webp",
  "/replica/showcase/case4-after.webp",
];
export const builtinHookCovers = new Map(builtinHooks.map((hook, index) => [hook.id, photos[index]]));
