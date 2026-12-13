import { replicaSchema } from "@picagent/shared/creation-schemas";
import { useZodForm } from "../../lib/form";
import { Button } from "../../components/shadcn/button";
import { Input } from "../../components/shadcn/input";
import { Textarea } from "../../components/shadcn/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../../components/shadcn/tooltip";
import { useGuestPreview } from "../../components/GuestPreviewEmptyState";
import { useId, useState, type DragEvent } from "react";
import type { ImageOptions } from "@picagent/shared/model-settings";
import { ProductCardPickerModal, ProductCardTrigger } from "../../components/product-card-picker/ProductCardPickerModal";
import { SelectedProductCardBar } from "../../components/product-card-picker/SelectedProductCardBar";
import { toSelectedProductCardSummary } from "../../components/product-card-picker/types";
import { ProductImageGuideTip } from "../../components/product-image-guide/ProductImageGuideTip";
import { InfoTip } from "../../components/ui/InfoTip";
import {
  allowedReplicaSizes,
  charCount,
  getReplicaSubmitState,
  needsNoProductWarning,
  REPLICA_CLONE_LEVEL_OPTIONS,
  REPLICA_LANGUAGE_OPTIONS,
  REPLICA_MAX_PRODUCTS,
  REPLICA_MAX_REFERENCES,
  REPLICA_REMARK_MAX_LENGTH,
  REPLICA_SCENE_OPTIONS,
  REPLICA_UNIFIED_REQUIREMENT_MAX_LENGTH,
  type ReplicaConfigDraft,
  type ReplicaProductDraft,
  type ReplicaReferenceDraft,
} from "./replica-types";

// Validate the form separately so image bytes stay out of React Hook Form.
const configSchema = replicaSchema.omit({ references: true, products: true });

export interface ReplicaConfigPanelProps {
  onError: (notice: string) => void;
  references: ReplicaReferenceDraft[];
  products: ReplicaProductDraft[];
  config: ReplicaConfigDraft;
  imageOptions: ImageOptions;
  submitting: boolean;
  refNotice: string;
  productNotice: string;
  onAddReferences: (files: File[]) => void;
  onRemoveReference: (localId: string) => void;
  onMoveReference: (fromIndex: number, toIndex: number) => void;
  onUpdateReferenceRemark: (localId: string, remark: string) => void;
  onAddProductFiles: (files: File[]) => void;
  onRemoveProduct: (localId: string) => void;
  onMoveProduct: (fromIndex: number, toIndex: number) => void;
  onUpdateConfig: (patch: Partial<ReplicaConfigDraft>) => void;
  onSubmit: () => void;
}

export function ReplicaConfigPanel({
  references,
  products,
  config,
  imageOptions,
  submitting,
  refNotice,
  productNotice,
  onAddReferences,
  onRemoveReference,
  onMoveReference,
  onUpdateReferenceRemark,
  onAddProductFiles,
  onRemoveProduct,
  onMoveProduct,
  onUpdateConfig,
  onSubmit, onError,
}: ReplicaConfigPanelProps) {
  const form = useZodForm(configSchema, { values: { ...config } });
  const { guest } = useGuestPreview();
  const readingImages = [...references, ...products].some(item => item.status === "reading");
  const [refDragging, setRefDragging] = useState(false);
  const [productDragging, setProductDragging] = useState(false);
  const [dragRefIndex, setDragRefIndex] = useState<number | null>(null);
  const [productCardPickerOpen, setProductCardPickerOpen] = useState(false);
  const [hoveredLevel, setHoveredLevel] = useState<string | null>(null);
  const styleUnifiedId = useId();

  const validRefCount = references.filter((item) => item.status === "ready").length;
  const validProductCount = products.filter((item) => item.status === "ready").length;
  const sizes = allowedReplicaSizes(imageOptions);
  const showStyleUnified = validRefCount >= 2;
  const showNoProductWarning = needsNoProductWarning(config.sceneType, validProductCount);
  const submitState = getReplicaSubmitState(references, products, config, submitting);
  const unifiedCount = charCount(config.unifiedRequirement);
  const hasProductCard = Boolean(config.productCardId && config.productCardSummary);

  const handleRefCardDrop = (targetIndex: number) => (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    if (dragRefIndex === null || dragRefIndex === targetIndex) {
      setDragRefIndex(null);
      return;
    }
    onMoveReference(dragRefIndex, targetIndex);
    setDragRefIndex(null);
  };

  return (
    <aside className="flex min-h-0 min-w-0 flex-col border-0 border-r border-solid border-border bg-card [&_h2]:m-0 [&_h2]:text-sm [&_section]:grid [&_section]:gap-2.5 [&_select]:h-9 [&_select]:w-full [&_select]:rounded-md [&_select]:border [&_select]:border-solid [&_select]:border-input [&_select]:bg-card [&_select]:px-2 [&_select]:text-sm [&_select]:text-foreground [&_small]:text-xs [&_small]:text-muted-foreground" aria-label="复刻配置">
      <fieldset className="m-0 flex min-h-0 min-w-0 flex-1 flex-col gap-5 border-0 p-5 lg:overflow-y-auto [&>section]:shrink-0 min-[700px]:max-lg:p-3" disabled={submitting}>
        <h1 className="m-0 text-lg">爆品图复刻</h1>

        <section>
          <h2>
            参考图 <small>{references.length} / {REPLICA_MAX_REFERENCES}</small>
          </h2>
          <div
            className="rounded-lg data-[dragging=true]:ring-2 data-[dragging=true]:ring-primary" data-dragging={refDragging}
            onDragOver={(event) => {
              event.preventDefault();
              setRefDragging(true);
            }}
            onDragLeave={() => setRefDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setRefDragging(false);
              if (!submitting && event.dataTransfer.files.length) {
                onAddReferences(Array.from(event.dataTransfer.files));
              }
            }}
          >
            <label className="relative grid h-20 cursor-pointer place-content-center overflow-hidden rounded-lg border border-dashed border-input bg-background px-2 text-center text-xs text-muted-foreground hover:border-primary focus-within:ring-2 has-disabled:opacity-50">
              <span>＋ 上传参考图（支持拖拽或多选，1–6 张）</span>
              <input
                className="absolute inset-0 size-full cursor-pointer opacity-0" type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label="上传参考图"
                multiple
                disabled={submitting || references.length >= REPLICA_MAX_REFERENCES}
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  if (files.length) onAddReferences(files);
                  event.target.value = "";
                }}
              />
            </label>
          </div>
          <p className="m-0 text-xs leading-relaxed text-muted-foreground">
            请确认已获得参考图的合法使用授权；品牌、Logo、参数等不会被复刻
          </p>
          {refNotice && (
            <p className="m-0 text-xs text-amber-800" role="status">
              {refNotice}
            </p>
          )}
          {references.length > 0 && (
            <ol className="m-0 grid min-w-0 list-none gap-2 p-0" aria-label="已上传参考图">
              {references.map((item, index) => {
                const remarkLen = charCount(item.remark);
                const overLimit = remarkLen > REPLICA_REMARK_MAX_LENGTH;
                return (
                  <li
                    key={item.localId}
                    className="flex min-w-0 items-start gap-2 rounded-lg border border-solid border-border p-2 data-[error=true]:border-destructive"
                    data-error={item.status === "error"}
                    draggable={!submitting}
                    onDragStart={() => setDragRefIndex(index)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={handleRefCardDrop(index)}
                    onDragEnd={() => setDragRefIndex(null)}
                    data-ref-item
                  >
                    <div className="relative grid size-14 shrink-0 place-items-center overflow-hidden rounded-md bg-muted [&_img]:size-full [&_img]:object-contain">
                      {item.previewUrl ? (
                        <img src={item.previewUrl} alt={item.filename} />
                      ) : (
                        <span className="text-muted-foreground">{item.status === "reading" ? "…" : "!"}</span>
                      )}
                      <span className="absolute top-0 left-0 rounded-br-md bg-black/70 px-1.5 text-xs text-white">{index + 1}</span>
                    </div>
                    <div className="grid min-w-0 flex-1 gap-1.5">
                      <div className="flex min-w-0 items-center justify-between gap-1">
                        <strong role="heading" aria-level={3} className="min-w-0 truncate text-xs" title={item.filename}>{item.filename}</strong>
                        <div role="group" aria-label="参考图操作" className="flex shrink-0 [&_button]:size-5 [&_button]:border-0 [&_button]:bg-transparent [&_button]:p-0">
                          <Button variant="outline"
                            type="button"
                            aria-label={`上移参考图 ${index + 1}`}
                            disabled={index === 0}
                            onClick={() => onMoveReference(index, index - 1)}
                          >
                            ↑
                          </Button>
                          <Button variant="outline"
                            type="button"
                            aria-label={`下移参考图 ${index + 1}`}
                            disabled={index === references.length - 1}
                            onClick={() => onMoveReference(index, index + 1)}
                          >
                            ↓
                          </Button>
                          <Button variant="outline"
                            type="button"
                            aria-label={`移除参考图 ${item.filename}`}
                            onClick={() => onRemoveReference(item.localId)}
                          >
                            ×
                          </Button>
                        </div>
                      </div>
                      {item.status === "reading" ? (
                        <small className="text-muted-foreground">正在读取图片…</small>
                      ) : item.status === "error" ? (
                        <small className="text-destructive!" role="alert">
                          {item.error ?? "图片处理失败"}
                        </small>
                      ) : (
                        <div className="flex min-w-0 items-center gap-1.5">
                          <Input
                            type="text" className="min-w-0 px-2 text-xs" aria-invalid={overLimit}
                            aria-label={`单张参考要求 ${index + 1}`}
                            maxLength={REPLICA_REMARK_MAX_LENGTH}
                            placeholder="单张参考要求（选填，≤200字）"
                            value={item.remark}
                            onChange={(event) => onUpdateReferenceRemark(item.localId, event.target.value)}
                          />
                          <small className="shrink-0 tabular-nums data-[invalid=true]:text-destructive!" data-invalid={overLimit}>
                            {remarkLen}/{REPLICA_REMARK_MAX_LENGTH}
                          </small>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        <section>
          <div className="mb-2 flex items-center justify-between gap-2 [&_h2]:m-0!">
            <div className="inline-flex min-w-0 items-center gap-1">
              <h2>产品原图（选填）</h2>
              <ProductImageGuideTip label="产品原图上传说明" />
            </div>
            <small>{products.length} / {REPLICA_MAX_PRODUCTS}</small>
          </div>
          <div
            className="grid grid-cols-3 gap-2 rounded-lg data-[dragging=true]:ring-2 data-[dragging=true]:ring-primary" data-dragging={productDragging}
            onDragOver={(event) => {
              event.preventDefault();
              setProductDragging(true);
            }}
            onDragLeave={() => setProductDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setProductDragging(false);
              if (!submitting && event.dataTransfer.files.length) {
                onAddProductFiles(Array.from(event.dataTransfer.files));
              }
            }}
          >
            {products.map((item, index) => {
              const title = item.filename;
              return (
                <div
                  className="relative grid aspect-square min-w-0 place-items-center overflow-hidden rounded-lg bg-muted data-[error=true]:ring-1 data-[error=true]:ring-destructive [&_img]:size-full [&_img]:object-contain"
                  data-error={item.status === "error"}
                  key={item.localId}
                  data-product-item
                >
                  {item.previewUrl ? (
                    <img alt={title} src={item.previewUrl} />
                  ) : (
                    <span className="text-muted-foreground">{item.status === "reading" ? "…" : "!"}</span>
                  )}
                  <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1 text-xs text-white">本地</span>
                  <div role="group" aria-label="产品图操作" className="absolute top-1 right-1 flex gap-1 [&_button]:size-5 [&_button]:rounded-full [&_button]:border-0 [&_button]:bg-black/70 [&_button]:p-0 [&_button]:text-white!">
                    {index > 0 && (
                      <Button variant="outline"
                        type="button"
                        aria-label={`左移产品图 ${title}`}
                        onClick={() => onMoveProduct(index, index - 1)}
                      >
                        ←
                      </Button>
                    )}
                    <Button variant="outline"
                      type="button"
                      aria-label={`移除产品图 ${title}`}
                      onClick={() => onRemoveProduct(item.localId)}
                    >
                      ×
                    </Button>
                  </div>
                </div>
              );
            })}
            {products.length < REPLICA_MAX_PRODUCTS && (
              <label className="relative col-span-3 grid h-20 cursor-pointer place-content-center justify-items-center overflow-hidden rounded-lg border border-dashed border-input bg-background text-xs text-muted-foreground hover:border-primary focus-within:ring-2 not-first:col-span-1 not-first:aspect-square not-first:h-auto [&_b]:text-xl">
                <b>＋</b>上传产品图
                <input
                  className="absolute inset-0 size-full cursor-pointer opacity-0" type="file"
                  accept="image/png,image/jpeg,image/webp"
                  aria-label="上传产品原图"
                  multiple
                  onChange={(event) => {
                    const files = Array.from(event.target.files ?? []);
                    if (files.length) onAddProductFiles(files);
                    event.target.value = "";
                  }}
                />
              </label>
            )}
          </div>
          {productNotice && (
            <p className="m-0 text-xs text-amber-800" role="status">
              {productNotice}
            </p>
          )}
          {showNoProductWarning && (
            <div className="rounded-md bg-amber-50 p-2 text-xs text-amber-900" role="alert">
              未上传产品图，结果仅作风格示意
            </div>
          )}
        </section>

        <section>
          <h2>复刻类型</h2>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-3" role="radiogroup" aria-label="复刻类型">
            {REPLICA_SCENE_OPTIONS.map((option) => {
              const checked = config.sceneType === option.value;
              return (
                <Button variant="outline"
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  className="px-2 text-xs aria-checked:border-primary aria-checked:bg-accent aria-checked:text-primary"
                  onClick={() => onUpdateConfig({ sceneType: option.value })}
                >
                  {option.label}
                </Button>
              );
            })}
          </div>
        </section>

        <section>
          <h2>复刻程度</h2>
          <TooltipProvider delayDuration={150} disableHoverableContent>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="复刻程度">
            {REPLICA_CLONE_LEVEL_OPTIONS.map((option) => {
              const checked = config.cloneLevel === option.value;
              return (
                <Tooltip key={option.value} open={hoveredLevel === option.value}>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      className="grid h-full content-start gap-1 p-3 text-left aria-checked:border-primary aria-checked:bg-accent"
                      onPointerEnter={() => setHoveredLevel(option.value)}
                      onPointerLeave={() => setHoveredLevel(null)}
                      onFocus={() => setHoveredLevel(option.value)}
                      onBlur={() => setHoveredLevel(null)}
                      onClick={() => onUpdateConfig({ cloneLevel: option.value })}
                    >
                      <strong>{option.label}</strong>
                      <small className="leading-relaxed">{option.shortDesc}</small>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="pointer-events-none grid w-56 gap-2 p-3">
                    <img className="block w-full rounded-md" src={option.previewImage} alt={`${option.label}示意图`} />
                    <strong>{option.hoverTitle}</strong>
                    <p className="m-0 leading-relaxed">{option.hoverDesc}</p>
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </div>
          </TooltipProvider>
        </section>

        <section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2>统一复刻要求（选填）</h2>
            <small className={unifiedCount > REPLICA_UNIFIED_REQUIREMENT_MAX_LENGTH ? "text-destructive!" : undefined}>
              {unifiedCount} / {REPLICA_UNIFIED_REQUIREMENT_MAX_LENGTH}
            </small>
          </div>
          <Textarea
            rows={3}
            aria-label="统一复刻要求"
            maxLength={REPLICA_UNIFIED_REQUIREMENT_MAX_LENGTH}
            placeholder="例如：保持参考图版式、只替换商品"
            value={config.unifiedRequirement}
            onChange={(event) => onUpdateConfig({ unifiedRequirement: event.target.value })}
          />
        </section>

        <section>
          {hasProductCard && config.productCardSummary ? (
            <SelectedProductCardBar
              card={config.productCardSummary}
              disabled={submitting}
              onChangeCard={() => setProductCardPickerOpen(true)}
              onRemove={() =>
                onUpdateConfig({
                  productCardId: null,
                  productCardSummary: null,
                })
              }
            />
          ) : (
            <ProductCardTrigger disabled={submitting} onClick={() => setProductCardPickerOpen(true)} />
          )}
          <div className="mt-2 flex items-center gap-1">
            <h2>{hasProductCard ? "补充商品信息（选填）" : "商品信息（选填）"}</h2>
            <InfoTip
              label="事实来源说明"
              title="商品事实来源"
              align="start"
              content={
                hasProductCard
                  ? "客观商品事实由所选商品信息卡自动注入，并与此处补充说明合并作为本批次唯一事实来源。"
                  : "作为本批次新文案中参数、卖点、规格的唯一事实来源，未填写的参数不会编造。"
              }
            />
          </div>
          <Textarea
            rows={3}
            aria-label="商品信息"
            placeholder={
              hasProductCard
                ? "客观商品事实将由所选商品信息卡自动注入；可在此补充本次复刻特有的文案或卖点说明"
                : "填写商品名称、核心卖点、参数、规格等真实事实"
            }
            value={config.productInfo}
            onChange={(event) => onUpdateConfig({ productInfo: event.target.value })}
          />
        </section>

        {showStyleUnified && (
          <section>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1">
                <label htmlFor={styleUnifiedId}>输出风格保持一致</label>
                <InfoTip
                  label="风格统一说明"
                  title="多图统一调性"
                  align="start"
                  content="开启后整组参考图共享统一的配色与视觉调性。"
                />
              </span>
              <label className="inline-flex items-center [&_input]:size-4 [&_input]:accent-primary">
                <input
                  id={styleUnifiedId}
                  type="checkbox"
                  aria-label="输出风格保持一致"
                  checked={config.styleUnified}
                  onChange={(event) => onUpdateConfig({ styleUnified: event.target.checked })}
                />
              </label>
            </div>
          </section>
        )}

        <section>
          <h2>生成设置</h2>
          <div className="grid grid-cols-2 gap-3 [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_label]:text-xs [&_label]:text-muted-foreground">
            <label>
              输出语言
              <select
                aria-label="输出语言"
                value={config.language}
                onChange={(event) =>
                  onUpdateConfig({ language: event.target.value as ReplicaConfigDraft["language"] })
                }
              >
                {REPLICA_LANGUAGE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              比例
              <select
                aria-label="比例"
                value={config.ratio}
                onChange={(event) => onUpdateConfig({ ratio: event.target.value })}
              >
                <option value="reference">参考图比例</option>
                {imageOptions.aspectRatios.map((ratio) => (
                  <option key={ratio} value={ratio}>
                    {ratio}
                  </option>
                ))}
              </select>
            </label>
            <label>
              分辨率
              <select
                aria-label="分辨率"
                value={config.size}
                onChange={(event) => onUpdateConfig({ size: event.target.value })}
              >
                {sizes.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>
      </fieldset>

      <ProductCardPickerModal
        open={productCardPickerOpen}
        selectedCardId={config.productCardId}
        onClose={() => setProductCardPickerOpen(false)}
        onConfirm={(card) =>
          onUpdateConfig({
            productCardId: card.id,
            productCardSummary: toSelectedProductCardSummary(card),
          })
        }
      />

      <footer className="grid shrink-0 gap-2 border-0 border-t border-solid border-border p-4">
        {submitState.disabledReason && (
          <p className="m-0 text-xs leading-relaxed text-muted-foreground" data-submit-reason role="status">
            {submitState.disabledReason}
          </p>
        )}
        <Button size="lg"
          type="button"
          disabled={guest ? readingImages || submitting : !submitState.canSubmit}
          onClick={form.handleSubmit(onSubmit, () => onError("请检查复刻配置。"))}
        >
          {submitState.buttonLabel}
        </Button>
      </footer>
    </aside>
  );
}
