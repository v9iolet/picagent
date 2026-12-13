import { aplusPlanSchema } from "@picagent/shared/creation-schemas";
import { useZodForm } from "../../lib/form";
import { Button } from "../../components/shadcn/button";
import { Textarea } from "../../components/shadcn/textarea";
import { useGuestPreview } from "../../components/GuestPreviewEmptyState";
import { type OriginalPreview } from "../../hooks/usePendingOriginals";
import { useId, useState } from "react";
import {
  APLUS_MODULES, APLUS_MODULE_LIMITS, APLUS_PRODUCT_INFO_MAX_LENGTH, APLUS_SIZE_PRESETS, validateAplusSizePresets,
} from "@picagent/shared/aplus";
import { VISUAL_STYLES, resolveVisualStyle } from "@picagent/shared/selling-point-layouts";
import { SUPPORTED_OUTPUT_LANGUAGES } from "@picagent/shared/workbench-delivery";
import type { ApiPlatformProfile } from "../../api/client";
import { ProductCardPickerModal, ProductCardTrigger } from "../../components/product-card-picker/ProductCardPickerModal";
import { SelectedProductCardBar } from "../../components/product-card-picker/SelectedProductCardBar";
import { toSelectedProductCardSummary } from "../../components/product-card-picker/types";
import { StudioProductImageUpload } from "../../components/suite-studio/StudioProductImageUpload";
import { InfoTip } from "../../components/ui/InfoTip";
import { Icon } from "../../pages/shared";
import { configForPlatform, toggleSizePreset, type AplusConfig, type AplusDraft } from "./aplus-studio";

const markets = ["美国", "中国", "英国", "德国", "法国", "日本", "其他"];
const productInfoPlaceholder = "1. 产品名称\n2. 核心卖点\n3. 适用人群\n4. 期望场景\n5. 具体参数";
const infoLimit = APLUS_PRODUCT_INFO_MAX_LENGTH;

export function AplusConfigPanel({
  config, profiles, images, busy, blocked, submitting, aiWriting, aiWrite, stale, awaitingConfirmation,
  onChange, onUpload, reorder, onUploadError, onRemove, onAiWrite, onUndoAiWrite, onSubmit, onViewPlan,
}: {
  config: AplusConfig;
  profiles: ApiPlatformProfile[];
  images: OriginalPreview[];
  reorder?: (from: string, to: string) => void;
  busy: boolean;
  blocked: string;
  submitting: boolean;
  aiWriting: boolean;
  aiWrite: AplusDraft["aiWrite"];
  stale: boolean;
  awaitingConfirmation: boolean;
  onChange: (config: AplusConfig) => void;
  onUpload: (files: File[]) => void;
  onUploadError: (message: string) => void;
  onRemove: (image: OriginalPreview) => void;
  onAiWrite: () => void;
  onUndoAiWrite: () => void;
  onSubmit: () => void;
  onViewPlan: () => void;
}) {
  const form = useZodForm(aplusPlanSchema, { values: { ...config } });
  const { guest } = useGuestPreview();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [moduleNotice, setModuleNotice] = useState("");
  const infoId = useId();
  const disabledReason = blocked || (
    !images.length ? "请上传至少 1 张商品原图。"
      : (!config.productCard && !config.productInfo.trim()) ? "请选择商品信息卡或填写商品卖点。"
      : !config.modules.length ? "请至少选择 1 个模块。"
      : !config.sizePresets.length ? "请选择详情尺寸。"
      : ""
  );
  const submitText = stale ? "方案已失效，重新规划" : "生成策划方案";
  const profile = profiles.find(({ code }) => code === config.platform);
  const aiWriteDisabledReason = !images.length ? "请先上传商品原图，再使用 AI 帮写。"
    : !profile ? "请选择可用的平台。" : "";
  const sizeOptions = profile?.detailSizePresets.options.filter((option) =>
    validateAplusSizePresets([option], profile.detailSizePresets),
  ) as AplusConfig["sizePresets"] | undefined;

  return (
    <aside className="flex min-h-0 min-w-0 flex-col border-0 border-r border-solid border-border bg-card [&_h2]:m-0 [&_h2]:text-sm [&_section]:grid [&_section]:gap-2.5 [&_select]:h-9 [&_select]:w-full [&_select]:rounded-md [&_select]:border [&_select]:border-solid [&_select]:border-input [&_select]:bg-card [&_select]:px-2 [&_select]:text-sm [&_select]:text-foreground [&_small]:text-xs [&_small]:text-muted-foreground" aria-label="A+详情配置">
      <fieldset className="m-0 flex min-h-0 min-w-0 flex-1 flex-col gap-5 border-0 p-5 lg:overflow-y-auto [&>section]:shrink-0" disabled={busy}>
        <h1 className="m-0 text-lg">A+详情</h1>
        <StudioProductImageUpload reorder={reorder} images={images} busy={busy} canUpload upload={onUpload} onUploadError={onUploadError} remove={onRemove} />
        <section>
          <h2>生成设置</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-[minmax(0,1fr)_120px] [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_label]:text-xs [&_label]:text-muted-foreground">
            <label>
              平台
              <select aria-label="平台" value={config.platform} onChange={(event) => {
                const next = profiles.find(({ code }) => code === event.target.value);
                if (next) onChange(configForPlatform(config, next));
              }}>
                {!profile && <option value={config.platform}>{config.platform || "请选择平台"}</option>}
                {profiles.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
              </select>
            </label>
            <label>
              目标市场
              <select aria-label="目标市场" value={config.targetMarket} onChange={(event) => onChange({ ...config, targetMarket: event.target.value })}>
                {Array.from(new Set([...markets, config.targetMarket])).map((market) => <option key={market}>{market}</option>)}
              </select>
            </label>
            <label className="max-lg:col-span-2">
              输出语言
              <select aria-label="输出语言" value={config.language} onChange={(event) => onChange({ ...config, language: event.target.value })}>
                {SUPPORTED_OUTPUT_LANGUAGES.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
                <option value="none">不加文字</option>
              </select>
            </label>
            <label className="max-lg:col-span-2">
              视觉风格
              <select aria-label="视觉风格" value={config.visualStyle ?? "auto"}
                onChange={(event) => onChange({ ...config, visualStyle: resolveVisualStyle(event.target.value).id })}>
                {VISUAL_STYLES.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
          </div>
          <fieldset className="m-0 grid gap-2 border-0 p-0 [&_legend]:mb-2 [&_legend]:font-medium [&_label]:flex [&_label]:cursor-pointer [&_label]:items-center [&_label]:gap-2 [&_input]:accent-primary">
            <legend>详情尺寸</legend>
            {sizeOptions?.map((key) => {
              const preset = APLUS_SIZE_PRESETS[key];
              return (
                <label key={key} className="rounded-md border border-solid border-border p-2 has-checked:border-primary has-checked:bg-accent [&_small]:ml-auto">
                  <input
                    type="checkbox"
                    checked={config.sizePresets.includes(key)}
                    onChange={() => onChange({ ...config, sizePresets: toggleSizePreset(config.sizePresets, key) })}
                  />
                  {preset.name}{preset.deliverySize && <small>{preset.deliverySize.width}×{preset.deliverySize.height}</small>}
                </label>
              );
            })}
            {sizeOptions && sizeOptions.filter((key) => APLUS_SIZE_PRESETS[key].canCombine).length > 1 && (
              <small>高级 A+ 的 Web 端和移动端可同时选择。</small>
            )}
          </fieldset>
          <details className="grid gap-2 text-xs [&_summary]:cursor-pointer [&_summary]:text-muted-foreground">
            <summary>分辨率 · {config.resolution}</summary>
            <div className="grid grid-cols-2 gap-3 [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_label]:text-xs [&_label]:text-muted-foreground">
              <label>
                出图分辨率
                <select aria-label="出图分辨率" value={config.resolution} onChange={(event) => onChange({ ...config, resolution: event.target.value === "1K" ? "1K" : "2K" })}>
                  <option value="1K">1K</option>
                  <option value="2K">2K</option>
                </select>
              </label>
            </div>
            {config.sizePresets.includes("aplus_premium_web") && <small>高级 A+（Web 端）固定使用 1K 生成。</small>}
          </details>
        </section>
        <section>
          <h2>商品信息卡 <small>选填</small></h2>
          {config.productCard ? (
            <SelectedProductCardBar
              card={config.productCard}
              onChangeCard={() => setPickerOpen(true)}
              onRemove={() => onChange({ ...config, productCard: null })}
            />
          ) : (
            <ProductCardTrigger disabled={busy} onClick={() => setPickerOpen(true)} />
          )}
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <h2><label htmlFor={infoId}>{config.productCard ? "补充卖点 & 本次生成要求（选填）" : "商品卖点 & 生成要求"}</label></h2>
            <InfoTip
              label="商品卖点填写说明"
              align="start"
              content={config.productCard
                ? "客观商品事实已由所选商品信息卡自动注入，可在此补充本次画面侧重点、构图色调偏好或额外说明。"
                : "请填写已确认的商品事实，例如产品名称、核心卖点、适用人群、期望场景和具体参数。不确定的信息可留空。"}
            />
            {(config.productCard || guest) && (
              <Button variant="secondary" size="sm"
                type="button"
                className="ml-auto shrink-0"
                disabled={busy || !guest && Boolean(aiWriteDisabledReason)}
                aria-busy={aiWriting}
                aria-describedby={aiWriteDisabledReason ? `${infoId}-ai-write-reason` : undefined}
                onClick={onAiWrite}
              >
                <Icon name="sparkles" />{aiWriting ? "AI 帮写中…" : "AI 帮写"}
              </Button>
            )}
          </div>
          <Textarea
            id={infoId}
            aria-label="商品卖点与生成要求"
            aria-required={!config.productCard}
            rows={5}
            placeholder={config.productCard
              ? "客观商品事实将由所选商品信息卡自动注入；可在此补充本次画面侧重点、构图色调偏好或额外说明"
              : productInfoPlaceholder}
            value={config.productInfo}
            onChange={(event) => onChange({ ...config, productInfo: Array.from(event.target.value).slice(0, infoLimit).join("") })}
          />
          <div className="flex items-center gap-2">
            {config.productCard && aiWrite && <Button variant="outline" type="button" onClick={onUndoAiWrite}>撤销帮写</Button>}
            <small className="ml-auto tabular-nums">{Array.from(config.productInfo).length} / {infoLimit}</small>
          </div>
          {config.productCard && aiWriteDisabledReason && <p className="m-0 text-xs leading-relaxed text-muted-foreground" id={`${infoId}-ai-write-reason`}>{aiWriteDisabledReason}</p>}
          {config.productCard && aiWrite?.truncated && <p className="m-0 text-xs leading-relaxed text-muted-foreground" role="status">AI 帮写结果超过 {infoLimit} 字，已截断。</p>}
        </section>
        <section aria-label="包含模块">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2>包含模块</h2>
            <small>{config.modules.length} / {APLUS_MODULE_LIMITS.max}</small>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {APLUS_MODULES.map(({ code, name, description }) => {
              const checked = config.modules.includes(code);
              return (
                <label key={code} className="flex cursor-pointer items-start gap-1.5 rounded-lg border border-solid border-border p-2 text-xs has-checked:border-primary has-checked:bg-accent [&_input]:m-0 [&_input]:mt-0.5 [&_input]:accent-primary [&_small]:mt-1 [&_small]:block [&_small]:leading-relaxed">
                  <input type="checkbox" checked={checked} aria-label={name} onChange={() => {
                    if (!checked && config.modules.length >= APLUS_MODULE_LIMITS.max) {
                      setModuleNotice(`最多可选 ${APLUS_MODULE_LIMITS.max} 个模块，请先取消一个已选模块。`);
                      return;
                    }
                    setModuleNotice("");
                    const modules = checked ? config.modules.filter((item) => item !== code) : [...config.modules, code];
                    onChange({ ...config, modules: APLUS_MODULES.filter((item) => modules.includes(item.code)).map((item) => item.code) });
                  }} />
                  <span><strong>{name}</strong><small>{description}</small></span>
                </label>
              );
            })}
          </div>
          {moduleNotice && <p className="m-0 text-xs leading-relaxed text-muted-foreground" role="status">{moduleNotice}</p>}
        </section>
      </fieldset>
      <ProductCardPickerModal
        open={pickerOpen}
        selectedCardId={config.productCard?.cardId ?? null}
        onClose={() => setPickerOpen(false)}
        onConfirm={(card) => onChange({ ...config, productCard: toSelectedProductCardSummary(card) })}
      />
      <footer className="grid shrink-0 gap-2 border-0 border-t border-solid border-border p-4">
        {disabledReason && <p className="m-0 text-xs leading-relaxed text-muted-foreground" role="status">{disabledReason}</p>}
        {awaitingConfirmation ? (
          <Button variant="outline" type="button" onClick={onViewPlan}>查看方案</Button>
        ) : (
          <Button size="lg" type="button" disabled={busy || !guest && Boolean(disabledReason)} onClick={form.handleSubmit(onSubmit, () => onUploadError("请检查详情配置。"))}>
            {submitting ? "正在提交…" : submitText}
          </Button>
        )}
      </footer>
    </aside>
  );
}
