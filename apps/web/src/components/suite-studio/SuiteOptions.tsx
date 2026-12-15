import { useState, type ReactNode } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { requiresPureWhiteMainImage, SUITE_MARKET_LANGUAGES } from "@picagent/shared/platform-main-background";
import { SUITE_DOMAIN_OPTIONS } from "@picagent/shared/suite-domains";
import { VISUAL_STYLES, resolveVisualStyle } from "@picagent/shared/visual-styles";
import { SUPPORTED_OUTPUT_LANGUAGES } from "@picagent/shared/workbench-delivery";
import type { ImageOptions } from "@picagent/shared/model-settings";
import type { ApiPlatformProfile } from "../../api/client";
import { ResolutionCostNote } from "../ResolutionCostNote";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../shadcn/select";
import { InfoTip } from "../ui/InfoTip";
import type { Config } from "./studio";

const density = { standard: "标准", minimal: "精简", none: "无字" };
const markets = [...Object.keys(SUITE_MARKET_LANGUAGES), "其他"];

export function Palette({ colors }: { colors: readonly string[] }) {
  return <span className="inline-flex shrink-0 gap-0.5" aria-label={`色板 ${colors.join("、")}`}>
    {colors.map((color, i) => <span key={i} className="size-3 rounded-sm ring-1 ring-black/10 ring-inset" style={{ backgroundColor: color }} title={color} />)}
  </span>;
}

export function SuiteOptions({ config, update, platforms, options, busy }: {
  config: Config; update: (value: Partial<Config>) => void; platforms: ApiPlatformProfile[];
  options: ImageOptions; busy: boolean;
}) {
  const [advanced, setAdvanced] = useState(false);
  const profile = platforms.find(p => p.code === config.platform);
  const style = resolveVisualStyle(config.visualStyle);
  const domain = SUITE_DOMAIN_OPTIONS.find(item => item.code === config.productDomain);
  function select(
    label: string, key: "platform" | "targetMarket" | "outputLanguage" | "aspectRatio" | "size" | "productDomain",
    choices: readonly (string | { value: string; label: string })[], tip?: ReactNode,
  ) {
    const items = choices.map(choice => typeof choice === "string" ? { value: choice, label: choice } : choice);
    const value = config[key];
    return <div className="grid min-w-0 gap-1">
      <div className="flex items-center gap-1 text-xs text-muted-foreground">{label}{tip}</div>
      <Select value={value} disabled={busy} onValueChange={next => update({ [key]: next })}>
        <SelectTrigger aria-label={label} className="min-w-0 [&>span]:truncate">
          <SelectValue placeholder="请选择">{key === "outputLanguage" ? value : items.find(item => item.value === value)?.label ?? value}</SelectValue>
        </SelectTrigger>
        <SelectContent>{items.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
      </Select>
    </div>;
  }
  return <section>
    <div className="grid grid-cols-[1.5fr_1fr] gap-3">
      {select("平台", "platform", platforms.map(p => ({ value: p.code, label: p.name })), profile &&
        <InfoTip label="主图背景规范说明" title="平台主图规范" align="start" content={requiresPureWhiteMainImage(profile)
          ? "国际站主图将按纯白背景规范生成，数量以主图配置为准。" : "国内站主图按场景策略生成，不强制白底。"} />)}
      {select("语言", "outputLanguage", SUPPORTED_OUTPUT_LANGUAGES)}
    </div>
    <button type="button" aria-expanded={advanced} aria-label="高级设置" onClick={() => setAdvanced(!advanced)}
      className="flex cursor-pointer items-center gap-2 rounded-lg bg-muted/70 px-3 py-2 text-left text-xs hover:bg-muted">
      <SlidersHorizontal size={15} aria-hidden />
      <span className="grid flex-1 gap-1">
        <span><strong>高级设置</strong> · {config.targetMarket} · {config.aspectRatio} · {config.size}</span>
        <span className="flex flex-wrap items-center gap-1 text-muted-foreground">
          <Palette colors={style.palette} />{style.name} · {domain?.name} · {config.textOverlayMode === "none" ? "无字" : `${density[config.textOverlayMode]}文案`}
        </span>
      </span>
      <ChevronDown size={14} aria-hidden className={advanced ? "rotate-180" : ""} />
    </button>
    {advanced && <div className="grid gap-3 rounded-lg border border-border p-3">
      <div className="grid grid-cols-2 gap-2">
        {select("目标市场", "targetMarket", markets)}
        {select("品类偏好", "productDomain", SUITE_DOMAIN_OPTIONS.map(d => ({ value: d.code, label: d.name })))}
        {select("比例", "aspectRatio", options.aspectRatios)}
        {select("分辨率", "size", options.sizes)}
      </div>
      <div role="group" aria-label="视觉风格" className="grid grid-cols-2 gap-1.5 text-xs">
        <span className="col-span-full text-muted-foreground">视觉风格</span>
        {VISUAL_STYLES.map(item => <button type="button" key={item.id} aria-pressed={style.id === item.id}
          onClick={() => update({ visualStyle: item.id })} title={item.summary}
          className="flex cursor-pointer flex-wrap items-center gap-1.5 rounded-md border border-border px-2 py-2 hover:bg-muted aria-pressed:border-primary aria-pressed:bg-muted">
          <Palette colors={item.palette} />{item.name}
        </button>)}
      </div>
      <div role="group" aria-label="上图文案密度" className="grid gap-1.5 text-xs">
        <span className="text-muted-foreground">上图文案密度</span>
        <div className="grid grid-cols-3 rounded-lg bg-muted p-1">
          {(Object.keys(density) as Array<keyof typeof density>).map(mode => <button type="button" key={mode}
            className="cursor-pointer rounded-md py-1.5 aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:shadow-sm"
            aria-pressed={config.textOverlayMode === mode} onClick={() => update({ textOverlayMode: mode })}>{density[mode]}</button>)}
        </div>
        <small>{{ standard: "按版式排布标题和卖点标注", minimal: "卖点图与场景图只放一句简短主标题", none: "不添加文字和图标，保留商品原有印刷字" }[config.textOverlayMode]}</small>
      </div>
    </div>}
    <ResolutionCostNote size={config.size} className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900" />
  </section>;
}
