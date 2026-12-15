import { useState } from "react";
import type { LayoutBox, SellingPointLayout } from "@picagent/shared/selling-point-layouts";
import { Button } from "../shadcn/button";
import { StudioDialog } from "./StudioDialog";

type Ratio = keyof SellingPointLayout["variants"];

function LayoutGuide({ layout, ratio, fallback }: { layout: SellingPointLayout; ratio: Ratio; fallback: boolean }) {
  const { heroBox, titleBox, subtitleBox, featureBoxes, zoomBox, panelBoxes } = layout.variants[ratio];
  const boxes: (LayoutBox | undefined)[] = [...(panelBoxes ?? []), heroBox, titleBox, subtitleBox, zoomBox, ...(featureBoxes ?? [])];
  return (
    <svg
      className={`absolute inset-y-0 left-1/2 h-full -translate-x-1/2 ${ratio === "3:4" ? "w-3/4" : "w-full"} ${fallback ? "bg-muted text-muted-foreground" : "border-2 border-white text-white shadow-[0_0_0_100vmax_#0007]"}`}
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {boxes.map((box, index) => box && (
        <rect key={index} x={box[0] * 100} y={box[1] * 100} width={box[2] * 100} height={box[3] * 100}
          rx={box === zoomBox && layout.id === "scene_circle_zoom" ? 50 : 1}
          fill={fallback ? "currentColor" : "#000"} fillOpacity={fallback ? 0.2 : 0.1}
          stroke="currentColor" strokeWidth={0.4} strokeDasharray={fallback ? undefined : "1 0.6"} />
      ))}
    </svg>
  );
}

export function SellingPointLayoutPreview({
  layout, thumbnail = false, ratio,
}: { layout: SellingPointLayout; thumbnail?: boolean; ratio?: Ratio }) {
  const [failedSrc, setFailedSrc] = useState<string>();
  const failed = failedSrc === layout.previewImage;
  return (
    <span className={thumbnail ? "size-12 shrink-0" : "grid gap-2"}>
      {!thumbnail && (
        <span className="flex min-h-6 flex-wrap items-center gap-1 pr-8 text-xs">
          <span className="rounded bg-muted px-1.5 py-1 text-muted-foreground">{failed ? "版式示意" : "版式示例"}</span>
          {!layout.autoEligible && <span className="rounded bg-amber-50 px-1.5 py-1 text-amber-900">仅手动指定</span>}
        </span>
      )}
      <span className="relative block aspect-square w-full overflow-hidden rounded-lg bg-muted">
        {!failed && (
          <img className="aspect-square w-full object-cover" src={layout.previewImage}
            alt={thumbnail ? "" : `${layout.name}版式示例`} onError={() => setFailedSrc(layout.previewImage)} />
        )}
        {(failed || ratio) && <LayoutGuide layout={layout} ratio={ratio ?? "1:1"} fallback={failed} />}
      </span>
    </span>
  );
}

export function SellingPointLayoutZoom({ layout, close }: { layout: SellingPointLayout; close: () => void }) {
  const [ratio, setRatio] = useState<Ratio>();
  return (
    <StudioDialog title={layout.name} close={close} wide className="max-w-[min(850px,calc(100dvh-180px))]">
      <SellingPointLayoutPreview layout={layout} ratio={ratio} />
      <div className="flex flex-wrap items-center justify-center gap-2" role="group" aria-label="比例示意">
        {([undefined, "1:1", "3:4"] as const).map(value => (
          <Button key={value ?? "original"} type="button" aria-pressed={ratio === value}
            variant={ratio === value ? "default" : "outline"} onClick={() => setRatio(value)}>
            {value ? `${value} 框线` : "原图"}
          </Button>
        ))}
      </div>
    </StudioDialog>
  );
}
