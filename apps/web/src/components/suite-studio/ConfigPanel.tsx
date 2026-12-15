import { suiteConfigSchema } from "@picagent/shared/creation-schemas";
import { useZodForm } from "../../lib/form";
import { Button } from "../shadcn/button";
import { Textarea } from "../shadcn/textarea";
import { Badge } from "../shadcn/badge";
import { useGuestPreview } from "../GuestPreviewEmptyState";
import { type OriginalPreview } from "../../hooks/usePendingOriginals";
import { ResolutionCostNote } from "../ResolutionCostNote";
import { Fragment, useId, useRef, useState } from "react";
import type { ApiPlatformProfile } from "../../api/client";
import type { ImageOptions } from "@picagent/shared/model-settings";
import {
  SUITE_CATEGORY_GROUPS,
  SUITE_IMAGE_LIMITS,
  type SuiteCategoryGroupCode,
} from "@picagent/shared/suite-categories";
import { SUPPORTED_OUTPUT_LANGUAGES } from "@picagent/shared/workbench-delivery";
import { requiresPureWhiteMainImage } from "@picagent/shared/platform-main-background";
import { VISUAL_STYLES } from "@picagent/shared/selling-point-layouts";
import { ProductCardPickerModal, ProductCardTrigger } from "../product-card-picker/ProductCardPickerModal";
import { SelectedProductCardBar } from "../product-card-picker/SelectedProductCardBar";
import { toSelectedProductCardSummary } from "../product-card-picker/types";
import { StudioProductImageUpload } from "./StudioProductImageUpload";
import { InfoTip } from "../ui/InfoTip";
import { totalImages, type Config } from "./studio";
import { SellingPointLayoutModal } from "./SellingPointLayoutModal";

const sellingPointsPlaceholder = `建议包含以下信息生成更精准：
1.产品名称
2.核心卖点
3.适用人群
4.期望场景
5.具体参数`;

const supplementalSellingPointsPlaceholder =
  "客观商品事实将由所选商品信息卡自动注入；可在此补充本次画面侧重点、构图色调偏好或额外说明";

interface Props {
  config: Config;
  update: (patch: Partial<Config>) => void;
  platforms: ApiPlatformProfile[];
  options: ImageOptions;
  images: OriginalPreview[];
  reorder?: (from: string, to: string) => void;
  busy: boolean;
  canUpload: boolean;
  upload: (files: File[]) => void;
  onUploadError: (message: string) => void;
  remove: (image: OriginalPreview) => void;
  generate: () => void;
}
export function ConfigPanel({
  config: c,
  reorder,
  update,
  platforms,
  options,
  images,
  busy,
  canUpload,
  upload,
  onUploadError,
  remove,
  generate,
}: Props) {
  const form = useZodForm(suiteConfigSchema, { values: c });
  const { guest } = useGuestPreview();
  const [showLayouts, setShowLayouts] = useState(false);
  const [showProductCardPicker, setShowProductCardPicker] = useState(false);
  const platformSelectId = useId();
  const sellingPointsHelpId = useId();
  const layoutsHelpId = useId();
  const layoutCountId = useId();
  const layoutEntry = useRef<HTMLButtonElement>(null);
  const profile = platforms.find((p) => p.code === c.platform);
  const pureWhiteMain = requiresPureWhiteMainImage(profile);
  const count = totalImages(c);
  const hasProductCard = Boolean(c.productCardId && c.productCardSummary);
  function closeLayouts() {
    setShowLayouts(false);
    requestAnimationFrame(() => layoutEntry.current?.focus({ preventScroll: true }));
  }
  function select(
    label: string,
    key: "targetMarket" | "outputLanguage" | "aspectRatio" | "size" | "visualStyle",
    choices: readonly (string | { value: string; label: string })[],
  ) {
    return (
      <label className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
        {label}
        <select aria-label={label} value={c[key]} onChange={(e) => update({ [key]: e.target.value })}>
          {choices.map((choice) => {
            const { value, label } = typeof choice === "string" ? { value: choice, label: choice } : choice;
            return <option key={value} value={value}>{label}</option>;
          })}
        </select>
      </label>
    );
  }
  return (
    <aside className="flex min-h-0 flex-col border-0 border-r border-solid border-border bg-card [&_h2]:text-sm [&_section]:grid [&_section]:gap-2.5 [&_select]:h-9 [&_select]:w-full [&_select]:rounded-md [&_select]:border [&_select]:border-solid [&_select]:border-input [&_select]:bg-card [&_select]:px-2 [&_select]:text-foreground [&_small]:text-xs [&_small]:text-muted-foreground" aria-label="套图配置">
      <fieldset className="m-0 flex min-w-0 flex-1 flex-col gap-5 border-0 p-5 lg:overflow-y-auto [&>section]:shrink-0" disabled={busy}>
        <h1 className="text-lg">商品套图</h1>
        <StudioProductImageUpload reorder={reorder} images={images} busy={busy} canUpload={canUpload} upload={upload} onUploadError={onUploadError} remove={remove} />
        <section>
          <h2>生成设置</h2>
          <div className="grid grid-cols-[1.5fr_1fr] gap-3 [&_select]:text-sm!">
            <div className="grid gap-1.5">
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <label htmlFor={platformSelectId}>平台</label>
                {profile && (
                  <InfoTip
                    label="主图背景规范说明"
                    title="平台主图规范"
                    align="start"
                    content={
                      pureWhiteMain
                        ? "国际站主图将按纯白背景规范生成，数量以主图配置为准。"
                        : "国内站主图按场景策略生成，不强制白底。"
                    }
                  />
                )}
              </div>
              <select
                id={platformSelectId}
                aria-label="平台"
                value={c.platform}
                onChange={(e) => update({ platform: e.target.value })}
              >
                {platforms.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            {select("目标市场", "targetMarket", ["美国", "中国", "英国", "德国", "法国", "日本", "其他"])}
            {select("语言", "outputLanguage", SUPPORTED_OUTPUT_LANGUAGES)}
            {select("比例", "aspectRatio", options.aspectRatios)}
            {select("视觉风格", "visualStyle", VISUAL_STYLES.map(({ id, name }) => ({ value: id, label: name })))}
            {select("分辨率", "size", options.sizes)}
          </div>
          <ResolutionCostNote size={c.size} className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900" />
        </section>
        <section>
          {hasProductCard && c.productCardSummary ? (
            <SelectedProductCardBar
              card={c.productCardSummary}
              disabled={busy}
              onChangeCard={() => setShowProductCardPicker(true)}
              onRemove={() =>
                update({
                  productCardId: null,
                  productCardSummary: null,
                  productCardSnapshot: null,
                })
              }
            />
          ) : (
            <ProductCardTrigger disabled={busy} onClick={() => setShowProductCardPicker(true)} />
          )}
          <div className="flex items-center gap-1">
            <h2>{hasProductCard ? "补充卖点 & 本次生成要求（选填）" : "商品卖点 & 生成要求"}</h2>
            <InfoTip
              id={sellingPointsHelpId}
              label="商品卖点填写说明"
              title={hasProductCard ? "商品卡自动注入说明" : "填写说明"}
              align="start"
              content={
                hasProductCard
                  ? "客观商品事实已由所选商品信息卡自动注入；此处仅填写本次画面的侧重点、构图色调偏好或额外说明。"
                  : "建议逐行填写产品名称、核心卖点、适用人群、期望场景和具体参数。请填写已确认的商品事实，不确定的信息可留空。"
              }
            />
          </div>
          <Textarea className="resize-y text-sm! leading-5!"
            rows={6}
            aria-label="商品卖点与生成要求"
            placeholder={hasProductCard ? supplementalSellingPointsPlaceholder : sellingPointsPlaceholder}
            value={c.sellingPoints}
            onChange={(e) => update({ sellingPoints: e.target.value })}
          />
        </section>
        <section>
          <h2>套图结构配置</h2>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
            {(["smart", "custom"] as const).map((mode) => (
              <button className="cursor-pointer rounded-md border-0 bg-transparent py-1.5 aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:shadow-sm" key={mode} aria-pressed={c.mode === mode} onClick={() => update({ mode })}>
                {mode === "smart" ? "智能匹配" : "自定义配置"}
              </button>
            ))}
          </div>
          {c.mode === "smart" ? (
            <>
              <p className="text-xs text-muted-foreground">根据商品原图与可用事实，智能规划主图及最多 6 张详情图。</p>
              <Button ref={layoutEntry} variant="outline" size="sm" type="button" aria-haspopup="dialog" onClick={() => setShowLayouts(true)}>
                预览 / 指定卖点图版式
              </Button>
            </>
          ) : (
            (Object.keys(SUITE_CATEGORY_GROUPS) as SuiteCategoryGroupCode[]).map((key) => {
              const group = SUITE_CATEGORY_GROUPS[key],
                name = key === "main" && pureWhiteMain ? SUITE_CATEGORY_GROUPS.main.whiteName : key === "other" ? "其他" : group.name;
              const value = c.counts[key];
              const max =
                key === "main"
                  ? SUITE_IMAGE_LIMITS.main.max
                  : key === "other"
                    ? group.categories.length
                    : SUITE_IMAGE_LIMITS.detail.max;
              const step = (delta: number) => {
                const nextCount = value + delta;
                update({
                  counts: { ...c.counts, [key]: nextCount },
                  ...(key === "selling_points" && nextCount < c.sellingPointLayouts.length && {
                    sellingPointLayouts: c.sellingPointLayouts.slice(0, nextCount),
                  }),
                });
              };
              return (
                <Fragment key={key}>
                  <div className="flex items-center justify-between gap-3 py-1 [&_small]:block">
                    <div>
                      <strong>{name}</strong>
                      {key === "other" && <Badge className="ml-1" variant="secondary">AI智能匹配</Badge>}
                      <small>
                        {group.description}
                        {key === "other" ? "，张数为上限。" : ""}
                      </small>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 [&_output]:min-w-4 [&_output]:text-center">
                      <Button variant="outline" size="sm"
                        aria-label={"减少" + name}
                        disabled={value <= (key === "main" ? 1 : 0)}
                        onClick={() => step(-1)}
                      >
                        −
                      </Button>
                      <output aria-label={name + "张数"}>{value}</output>
                      <Button variant="outline" size="sm"
                        aria-label={"增加" + name}
                        disabled={
                          value >= max ||
                          count >= SUITE_IMAGE_LIMITS.total.max ||
                          (key !== "main" && count - c.counts.main >= SUITE_IMAGE_LIMITS.detail.max)
                        }
                        onClick={() => step(1)}
                      >
                        ＋
                      </Button>
                    </div>
                  </div>
                  {key === "selling_points" && c.sellingPointLayouts.length > 0 && value <= c.sellingPointLayouts.length && (
                    <p role="status" className="rounded-md bg-amber-50 p-2 text-xs text-amber-900">
                      {value < c.sellingPointLayouts.length
                        ? `已选版式超过当前张数，仅使用前 ${value} 个。可打开版式选择调整顺序。`
                        : "再减少 1 张卖点图将移除最后一个已选版式。"}
                    </p>
                  )}
                  {key === "selling_points" && (
                    <Button variant="outline" size="sm"
                      type="button"
                      ref={layoutEntry}
                      className="h-auto justify-start gap-2 py-2 text-left [&_small]:block"
                      aria-label="选择卖点图版式参考"
                      aria-describedby={c.sellingPointLayouts.length ? `${layoutsHelpId} ${layoutCountId}` : layoutsHelpId}
                      aria-haspopup="dialog"
                      disabled={value === 0 && !c.sellingPointLayouts.length}
                      onClick={() => setShowLayouts(true)}
                    >
                      <span className="mr-auto">
                        <strong>选择卖点图版式参考</strong>
                        <small id={layoutsHelpId}>每种版式用于一张卖点图</small>
                      </span>
                      {c.sellingPointLayouts.length > 0 && (
                        <span id={layoutCountId} className="rounded bg-muted px-1 text-xs">已选 {c.sellingPointLayouts.length} 个版式</span>
                      )}
                      <span className="text-lg" aria-hidden="true">›</span>
                    </Button>
                  )}
                </Fragment>
              );
            })
          )}
        </section>
        <section>
          <h2>附加功能</h2>
          <label className="flex cursor-pointer items-center justify-between gap-2 [&_input]:size-4 [&_input]:accent-primary">
            商品上架文案生成
            <input
              type="checkbox"
              checked={c.listingCopy}
              onChange={(e) => update({ listingCopy: e.target.checked })}
            />
          </label>
        </section>
      </fieldset>
      {showLayouts && (
        <SellingPointLayoutModal
          selectedIds={c.mode === "smart" ? [] : c.sellingPointLayouts}
          smartCapacity={c.mode === "smart" ? Math.max(0, Math.min(
            SUITE_IMAGE_LIMITS.detail.max, SUITE_IMAGE_LIMITS.total.max - c.counts.main,
          ) - c.counts.lifestyle - c.counts.other) : undefined}
          maxCount={c.counts.selling_points}
          close={closeLayouts}
          apply={(sellingPointLayouts) => {
            update({
              sellingPointLayouts,
              ...(c.mode === "smart" && sellingPointLayouts.length > 0 && {
                mode: "custom",
                counts: { ...c.counts, selling_points: Math.max(c.counts.selling_points, sellingPointLayouts.length) },
              }),
            });
            closeLayouts();
          }}
        />
      )}
      <ProductCardPickerModal
        open={showProductCardPicker}
        selectedCardId={c.productCardId}
        onClose={() => setShowProductCardPicker(false)}
        onConfirm={(card) =>
          update({
            productCardId: card.id,
            productCardSummary: toSelectedProductCardSummary(card),
            productCardSnapshot: null,
          })
        }
      />
      <footer className="shrink-0 border-0 border-t border-solid border-border p-4">
        <Button className="w-full" size="lg" disabled={busy || !guest && (!images.length || !profile)} onClick={form.handleSubmit(generate, () => onUploadError("请检查套图配置。"))}>
          {c.listingCopy ? "一键生成套图与商品上架文案" : "一键生成套图"}（{count}张）
        </Button>
      </footer>
    </aside>
  );
}
