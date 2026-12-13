import { useId, useState } from "react";
import { Check, CircleHelp, X } from "lucide-react";
import { Button } from "../shadcn/button";
import { Popover, PopoverContent, PopoverTrigger } from "../shadcn/popover";

interface GuideTile {
  src: string;
  alt: string;
  valid: boolean;
  tag?: string;
}

const GUIDE_TILES: readonly GuideTile[] = [
  {
    src: "/guide/product-upload/angle-1-front.webp",
    alt: "正确示例：完整多视角首张主参考图",
    valid: true,
    tag: "首张",
  },
  {
    src: "/guide/product-upload/angle-2-tilt.webp",
    alt: "正确示例：同一商品侧面视角原图",
    valid: true,
  },
  {
    src: "/guide/product-upload/angle-3-back.webp",
    alt: "正确示例：同一商品背面视角原图",
    valid: true,
  },
  {
    src: "/guide/product-upload/bad-1-partial.webp",
    alt: "错误示例：首张仅局部特写",
    valid: false,
    tag: "首张非局部",
  },
  {
    src: "/guide/product-upload/bad-2-blurry.webp",
    alt: "错误示例：画面模糊不清",
    valid: false,
    tag: "模糊",
  },
  {
    src: "/guide/product-upload/bad-3-collage.webp",
    alt: "错误示例：多图拼贴或带局部放大框",
    valid: false,
    tag: "拼图",
  },
];

export function ProductImageGuideTip({ label }: { label: string }) {
  const id = useId();
  const [mode, setMode] = useState<"hover" | "pinned" | null>(null);
  return <Popover open={!!mode} onOpenChange={open => { if (!open) setMode(null); }}>
    <PopoverTrigger asChild>
      <Button type="button" variant="ghost" size="icon" className="size-6 text-muted-foreground" aria-label={label}
        aria-controls={mode ? id : undefined} aria-describedby={mode ? id : undefined}
        onPointerEnter={event => { if (event.pointerType === "mouse" && !mode) setMode("hover"); }}
        onPointerLeave={() => { if (mode === "hover") setMode(null); }}
        onClick={event => {
          event.preventDefault();
          setMode(mode === "pinned" ? null : "pinned");
        }}>
        <CircleHelp />
      </Button>
    </PopoverTrigger>
    <PopoverContent id={id} role="tooltip" align="start" collisionPadding={12}
      onOpenAutoFocus={event => event.preventDefault()} onCloseAutoFocus={event => event.preventDefault()}
      className="max-h-[calc(100dvh-24px)] w-[min(348px,calc(100vw-24px))] overflow-auto rounded-xl text-sm">
      <p className="m-0">1.可上传同一商品的多视角原图，帮助 AI 更准确还原商品细节。</p>
      <p className="pt-1 pb-3">2.最多支持 6 张图片，第一张将作为主图重点参考，建议选择角度最全的一张。</p>
      <div className="grid grid-cols-3 gap-2">
        {GUIDE_TILES.map(tile => (
          <figure key={tile.src} className="relative m-0 aspect-square overflow-hidden rounded-lg bg-muted">
            <img className="size-full object-cover" src={tile.src} alt={tile.alt} />
            <span role="img" aria-label={tile.valid ? "推荐" : "不推荐"}
              className="absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-destructive text-white aria-[label=推荐]:bg-emerald-600">
              {tile.valid ? <Check size={14} /> : <X size={14} />}
            </span>
            {tile.tag && <figcaption className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-xs text-white">{tile.tag}</figcaption>}
          </figure>
        ))}
      </div>
    </PopoverContent>
  </Popover>;
}
