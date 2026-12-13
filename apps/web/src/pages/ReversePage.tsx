import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { createIdempotencyKey, request } from "../api/client";
import { AppShell } from "../components/AppShell";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryKeys } from "../lib/query";
import { useDraftScope } from "../context/DraftBoundary";
import { useOptionalAuth } from "../context/AuthContext";
import { Modal } from "../components/ui/Modal";
import { buttonVariants } from "../components/shadcn/button";
import { Icon } from "./shared";

type Mode = "main" | "detail";
type Template = { templateVersionId: string; name: string; versionNo?: number; applicability?: Record<string, unknown> };
type PromptVersion = { id: string; prompt: string; provider?: { model: string; channel?: { channelName: string } } };
type Attempt = { id: string; status: "pending" | "running" | "succeeded" | "failed"; errorMessage?: string | null };
type Ref = {
  id: string;
  ordinal: number;
  filename: string;
  width?: number;
  height?: number;
  templateVersionId?: string | null;
  attempts: Attempt[];
  promptVersions: PromptVersion[];
  effectivePromptVersionId?: string | null;
};
type Plan = { id: string; mode: Mode; baselineReferenceId?: string | null; references: Ref[] };

export function ReversePage({ planId }: { planId: string }) {
  const navigate = useNavigate();
  const scope = useDraftScope();
  const auth = useOptionalAuth();
  const { data: plan, isLoading: loading, error } = useQuery({
    queryKey: queryKeys.reverse(scope, planId),
    queryFn: ({ signal }) => request<Plan>(`/api/reverse-plans/${encodeURIComponent(planId)}`, { signal }),
    enabled: !!planId && scope !== "guest",
  });
  const loadError = error?.message;
  const { data: templates = [] } = useQuery({
    queryKey: [...queryKeys.templates(scope), "reverse_prompt", "all"],
    queryFn: ({ signal }) => request<Template[]>("/api/prompt-templates?stage=reverse_prompt&status=all", { signal }),
    enabled: scope !== "guest" && (!auth?.authEnabled || auth.user?.role === "admin"),
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewActual, setPreviewActual] = useState(false);

  const mode: Mode = plan?.mode ?? "main";
  const selected = plan?.references.find((item) => item.id === selectedId) ?? plan?.references[0] ?? null;
  const preview = plan?.references.find((item) => item.id === previewId) ?? null;
  const promptVersion = selected?.promptVersions.find((item) => item.id === selected.effectivePromptVersionId);
  const selectedPrompt = promptVersion?.prompt ?? "";
  const stateOf = (item: Ref) => item.attempts[item.attempts.length - 1]?.status ?? "pending";
  const templateById = useMemo(
    () => new Map(templates.map((template) => [template.templateVersionId, template])),
    [templates],
  );
  const closePreview = () => { setPreviewId(null); setPreviewActual(false); };

  const succeededCount = useMemo(
    () => (plan?.references ?? []).filter((item) =>
      item.attempts.some((attempt) => attempt.status === "succeeded")
      && item.promptVersions.some((version) => version.id === item.effectivePromptVersionId),
    ).length,
    [plan],
  );

  const { mutate: enterCanvas, isPending: importing } = useMutation({
    mutationFn: () => request<{ suiteId: string }>(`/api/reverse-plans/${encodeURIComponent(planId)}/canvas-imports`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": createIdempotencyKey() },
      body: JSON.stringify({}),
    }),
    onError: error => setMessage(error.message),
  });
  const { mutate: archiveSelected, isPending: archiving } = useMutation({
    mutationFn: (id: string) => request(`/api/reverse-plans/${encodeURIComponent(planId)}/references/${encodeURIComponent(id)}/asset`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": createIdempotencyKey() },
    }),
    onSuccess: () => setMessage("已保存为爆品图反推资产"),
    onError: error => setMessage(error.message),
  });

  const copyPrompt = async () => {
    if (!selectedPrompt) return;
    try {
      await navigator.clipboard?.writeText(selectedPrompt);
      setMessage("提示词已复制");
    } catch {
      setMessage("复制失败，请手动选中复制");
    }
  };

  const selectedTemplate = selected?.templateVersionId ? templateById.get(selected.templateVersionId) : undefined;
  const isBaseline = Boolean(mode === "detail" && selected && selected.id === plan?.baselineReferenceId);

  return (
    <AppShell
      activeNav="create"
      fullHeight
      crumbs={[{ label: "爆品图复刻", to: "/create/replica" }, { label: "旧反推方案（只读）" }]}
      statusText={loadError || message || "旧反推方案只读查看"}
      statusTone={loadError ? "error" : "pass"}
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-auto [&_h1]:text-lg [&_h2]:text-base [&_p]:text-muted-foreground">
        <div data-testid="upgrade-banner" className="flex flex-wrap items-center justify-between gap-2 border-b bg-amber-50 px-5 py-3 text-amber-900" role="status">
          <div className="flex flex-wrap items-center gap-3">
            <span className="rounded bg-amber-100 px-2 py-1 text-xs">只读归档</span>
            <strong>爆品图反推已升级为爆品图复刻</strong>
            <span>当前旧方案仅支持查看参考图与提示词、复制提示词、带入画布和存为反推资产。</span>
          </div>
          <Link className="flex items-center gap-2 font-semibold" to="/create/replica">
            前往爆品图复刻
            <Icon name="arrow-right" />
          </Link>
        </div>

        <div data-testid="reverse-plan" className="grid min-h-0 flex-1 lg:grid-cols-[248px_minmax(0,1fr)_340px]">
          <aside className="overflow-auto border-r bg-card">
            <div className="grid gap-5 p-5">
              <div className="space-y-2">
                <h1>爆品图反推</h1>
                <p>旧反推方案已转为只读模式，不再支持新增参考图、重新反推或修改提示词。</p>
              </div>
              <section className="space-y-3 border-t pt-4">
                <div className="flex justify-between [&_span]:text-muted-foreground"><strong>方案信息</strong><span>只读</span></div>
                <dl className="space-y-2 [&_div]:flex [&_div]:justify-between [&_dt]:text-muted-foreground">
                  <div>
                    <dt>反推类型</dt>
                    <dd>{plan ? (mode === "main" ? "主图反推" : "详情图反推") : "—"}</dd>
                  </div>
                  <div>
                    <dt>参考图数</dt>
                    <dd>{plan?.references.length ?? 0} 张</dd>
                  </div>
                  <div>
                    <dt>可用提示词</dt>
                    <dd>{succeededCount} 条</dd>
                  </div>
                </dl>
                {plan && (
                  <p className="rounded-lg bg-muted p-3">
                    {mode === "main"
                      ? "主图反推方案：每张参考图对应一条独立版式与风格提示词。"
                      : "详情图反推方案：各张详情图独立保留提示词，支持系列色彩基准标记。"}
                  </p>
                )}
              </section>
              <section className="space-y-3 border-t pt-4">
                <div className="flex justify-between [&_span]:text-muted-foreground"><strong>可用操作</strong><span>保留兼容</span></div>
                <div className="grid gap-2">
                  <button
                    className={buttonVariants()}
                    type="button"
                    disabled={!plan || succeededCount === 0 || importing}
                    onClick={() => enterCanvas(undefined, { onSuccess: result => void navigate({ to: "/create/canvas/$suiteId", params: { suiteId: result.suiteId } }) })}
                  >
                    <Icon name="arrow-right" />
                    {importing ? "正在带入画布…" : "带入共享画布"}
                  </button>
                  <Link className={buttonVariants({ variant: "outline" })} to="/create/replica">
                    <Icon name="sparkles" />
                    前往爆品图复刻
                  </Link>
                </div>
                <small className="block text-muted-foreground">如需上传参考图和产品图一键生成复刻成品图，请使用新的爆品图复刻功能。</small>
              </section>
            </div>
          </aside>

          <main className="min-w-0 overflow-auto p-5">
            <header className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2>{plan ? (mode === "main" ? "主图反推（只读）" : "详情图反推（只读）") : "旧反推方案（只读）"}</h2>
                <p>点击卡片查看对应提示词，点击缩略图预览原始参考图。</p>
              </div>
              <div className="text-muted-foreground">
                <strong>{plan?.references.length ?? 0}</strong> 张参考图 · <strong>{succeededCount}</strong> 条提示词
              </div>
            </header>
            <div className="mt-5">
              {!planId ? (
                <div className="grid justify-items-center gap-4 rounded-xl border bg-card p-10">
                  <strong>爆品图反推已升级为爆品图复刻</strong>
                  <p>已停止新建旧反推方案，请前往爆品图复刻直接生成同款成品图。</p>
                  <Link className={buttonVariants()} to="/create/replica">
                    前往爆品图复刻
                    <Icon name="arrow-right" />
                  </Link>
                </div>
              ) : loading ? (
                <div className="grid justify-items-center gap-4 rounded-xl border bg-card p-10">
                  <strong>正在加载旧反推方案…</strong>
                </div>
              ) : loadError || !plan ? (
                <div className="grid justify-items-center gap-4 rounded-xl border bg-card p-10">
                  <strong>{loadError || "未找到该反推方案"}</strong>
                  <p>旧反推方案仅支持只读查看历史记录，创建新任务请前往爆品图复刻。</p>
                  <Link className={buttonVariants()} to="/create/replica">
                    前往爆品图复刻
                    <Icon name="arrow-right" />
                  </Link>
                </div>
              ) : plan.references.length === 0 ? (
                <div className="grid justify-items-center gap-4 rounded-xl border bg-card p-10">
                  <strong>该旧反推方案暂无参考图</strong>
                  <p>当前方案为只读归档，无法继续上传参考图。</p>
                </div>
              ) : (
                <>
                  <div className="mb-3 flex flex-wrap justify-between gap-2 text-muted-foreground">
                    <h3>参考图列表</h3>
                    <span>点击图片查看原图 · 点击卡片查看只读提示词</span>
                  </div>
                  <section className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4 p-1">
                    {plan.references.map((item) => {
                      const status = stateOf(item);
                      const template = item.templateVersionId ? templateById.get(item.templateVersionId) : undefined;
                      return (
                        <article
                          data-selected={item.id === selected?.id} className="cursor-pointer overflow-hidden rounded-xl border bg-card transition-shadow hover:shadow-md data-[selected=true]:ring-2"
                          key={item.id}
                          onClick={() => setSelectedId(item.id)}
                        >
                          <div className="relative">
                            <button
                              className="group relative aspect-square w-full bg-muted [&_img]:size-full [&_img]:object-contain"
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                setPreviewId(item.id);
                                setPreviewActual(false);
                              }}
                              aria-label={`查看原图 ${item.filename}`}
                            >
                              <img src={`/api/reverse-plans/${encodeURIComponent(plan.id)}/references/${encodeURIComponent(item.id)}/preview`} alt={item.filename} />
                              <span className="absolute right-2 bottom-2 flex gap-1 rounded bg-black/70 px-2 py-1 text-xs text-white opacity-0 group-hover:opacity-100"><Icon name="zoom-in" />查看原图</span>
                            </button>
                            <span className="pointer-events-none absolute top-2 left-2 rounded bg-card px-2">{item.ordinal}</span>
                          </div>
                          <div className="grid min-w-0 gap-2 p-3">
                            <div className="truncate font-semibold">{item.filename}</div>
                            <div className="text-xs text-muted-foreground">
                              {mode === "detail" && item.id === plan.baselineReferenceId ? "系列色彩基准" : "独立处理"}
                            </div>
                            <div className="grid gap-1 text-xs">
                              <span>反推模板</span>
                              <strong>
                                {template
                                  ? `${template.name} · v${template.versionNo ?? 1}`
                                  : item.templateVersionId
                                    ? "已关联模板"
                                    : "未选择模板"}
                              </strong>
                            </div>
                            <div className="flex justify-between border-t pt-2 text-xs">
                              <b className={status === "succeeded" ? "text-emerald-700" : status === "failed" ? "text-destructive" : status === "running" ? "text-amber-700" : ""}>
                                {status === "succeeded" ? "已生成" : status === "failed" ? "失败" : status === "running" ? "生成中…" : "待反推"}
                              </b>
                              <button className="underline" type="button">查看提示词</button>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </section>
                </>
              )}
            </div>
          </main>

          <aside className="overflow-auto border-l bg-card">
            <div className="grid gap-5 p-5">
              <div className="grid gap-2">
                <h2>提示词（只读）</h2>
                <p>
                  {promptVersion?.provider
                    ? [promptVersion.provider.channel?.channelName, promptVersion.provider.model].filter(Boolean).join(" · ")
                    : "选中一张参考图后，可查看、复制提示词或保存为反推资产。"}
                </p>
              </div>
              {selected && plan ? (
                <div className="grid min-w-0 gap-4">
                  <div className="flex items-center gap-3 wrap-anywhere [&_span]:block">
                    <button
                      className="size-16 shrink-0 overflow-hidden rounded-lg border [&_img]:size-full [&_img]:object-contain"
                      type="button"
                      onClick={() => { setPreviewId(selected.id); setPreviewActual(false); }}
                      aria-label={`查看原图 ${selected.filename}`}
                    >
                      <img src={`/api/reverse-plans/${encodeURIComponent(plan.id)}/references/${encodeURIComponent(selected.id)}/preview`} alt={selected.filename} />
                    </button>
                    <div>
                      <strong>参考图 {selected.ordinal}</strong>
                      <span>{selected.filename}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs [&_span]:rounded-md [&_span]:px-2 [&_span]:py-1" aria-label="视觉结构与真值边界摘要">
                    <span className="bg-muted">{mode === "main" ? "主图视觉结构" : "详情视觉结构"}</span>
                    <span className="bg-muted">
                      {selectedTemplate
                        ? `${selectedTemplate.name} · v${selectedTemplate.versionNo ?? 1}`
                        : selected.templateVersionId
                          ? "已关联模板"
                          : "未选择模板"}
                    </span>
                    {isBaseline && <span className="bg-blue-50 text-blue-800">系列色彩基准</span>}
                    <span className="bg-amber-50 text-amber-900">外观隔离：白底图为唯一外观真值，不迁移品牌/参数</span>
                  </div>
                  <label className="grid gap-2 [&_textarea]:min-h-52 [&_textarea]:rounded-md [&_textarea]:border [&_textarea]:p-3">
                    <span>反推出的提示词（只读）</span>
                    <textarea
                      value={selectedPrompt}
                      readOnly
                      placeholder="该参考图暂无已生成的提示词"
                      spellCheck={false}
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                      type="button"
                      disabled={!selectedPrompt}
                      onClick={() => copyPrompt().catch(() => undefined)}
                    >
                      <Icon name="copy" />
                      复制提示词
                    </button>
                    <button
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                      type="button"
                      disabled={!selected.effectivePromptVersionId || archiving}
                      onClick={() => archiveSelected(selected.id)}
                    >
                      <Icon name="library" />
                      {archiving ? "保存中…" : "保存为反推资产"}
                    </button>
                  </div>
                  <div className="grid gap-1 rounded-lg bg-muted p-3 text-xs leading-relaxed">
                    <strong>只读归档说明</strong>
                    当前方案为历史爆品图反推记录，提示词仅支持只读查看与复制；仍可保存为反推资产或带入共享画布继续绑定白底图出图。
                  </div>
                </div>
              ) : (
                <div className="text-muted-foreground">选择左侧或中间列表中的参考图后，这里会展示对应的只读提示词。</div>
              )}
            </div>
          </aside>
        </div>
      </div>

      {preview && plan && (
        <Modal size="xl" className="overflow-hidden" aria-label={`原图预览 ${preview.filename}`} onClose={closePreview}>
          <div className="bg-zinc-950 text-white [&_header]:flex [&_header]:justify-between [&_header]:p-4 [&_header_div]:flex [&_header_div]:gap-4 [&_button]:flex [&_button]:items-center">
            <header>
              <div>
                <strong>{preview.filename}</strong>
                <span>{preview.width && preview.height ? `${preview.width} × ${preview.height}` : "原始图片"}</span>
              </div>
              <div>
                <button type="button" onClick={() => setPreviewActual((value) => !value)} title={previewActual ? "适应窗口" : "1:1 原始尺寸"}>
                  <Icon name={previewActual ? "fit" : "zoom-in"} />
                  <span>{previewActual ? "适应窗口" : "1:1"}</span>
                </button>
                <button type="button" onClick={closePreview} title="关闭" aria-label="关闭原图预览"><Icon name="x" /></button>
              </div>
            </header>
            <div className={previewActual ? "h-[78dvh] overflow-auto [&_img]:max-w-none" : "h-[78dvh] [&_img]:size-full [&_img]:object-contain"}>
              <img src={`/api/reverse-plans/${encodeURIComponent(plan.id)}/references/${encodeURIComponent(preview.id)}/preview/original`} alt={preview.filename} />
            </div>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}
