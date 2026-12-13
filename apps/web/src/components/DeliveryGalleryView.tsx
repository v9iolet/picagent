import { useLocalStore } from "../lib/local-store";
import { buttonVariants } from "./shadcn/button";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import {
  DELIVERY_EXPORT_PRESETS,
  evaluateDeliveryCompliance,
  resolveDeliverySlots,
  type DeliveryExportFormat,
  type DeliveryExportPresetId,
  type DeliverySourceRole,
  type ResolvedDeliverySlot,
} from "@picagent/shared/workbench-delivery";
import { fetchApiResponse, suiteApi, type ApiWorkbench } from "../api/client";
import { Icon, ImageWithState } from "../pages/shared";

const ROLE_LABELS: Record<DeliverySourceRole, { label: string; tone: string }> = {
  edit_final: { label: "编辑终版", tone: "final" },
  parent_final: { label: "终版", tone: "final" },
  edit_current: { label: "编辑当前版", tone: "derived" },
  parent_current: { label: "回退当前版", tone: "current" },
  pending: { label: "待生成", tone: "pending" },
};

const PRESET_LIST = Object.values(DELIVERY_EXPORT_PRESETS);

export function DeliveryGalleryView({
  workbench,
  effectiveStyleGuide,
  onPreview,
  onNotify,
}: {
  workbench: ApiWorkbench;
  effectiveStyleGuide: string;
  onPreview: (slot: ResolvedDeliverySlot) => void;
  onNotify: (message: string) => void;
}) {
  const [{
    subView, deviceMode, exportPreset, exportFormat, exportQuality, stitchDetail,
    activeMainId, selectedSlotKey,
  }, update] = useLocalStore(() => ({
    subView: "storefront" as "storefront" | "grid",
    deviceMode: "desktop" as "desktop" | "mobile",
    exportPreset: "original" as DeliveryExportPresetId,
    exportFormat: "original" as DeliveryExportFormat,
    exportQuality: 90,
    stitchDetail: false,
    activeMainId: "" as string,
    selectedSlotKey: "" as string,
  }));


  const slots = useMemo(
    () => resolveDeliverySlots(workbench.tasks, workbench.imageEditChildren ?? [], { defaultTemplateVersionId: workbench.planSnapshot?.templateVersionId ?? null }),
    [workbench.tasks, workbench.imageEditChildren, workbench.planSnapshot?.templateVersionId],
  );
  const mainSlots = useMemo(() => slots.filter((slot) => slot.imageType === "main"), [slots]);
  const detailSlots = useMemo(() => slots.filter((slot) => slot.imageType === "detail"), [slots]);
  const deliverableSlots = useMemo(() => slots.filter((slot) => slot.sourceRole !== "pending"), [slots]);
  const deliverableDetails = useMemo(() => detailSlots.filter((slot) => slot.sourceRole !== "pending"), [detailSlots]);
  const finalCount = useMemo(() => slots.filter((slot) => slot.sourceRole === "edit_final" || slot.sourceRole === "parent_final").length, [slots]);
  const derivedCount = useMemo(() => slots.filter((slot) => slot.isEditedDerived).length, [slots]);
  const compliance = useMemo(() => evaluateDeliveryCompliance(slots, exportPreset), [slots, exportPreset]);


  useEffect(() => {
    if (!mainSlots.some((slot) => slot.parentTaskId === activeMainId)) {
      update("activeMainId", mainSlots[0]?.parentTaskId ?? "");
    }
    if (!slots.some((slot) => slot.parentTaskId === selectedSlotKey)) {
      update("selectedSlotKey", deliverableSlots[0]?.parentTaskId ?? slots[0]?.parentTaskId ?? "");
    }
  }, [slots, mainSlots, deliverableSlots, activeMainId, selectedSlotKey]);

  const activeMainSlot = mainSlots.find((slot) => slot.parentTaskId === activeMainId) ?? mainSlots[0] ?? null;
  const selectedSlot = slots.find((slot) => slot.parentTaskId === selectedSlotKey) ?? deliverableSlots[0] ?? slots[0] ?? null;
  const activePresetMeta = DELIVERY_EXPORT_PRESETS[exportPreset];

  const handlePresetChange = (nextPreset: DeliveryExportPresetId) => {
    update("exportPreset", nextPreset);
    const meta = DELIVERY_EXPORT_PRESETS[nextPreset];
    update("exportFormat", meta.defaultFormat);
    update("exportQuality", meta.defaultQuality);
    if (nextPreset === "taobao") update("stitchDetail", true);
  };

  const { mutate: handleDownloadSingle } = useMutation({
    mutationFn: async (slot: ResolvedDeliverySlot) => {
      if (!slot.previewUrl) return;
      const response = await fetchApiResponse(slot.previewUrl);
      if (!response.ok) throw new Error("单张下载失败");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = slot.exportFilename ?? `${slot.title}.png`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      onNotify(`已下载 ${slot.exportFilename ?? slot.title}`);
    },
    onError: error => onNotify(error.message),
  });

  const copySnapshot = async (prompt: string) => {
    try {
      await navigator.clipboard.writeText(prompt);
      onNotify("提示词快照已复制");
    } catch {
      onNotify("复制失败，请重试");
    }
  };

  const { mutate: handleExportZip, isPending: exporting } = useMutation({
    mutationFn: async () => {
      const exportUrl = suiteApi.deliveryExportUrl(workbench.suite.id, {
        preset: exportPreset,
        format: exportFormat,
        quality: exportFormat === "jpeg" || exportFormat === "webp" ? exportQuality : undefined,
        stitchDetail: stitchDetail && deliverableDetails.length > 0,
      });
      const response = await fetchApiResponse(exportUrl);
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null;
        throw new Error(payload?.error?.message ?? "导出 ZIP 失败");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      const suffix = exportPreset === "original" ? "delivery" : `delivery_${exportPreset}`;
      anchor.download = `${workbench.suite.name}_${suffix}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      onNotify(`已按「${activePresetMeta.label}」导出 ${deliverableSlots.length} 张成品图${stitchDetail && deliverableDetails.length > 0 ? " + 详情无缝长图" : ""}与 manifest.json`);
    },
    onError: error => onNotify(error.message),
  });

  return (
    <section className="grid min-h-0 flex-1 grid-cols-1 overflow-auto lg:grid-cols-[minmax(0,1fr)_304px] xl:grid-cols-[minmax(0,1fr)_340px] [&_summary]:cursor-pointer" aria-label="成品交付视图">
      <div data-testid="delivery-main" className="min-w-0 lg:flex lg:min-h-0 lg:flex-col">
        <header data-testid="delivery-actions" className="flex flex-wrap items-center justify-between gap-3 border-b bg-card px-4 py-3">
          <div className="grid gap-1 text-xs text-muted-foreground [&_strong]:text-base [&_strong]:text-foreground">
            <strong>成品交付视图</strong>
            <span>只读验收 · 坑位按“编辑终版 → 终版 → 编辑当前版 → 当前版”自动归并</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {subView === "storefront" && (
              <div className="flex items-center rounded-md bg-muted p-1 text-xs [&_button]:rounded [&_button]:px-2 [&_button]:py-1 [&_button[aria-selected=true]]:bg-card [&_button[aria-pressed=true]]:bg-card" role="group" aria-label="终端预览模式">
                <button type="button" aria-pressed={deviceMode === "desktop"} onClick={() => update("deviceMode", "desktop")}>PC 货架</button>
                <button type="button" aria-pressed={deviceMode === "mobile"} onClick={() => update("deviceMode", "mobile")}>手机端 390px</button>
              </div>
            )}
            <div className="flex items-center rounded-md bg-muted p-1 text-xs [&_button]:rounded [&_button]:px-2 [&_button]:py-1 [&_button[aria-selected=true]]:bg-card [&_button[aria-pressed=true]]:bg-card" role="tablist" aria-label="交付展示方式">
              <button type="button" role="tab" aria-selected={subView === "storefront"} onClick={() => update("subView", "storefront")}>货架仿真预览</button>
              <button type="button" role="tab" aria-selected={subView === "grid"} onClick={() => update("subView", "grid")}>分组网格清单</button>
            </div>
            <button
              type="button"
              className={buttonVariants({ size: "sm" })}
              disabled={!deliverableSlots.length || exporting}
              onClick={() => void handleExportZip()}
              title={deliverableSlots.length ? "打包下载归并后的主图、详情图与 manifest.json" : "尚无可交付图片"}
            >
              <Icon name="save" />
              <span>{exporting ? "正在打包 ZIP…" : `一键打包下载 ZIP (${deliverableSlots.length})`}</span>
            </button>
          </div>
        </header>

        {/* 多平台导出规格配置条 */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-card px-4 py-3 text-xs" aria-label="多平台导出规格配置">
          <label className="flex max-w-full items-center gap-1.5 whitespace-nowrap [&_select]:h-7 [&_select]:min-w-0 [&_select]:rounded-md [&_select]:border [&_select]:px-1.5">
            <span>平台规格预设</span>
            <select aria-label="平台规格预设" value={exportPreset} onChange={(event) => handlePresetChange(event.target.value as DeliveryExportPresetId)}>
              {PRESET_LIST.map((preset) => (
                <option key={preset.id} value={preset.id}>{preset.label}</option>
              ))}
            </select>
          </label>
          <label className="flex max-w-full items-center gap-1.5 whitespace-nowrap [&_select]:h-7 [&_select]:min-w-0 [&_select]:rounded-md [&_select]:border [&_select]:px-1.5">
            <span>导出格式</span>
            <select aria-label="导出格式" value={exportFormat} onChange={(event) => update("exportFormat", event.target.value as DeliveryExportFormat)}>
              <option value="original">保持原格式</option>
              <option value="jpeg">JPG（体积小，电商推荐）</option>
              <option value="webp">WebP（独立站秒开）</option>
              <option value="png">PNG（无损）</option>
            </select>
          </label>
          {(exportFormat === "jpeg" || exportFormat === "webp") && (
            <label className="flex items-center gap-2 accent-primary [&_input]:w-20">
              <span>压缩质量 {exportQuality}%</span>
              <input type="range" min={60} max={100} value={exportQuality} onChange={(event) => update("exportQuality", Number(event.target.value))} />
            </label>
          )}
          <label className="flex items-center gap-1.5 accent-primary">
            <input type="checkbox" checked={stitchDetail} disabled={!deliverableDetails.length} onChange={(event) => update("stitchDetail", event.target.checked)} />
            <span>同步输出详情无缝长图</span>
          </label>
          <span className="min-w-32 flex-1 text-muted-foreground" title={activePresetMeta.description}>{activePresetMeta.description}</span>
        </div>

        <div className="p-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          {subView === "storefront" ? (
            <div data-testid="storefront" data-device={deviceMode} className="group mx-auto grid grid-cols-1 gap-6 data-[device=mobile]:max-w-[390px]">
              {/* 模拟跨境电商主图轮播区 */}
              <section className="grid min-w-0 grid-cols-[68px_minmax(0,1.3fr)_minmax(0,1fr)] items-start gap-4 rounded-xl border bg-card p-4 shadow-sm group-data-[device=mobile]:grid-cols-1" aria-label="主图轮播预览">
                <div className="flex min-h-[66px] max-h-[420px] flex-col gap-2 overflow-x-hidden overflow-y-auto p-1 group-data-[device=mobile]:flex-row group-data-[device=mobile]:overflow-x-auto group-data-[device=mobile]:overflow-y-hidden">
                  {mainSlots.map((slot, index) => (
                    <button
                      type="button"
                      key={slot.parentTaskId}
                      aria-pressed={slot.parentTaskId === activeMainSlot?.parentTaskId} className="relative size-[58px] min-h-[58px] shrink-0 overflow-hidden rounded-md border bg-muted aria-pressed:border-primary aria-pressed:ring-1 [&>em]:absolute [&>em]:bottom-0 [&>em]:left-0 [&>em]:bg-black/70 [&>em]:px-1 [&>em]:text-[10px] [&>em]:text-white"
                      onClick={() => { update("activeMainId", slot.parentTaskId); update("selectedSlotKey", slot.parentTaskId); }}
                    >
                      {slot.previewUrl ? <ImageWithState src={slot.previewUrl} alt={slot.title} loading="lazy" retryable={false} /> : <span>#{index + 1}</span>}
                      <em>M{index + 1}</em>
                    </button>
                  ))}
                  {!mainSlots.length && <div className="text-xs text-muted-foreground">暂无主图坑位</div>}
                </div>
                <div className="aspect-square min-h-[220px] overflow-hidden rounded-lg bg-muted">
                  {activeMainSlot?.previewUrl ? (
                    <button type="button" className="relative block size-full min-h-[220px] [&>span:last-child]:absolute [&>span:last-child]:top-3 [&>span:last-child]:left-3" onClick={() => { update("selectedSlotKey", activeMainSlot.parentTaskId); onPreview(activeMainSlot); }}>
                      <ImageWithState src={activeMainSlot.previewUrl} alt={activeMainSlot.title} loading="eager" retryable={false} />
                      <span data-tone={ROLE_LABELS[activeMainSlot.sourceRole].tone} className="shrink-0 rounded-full bg-muted px-2 py-1 text-xs text-secondary-foreground data-[tone=derived]:bg-indigo-100 data-[tone=final]:bg-emerald-100">{ROLE_LABELS[activeMainSlot.sourceRole].label}</span>
                    </button>
                  ) : (
                    <div className="grid size-full place-content-center justify-items-center gap-2 text-muted-foreground">
                      <Icon name="image" />
                      <strong>{activeMainSlot ? `${activeMainSlot.title} · 尚未生成` : "暂无主图可预览"}</strong>
                      <span>请返回创作板完成主图生成后再验收</span>
                    </div>
                  )}
                </div>
                <div className="min-w-0 space-y-4 wrap-anywhere [&_h2]:text-xl [&_p]:text-secondary-foreground">
                  <div className="flex flex-wrap justify-between gap-2 text-xs">
                    <span className="text-[10px] tracking-widest text-muted-foreground">{deviceMode === "mobile" ? "MOBILE STOREFRONT" : "STOREFRONT PREVIEW"}</span>
                    <span className={compliance.score >= 85 ? "text-emerald-700" : compliance.score >= 55 ? "text-amber-700" : "text-destructive"}>
                      合规预检 {compliance.score} 分
                    </span>
                  </div>
                  <h2>{workbench.suite.name}</h2>
                  <p>{activeMainSlot?.purpose || "通过货架仿真视图审阅跨境商品主图与无缝详情页整体观感。"}</p>
                  <div className="grid grid-cols-3 rounded-lg bg-muted p-3 text-center text-xs [&_strong]:block [&_strong]:text-lg">
                    <div><strong>{deliverableSlots.length}/{slots.length}</strong><span>已交付坑位</span></div>
                    <div><strong>{finalCount}</strong><span>已定终版</span></div>
                    <div><strong>{derivedCount}</strong><span>编辑派生</span></div>
                  </div>
                  {effectiveStyleGuide && (
                    <details className="border-t pt-3 text-xs [&_p]:mt-2 [&_p]:max-h-40 [&_p]:overflow-y-auto">
                      <summary>当前生效全局风格</summary>
                      <p>{effectiveStyleGuide}</p>
                    </details>
                  )}
                </div>
              </section>

              {/* 详情页无缝长图拼接预览 */}
              <section className="min-w-0" aria-label="详情页无缝长图预览">
                <header className="mb-3 [&_h3]:text-base [&_span]:text-xs [&_span]:text-muted-foreground">
                  <div>
                    <h3>详情页无缝拼接预览{deviceMode === "mobile" ? "（移动端 390px 模拟）" : ""}</h3>
                    <span>共 {detailSlots.length} 个详情坑位 · 点击任意屏查看对应提示词快照与来源血缘</span>
                  </div>
                </header>
                {detailSlots.length ? (
                  <div data-testid="detail-stream" data-device={deviceMode} className="mx-auto max-w-[790px] overflow-hidden rounded-lg bg-card shadow-sm data-[device=mobile]:max-w-[390px]">
                    {detailSlots.map((slot, index) => (
                      <article
                        key={slot.parentTaskId}
                        data-selected={selectedSlot?.parentTaskId === slot.parentTaskId} className="group/slice relative cursor-pointer data-[selected=true]:outline-2 data-[selected=true]:-outline-offset-2 [&>img]:block [&>img]:w-full"
                        onClick={() => update("selectedSlotKey", slot.parentTaskId)}
                      >
                        <div className="absolute inset-x-0 top-0 flex flex-wrap items-center justify-between gap-2 bg-black/70 p-3 text-xs text-white opacity-0 transition-opacity group-hover/slice:opacity-100 focus-within:opacity-100">
                          <span>详情 #{index + 1} · {slot.title}</span>
                          <div className="flex items-center gap-2 [&_button]:underline">
                            <span data-tone={ROLE_LABELS[slot.sourceRole].tone} className="shrink-0 rounded-full bg-muted px-2 py-1 text-xs text-secondary-foreground data-[tone=derived]:bg-indigo-100 data-[tone=final]:bg-emerald-100">{ROLE_LABELS[slot.sourceRole].label}</span>
                            {slot.previewUrl && <button type="button" onClick={(event) => { event.stopPropagation(); update("selectedSlotKey", slot.parentTaskId); onPreview(slot); }}>放大 / 对比</button>}
                            {slot.previewUrl && <button type="button" onClick={(event) => { event.stopPropagation(); void handleDownloadSingle(slot); }}>下载单张</button>}
                          </div>
                        </div>
                        {slot.previewUrl ? (
                          <img src={slot.previewUrl} alt={slot.title} loading="lazy" />
                        ) : (
                          <div className="grid min-h-44 place-content-center p-5 text-muted-foreground">待生成：{slot.purpose}</div>
                        )}
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">当前方案暂无详情页任务坑位。</div>
                )}
              </section>
            </div>
          ) : (
            /* 分组网格清单 */
            <div data-testid="delivery-grid" className="space-y-5">
              {([
                { title: `主图组（${mainSlots.length}）`, subtitle: "归并后每个主图坑位仅保留唯一交付版本", items: mainSlots },
                { title: `详情页组（${detailSlots.length}）`, subtitle: "按顺序导出至 detail/ 目录", items: detailSlots },
              ] as const).map((group) => (
                <section className="min-w-0" key={group.title}>
                  <header className="mb-3 [&_h3]:text-base [&_span]:text-xs [&_span]:text-muted-foreground">
                    <div><h3>{group.title}</h3><span>{group.subtitle}</span></div>
                  </header>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3">
                    {group.items.map((slot) => (
                      <article
                        key={slot.parentTaskId}
                        data-selected={selectedSlot?.parentTaskId === slot.parentTaskId} className="cursor-pointer overflow-hidden rounded-xl border bg-card data-[selected=true]:ring-2"
                        onClick={() => update("selectedSlotKey", slot.parentTaskId)}
                      >
                        <div className="relative aspect-square [&>button]:block [&>button]:size-full [&>span]:absolute [&>span]:top-2 [&>span]:left-2">
                          {slot.previewUrl ? (
                            <button type="button" onClick={(event) => { event.stopPropagation(); update("selectedSlotKey", slot.parentTaskId); onPreview(slot); }}>
                              <ImageWithState src={slot.previewUrl} alt={slot.title} loading="lazy" retryable={false} />
                            </button>
                          ) : <div className="grid size-full place-items-center bg-muted">待生成</div>}
                          <span data-tone={ROLE_LABELS[slot.sourceRole].tone} className="shrink-0 rounded-full bg-muted px-2 py-1 text-xs text-secondary-foreground data-[tone=derived]:bg-indigo-100 data-[tone=final]:bg-emerald-100">{ROLE_LABELS[slot.sourceRole].label}</span>
                        </div>
                        <div className="space-y-2 p-3 wrap-anywhere [&_p]:line-clamp-3 [&_small]:text-muted-foreground">
                          <strong>{slot.title}</strong>
                          <p>{slot.purpose}</p>
                          <small>{slot.exportPath ?? "未生成，不纳入 ZIP"}</small>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 右侧只读交付验收、合规预检与快照面板 */}
      <aside className="min-w-0 border-l bg-card wrap-anywhere lg:overflow-y-auto" aria-label="交付坑位只读详情">
        <header className="flex items-center justify-between gap-2 border-b p-4 [&_strong]:block [&_strong]:text-base">
          <div>
            <span>DELIVERY MANIFEST · READ ONLY</span>
            <strong>{selectedSlot ? selectedSlot.title : "选择交付坑位"}</strong>
          </div>
          {selectedSlot && <span data-tone={ROLE_LABELS[selectedSlot.sourceRole].tone} className="shrink-0 rounded-full bg-muted px-2 py-1 text-xs text-secondary-foreground data-[tone=derived]:bg-indigo-100 data-[tone=final]:bg-emerald-100">{ROLE_LABELS[selectedSlot.sourceRole].label}</span>}
        </header>

        <div className="space-y-4 p-4">
          {/* 交付合规预检卡片 */}
          <section className="space-y-3 rounded-lg border p-3" aria-label="平台交付合规预检">
            <div className="flex justify-between gap-2 text-xs [&_span]:shrink-0">
              <strong>交付合规预检（{activePresetMeta.label}）</strong>
              <span className={compliance.score >= 85 ? "text-emerald-700" : compliance.score >= 55 ? "text-amber-700" : "text-destructive"}>{compliance.score} 分</span>
            </div>
            <ul className="space-y-2 text-xs [&_small]:block [&_small]:text-muted-foreground">
              {compliance.checks.map((item) => (
                <li key={item.id} data-status={item.status} className="flex gap-2 data-[status=pass]:text-emerald-700 data-[status=warn]:text-amber-700 data-[status=fail]:text-destructive">
                  <span>{item.status === "pass" ? "✓" : item.status === "warn" ? "!" : "×"}</span>
                  <div>
                    <strong>{item.label}</strong>
                    <small>{item.detail}</small>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          {selectedSlot ? (
            <>
              {selectedSlot.previewUrl && (
                <div className="grid gap-2">
                  <button type="button" className="relative rounded-lg bg-muted [&_img]:h-44 [&_img]:w-full [&_img]:object-contain [&_span]:absolute [&_span]:bottom-2 [&_span]:left-2 [&_span]:rounded [&_span]:bg-black/70 [&_span]:px-2 [&_span]:py-1 [&_span]:text-xs [&_span]:text-white" onClick={() => onPreview(selectedSlot)}>
                    <img src={selectedSlot.previewUrl} alt={selectedSlot.title} />
                    <span>{selectedSlot.isEditedDerived ? "查看编辑前后卷帘对比" : "放大预览原图"}</span>
                  </button>
                  <button type="button" className={buttonVariants({ variant: "outline", size: "sm" })} onClick={() => void handleDownloadSingle(selectedSlot)}>
                    <Icon name="save" />
                    <span>下载当前单张原图</span>
                  </button>
                </div>
              )}
              <dl className="grid grid-cols-[auto_1fr] gap-2 text-xs [&_dt]:text-muted-foreground">
                <dt>坑位类型</dt><dd>{selectedSlot.imageType === "main" ? `主图 #${selectedSlot.typeOrdinal}` : `详情页 #${selectedSlot.typeOrdinal}`}</dd>
                <dt>交付来源</dt><dd>{ROLE_LABELS[selectedSlot.sourceRole].label}{selectedSlot.isEditedDerived ? "（经编辑子卡派生）" : ""}</dd>
                <dt>导出路径</dt><dd className="font-mono">{selectedSlot.exportPath ?? "未生成"}</dd>
                <dt>图片规格</dt><dd>{selectedSlot.width && selectedSlot.height ? `${selectedSlot.width} × ${selectedSlot.height}` : "未记录"}</dd>
              </dl>
              <details className="space-y-3 border-t pt-3" key={selectedSlot.parentTaskId}>
                <summary>冻结提示词快照（只读）</summary>
                <div className="space-y-3 [&_button]:underline [&_pre]:max-h-72 [&_pre]:overflow-y-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:whitespace-pre-wrap">
                  <dl className="grid grid-cols-[auto_1fr] gap-2 text-xs [&_dt]:text-muted-foreground">
                    <dt>模型与渠道</dt><dd>{[selectedSlot.channelName, selectedSlot.model].filter(Boolean).join(" · ") || "未记录"}</dd>
                    <dt>模板版本</dt><dd className="font-mono">{selectedSlot.templateVersionId ?? "未记录"}</dd>
                    <dt>版本号</dt><dd>{selectedSlot.versionNumber ? `v${selectedSlot.versionNumber}` : "—"}</dd>
                  </dl>
                  <button type="button" disabled={!selectedSlot.promptText} onClick={() => void copySnapshot(selectedSlot.promptText)}>复制提示词</button>
                  <pre>{selectedSlot.promptText || "暂无提示词快照"}</pre>
                </div>
              </details>
              <div className="flex gap-2 rounded-md bg-muted p-3 text-xs text-secondary-foreground">
                <Icon name="check" />
                <span>成品交付视图为只读验收态，不会修改任务状态或版本选择；如需微调请切回顶部“创作板”。</span>
              </div>
            </>
          ) : (
            <div className="text-muted-foreground">当前方案尚无可展示的交付坑位。</div>
          )}
        </div>
      </aside>
    </section>
  );
}
