import { Card } from "../shadcn/card";

interface ShowcaseSlot {
  id: string;
  badge: string;
  src: string;
  alt: string;
}

const HERO_SLOT: ShowcaseSlot = {
  id: "main-white",
  badge: "01 主图（白底/合规）",
  src: "/suite/showcase/01-main-white.webp",
  alt: "01 主图（白底/合规）生成实例",
};

const GRID_SLOTS: readonly ShowcaseSlot[] = [
  {
    id: "scene-display",
    badge: "02 场景展示",
    src: "/suite/showcase/02-scene-display.webp",
    alt: "02 场景展示生成实例",
  },
  {
    id: "model-lifestyle",
    badge: "03 模特场景图",
    src: "/suite/showcase/03-model-lifestyle.webp",
    alt: "03 模特场景图生成实例",
  },
  {
    id: "detail-callouts",
    badge: "04 细节说明",
    src: "/suite/showcase/04-detail-callouts.webp",
    alt: "04 细节说明生成实例",
  },
  {
    id: "selling-points",
    badge: "05 卖点详解",
    src: "/suite/showcase/05-selling-points.webp",
    alt: "05 卖点详解生成实例",
  },
];

export function SuiteEmptyState() {
  return (
    <div className="mx-auto mt-[5vh] grid max-w-[980px] justify-items-center gap-6 text-center">
      <header className="grid gap-3 [&_h2]:text-3xl">
        <h2>AI 商品套图</h2>
        <p className="text-muted-foreground [&_strong]:text-foreground">
          上传商品图，AI 即刻生成 <strong>符合多电商平台规范</strong> 的高转化率商品套图。
        </p>
      </header>

      <Card className="w-full grid-cols-1 items-center justify-items-center gap-5 rounded-2xl p-6 text-left xl:grid-cols-[1fr_auto_1.1fr] [&_figure]:relative [&_figure]:m-0 [&_figure]:aspect-square [&_figure]:w-full [&_figure]:overflow-hidden [&_figure]:rounded-xl [&_figure]:border [&_figure]:border-solid [&_figure]:border-border [&_img]:size-full [&_img]:object-cover [&_figcaption]:absolute [&_figcaption]:top-2 [&_figcaption]:left-2 [&_figcaption]:rounded-full [&_figcaption]:bg-white/90 [&_figcaption]:px-2.5 [&_figcaption]:py-1 [&_figcaption]:text-xs [&_figcaption]:font-medium [&_figcaption]:shadow-sm" role="group" aria-label="AI 商品套图生成实例">
        <figure className="max-w-[420px]">
          <figcaption>{HERO_SLOT.badge}</figcaption>
          <img src={HERO_SLOT.src} alt={HERO_SLOT.alt} />
        </figure>

        <div className="w-10 rotate-90 text-muted-foreground xl:rotate-0" aria-hidden="true">
          <svg className="w-full" viewBox="0 0 44 32" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path
              d="M5 24C14 25 24 21 34 10"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <path
              d="M25.5 9.5L35 9L34.2 18.5"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>

        <div className="grid w-full max-w-[480px] grid-cols-2 gap-3">
          {GRID_SLOTS.map((slot) => (
            <figure key={slot.id}>
              <figcaption>{slot.badge}</figcaption>
              <img src={slot.src} alt={slot.alt} />
            </figure>
          ))}
        </div>
      </Card>

      <small className="text-xs text-muted-foreground">
        真实流水线套图生成实例 · 在左侧上传商品原图即可开始创作
      </small>
    </div>
  );
}
