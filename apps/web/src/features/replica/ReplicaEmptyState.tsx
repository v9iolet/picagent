const SHOWCASE_CASES = [
  {
    id: "case1",
    title: "极简棚拍主图",
    scene: "电商商品图",
    level: "高度复刻",
    before: "/replica/showcase/case1-before.webp",
    after: "/replica/showcase/case1-after.webp",
  },
  {
    id: "case2",
    title: "秋冬质感穿搭",
    scene: "服饰电商图",
    level: "参考风格",
    before: "/replica/showcase/case2-before.webp",
    after: "/replica/showcase/case2-after.webp",
  },
  {
    id: "case3",
    title: "大促活动海报",
    scene: "营销海报",
    level: "高度复刻",
    before: "/replica/showcase/case3-before.webp",
    after: "/replica/showcase/case3-after.webp",
  },
  {
    id: "case4",
    title: "种草封面图文",
    scene: "社媒图文",
    level: "参考风格",
    before: "/replica/showcase/case4-before.webp",
    after: "/replica/showcase/case4-after.webp",
  },
] as const;

export function ReplicaEmptyState() {
  return (
    <div className="mx-auto grid max-w-[880px] gap-3 py-4 text-center [&_h2]:m-0 [&_h2]:text-xl [&_p]:mt-0 [&_p]:text-muted-foreground [&_small]:text-muted-foreground">
      <h2>爆品图复刻</h2>
      <p>上传参考爆品图与产品原图，一键复刻构图、光影与版式，快速生成同款商品图。</p>
      <div role="region" className="grid gap-4 xl:grid-cols-2" aria-label="爆品图复刻前后对比案例">
        {SHOWCASE_CASES.map((item) => (
          <article key={item.id} className="min-w-0 rounded-xl border border-solid border-border bg-card shadow-sm grid gap-3 p-3">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 [&_figure]:relative [&_figure]:m-0 [&_img]:block [&_img]:aspect-square [&_img]:w-full [&_img]:rounded-lg [&_img]:object-contain [&_figcaption]:absolute [&_figcaption]:bottom-2 [&_figcaption]:left-2 [&_figcaption]:rounded-md [&_figcaption]:bg-black/70 [&_figcaption]:px-2 [&_figcaption]:py-1 [&_figcaption]:text-xs [&_figcaption]:text-white">
              <figure>
                <img src={item.before} alt={`${item.title} 参考图`} />
                <figcaption>参考图</figcaption>
              </figure>
              <span className="text-muted-foreground" aria-hidden="true">→</span>
              <figure>
                <img src={item.after} alt={`${item.title} 复刻效果`} />
                <figcaption>复刻图</figcaption>
              </figure>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 [&_span]:text-xs [&_span]:text-muted-foreground">
              <strong>{item.title}</strong>
              <span>{item.scene} · {item.level}</span>
            </div>
          </article>
        ))}
      </div>
      <small>静态前后对比示例 · 在左侧上传 1–6 张参考图即可开始复刻</small>
    </div>
  );
}
