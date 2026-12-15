import { useEffect, useRef, useState } from "react";
import { VIRAL_HOOK_CATEGORIES } from "@picagent/shared/viral-video";
import { formatHookDuration } from "@picagent/shared/viral-video-hooks";
import type { HookFilter, HookMetadataFilters, HookView } from "@picagent/shared/viral-video-hooks";
import { Badge } from "../../../components/shadcn/badge";
import { Button } from "../../../components/shadcn/button";
import { Card } from "../../../components/shadcn/card";
import { Input } from "../../../components/shadcn/input";
import { Switch } from "../../../components/shadcn/switch";
import { VideoSelect } from "../VideoSelect";
import { useHookPages } from "../viral-video-queries";
import { hookLanguages, speechModes, suggestedHookFilters } from "./hook-metadata";
import { HookManageModal } from "./HookManageModal";
import { HookPreviewModal } from "./HookPreviewModal";


function HookCard({
  hook,
  selected,
  autoplay,
  active,
  onPreview,
  onSelect,
}: {
  hook: HookView;
  selected: boolean;
  autoplay: boolean;
  active: boolean;
  onPreview(): void;
  onSelect(): void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [hover, setHover] = useState(false);
  useEffect(() => {
    const player = video.current;
    if (!player) return;
    if (active && (autoplay || hover)) void player.play().catch(() => {});
    else {
      player.pause();
      if (player.currentTime > 0) player.currentTime = 0;
    }
    return () => player.pause();
  }, [active, autoplay, hover, hook.videoPreviewUrl]);
  return (
    <Card role="article" className="flex min-w-0 flex-col gap-0 overflow-hidden py-0 transition-shadow hover:shadow-md data-[selected=true]:border-primary data-[selected=true]:ring-1" data-selected={selected ? "true" : undefined} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button type="button" className="relative block aspect-[9/16] w-full cursor-pointer overflow-hidden border-0 bg-muted p-0 [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover [&_video]:absolute [&_video]:inset-0 [&_video]:size-full [&_video]:object-cover" aria-label={`预览${hook.name}`} onClick={onPreview}>
        {hook.videoPreviewUrl ? (
          <video
            ref={video}
            src={hook.videoPreviewUrl}
            poster={hook.coverPreviewUrl ?? undefined}
            muted
            playsInline
            loop
            preload="metadata"
          />
        ) : (
          hook.coverPreviewUrl && <img src={hook.coverPreviewUrl} alt="" loading="lazy" />
        )}
        <Badge className="absolute top-2 right-2 bg-black/70 text-white">{formatHookDuration(hook.durationSeconds)}</Badge>
        <Badge className="absolute bottom-2 left-2 bg-black/70 text-white">{speechModes[hook.speechMode]}</Badge>
        {selected && <Badge className="absolute top-2 left-2 bg-emerald-800 text-white">已引用</Badge>}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-2.5">
        <strong className="truncate text-sm">{hook.name}</strong>
        <p className="m-0 line-clamp-2 text-xs text-secondary-foreground">{hook.intro}</p>
        {!hook.canPassVideoReference && (
          <small className="text-xs text-muted-foreground">{hook.videoPreviewUrl ? "未配置公网存储" : "仅参考镜头手法"}</small>
        )}
        <Button size="sm" variant={selected ? "default" : "outline"} className="mt-auto" type="button" aria-pressed={selected} onClick={onSelect}>
          使用此开头
        </Button>
      </div>
    </Card>
  );
}

export function HookLibraryPanel({
  language,
  value,
  onChange,
  visible = true,
}: {
  language?: string;
  value: HookView | null;
  onChange(hook: HookView | null): void;
  visible?: boolean;
}) {
  const [category, setCategory] = useState<HookFilter>("all");
  const [manual, setManual] = useState<HookMetadataFilters>();
  const [product, setProduct] = useState("");
  const [productCategory, setProductCategory] = useState<string>();
  useEffect(() => {
    const timer = window.setTimeout(() => setProductCategory(product.trim() || undefined), 250);
    return () => window.clearTimeout(timer);
  }, [product]);
  const filters = manual ?? suggestedHookFilters(language);
  const matching = useHookPages(category, { ...filters, productCategory }, visible);
  // Counts already include silent hooks, even when no spoken hook matches the language.
  const fallback = !manual && !!filters.language && !matching.error &&
    matching.data?.pages[0].categories.every(item => item.count === 0) === true;
  const allLanguages = useHookPages(category, { productCategory }, visible && fallback);
  const page = fallback ? allLanguages : matching;
  const active: HookMetadataFilters = fallback ? {} : filters;
  const hasFilter = Boolean(active.language || active.speechMode || productCategory);
  const [autoplay, setAutoplay] = useState(false);
  const [preview, setPreview] = useState("");
  const [manage, setManage] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const [inView, setInView] = useState(false);
  const [focused, setFocused] = useState(() => document.hasFocus() && !document.hidden);
  const [dialogOpen, setDialogOpen] = useState(false);
  useEffect(() => {
    const syncFocus = () => setFocused(document.hasFocus() && !document.hidden);
    const blur = () => setFocused(false);
    const syncDialog = () => setDialogOpen(Boolean(document.querySelector('dialog[open], [role="dialog"][data-state="open"]')));
    const dialogs = new MutationObserver(syncDialog);
    dialogs.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["open", "data-state"],
    });
    syncDialog();
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    observer.observe(panel.current!);
    window.addEventListener("blur", blur);
    window.addEventListener("focus", syncFocus);
    document.addEventListener("visibilitychange", syncFocus);
    return () => {
      observer.disconnect();
      dialogs.disconnect();
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", syncFocus);
      document.removeEventListener("visibilitychange", syncFocus);
    };
  }, []);
  const items = page.data?.pages.flatMap(p => p.items) ?? [];
  const products = new Set(items.flatMap(hook => hook.productCategories));
  return (
    <section ref={panel} hidden={!visible} aria-label="开头钩子库">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-lg">开头钩子库</h2>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={autoplay} onCheckedChange={setAutoplay} />自动播放
          </label>
          <Button type="button" onClick={() => setManage(true)}>＋ 管理/新增钩子</Button>
        </div>
      </header>
      <div className="my-3 flex flex-wrap gap-2" role="group" aria-label="钩子分类">
        {Object.entries({ all: "全部", ...VIRAL_HOOK_CATEGORIES }).map(([code, name]) => (
          <Button variant="outline" className="rounded-full aria-pressed:bg-[#18181b] aria-pressed:text-white! aria-pressed:hover:bg-[#18181b]"
            type="button"
            key={code}
            aria-pressed={category === code}
            onClick={() => setCategory(code as HookFilter)}
          >
            {name}
          </Button>
        ))}
      </div>
      <div role="group" aria-label="钩子筛选" className="mb-3 flex flex-wrap items-end gap-2">
        <div className="min-w-32 flex-1">
          <VideoSelect label="钩子语言" value={active.language ?? "all"} options={{ all: "全部语言", ...hookLanguages }}
            onChange={value => setManual({ ...active, language: value === "all" ? undefined : value })} />
        </div>
        <div className="min-w-32 flex-1">
          <VideoSelect label="口播模式" value={active.speechMode ?? "all"} options={{ all: "全部模式", ...speechModes }}
            onChange={value => setManual({ ...active, speechMode: value === "all" ? undefined : value as HookView["speechMode"] })} />
        </div>
        <label className="grid min-w-36 flex-1 gap-1 text-xs text-secondary-foreground">
          适用品类
          <Input type="search" list="hook-products" placeholder="输入完整品类名" maxLength={64} value={product}
            onChange={event => setProduct(event.target.value)}
            onBlur={() => setProductCategory(product.trim() || undefined)} />
        </label>
        <datalist id="hook-products">
          {[...products].map(name => <option key={name} value={name} />)}
        </datalist>
        {language && <label className="flex h-8 items-center gap-1.5 text-xs">
          <Switch checked={!manual} onCheckedChange={enabled => setManual(enabled ? undefined : active)} />跟随语言设置
        </label>}
        <Button type="button" variant="ghost" onClick={() => {
          setCategory("all");
          setProduct("");
          setProductCategory(undefined);
          setManual({});
        }}>清空筛选</Button>
      </div>
      {active.language && !active.speechMode && <p className="mb-3 text-xs text-muted-foreground">
        无口播钩子适用于所有语言。
      </p>}
      {fallback && items.length > 0 && <p className="mb-3 text-xs text-muted-foreground">
        {productCategory && "该品类"}暂无适用于{hookLanguages[filters.language!]}的钩子，已显示全部语言。
      </p>}
      <div role="group" aria-label="钩子列表" className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,158px),1fr))] gap-3">
        {items.map((hook) => (
          <HookCard
            key={hook.id}
            hook={hook}
            selected={hook.id === value?.id}
            autoplay={autoplay}
            active={visible && inView && focused && !dialogOpen && !preview && !manage}
            onPreview={() => setPreview(hook.id)}
            onSelect={() => onChange(hook)}
          />
        ))}
      </div>
      {page.error && <p role="alert">{page.error.message}{" "}
        <Button variant="outline" onClick={() => page.isFetchNextPageError ? void page.fetchNextPage() : void page.refetch()}>重试</Button>
      </p>}
      {page.isFetching ? <p role="status">正在加载钩子…</p> :
        !page.error && (items.length === 0 ? <p role="status" className="py-8 text-center text-sm text-muted-foreground">
          {category !== "all" && !hasFilter
            ? "该分类暂无内置钩子，可通过「管理/新增钩子」上传自己的钩子。"
            : "暂无符合条件的钩子，请调整或清空筛选。"}
        </p> :
          page.hasNextPage && <Button variant="outline" className="mt-3" onClick={() => void page.fetchNextPage()}>加载更多</Button>)}
      {preview && (
        <HookPreviewModal
          hooks={items}
          initialId={preview}
          onSelect={onChange}
          onClose={() => setPreview("")}
        />
      )}
      {manage && (
        <HookManageModal
          onClose={() => setManage(false)}
          onSaved={(hook) => {
            if (value?.id === hook.id) onChange(hook);
            setManage(false);
            setCategory(category === "all" ? "all" : hook.categoryCode);
          }}
          onDeleted={(id) => {
            if (value?.id === id) onChange(null);
            setManage(false);
          }}
        />
      )}
    </section>
  );
}
