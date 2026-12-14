import { useGuestPreview, GuestPreviewEmptyState } from "../GuestPreviewEmptyState";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { getJson } from "../../api/http";
import {
  buildFeedUrl,
  extractThumbnails,
  formatHistoryTime,
  GENERATION_HISTORY_PAGE_SIZE,
  mergeFeedPages,
  resolveCardCount,
  resolveItemStatus,
  type GenerationHistoryFeedItem,
  type GenerationHistoryFeedPage,
  type GenerationHistoryOrigin,
  type GenerationHistoryPipeline,
  type GenerationHistoryPipelineStatus,
} from "./history-model";
import { useInfiniteQuery } from "@tanstack/react-query";
import { History, X } from "lucide-react";
import { useDraftScope } from "../../context/DraftBoundary";
import { queryKeys } from "../../lib/query";
import { Badge } from "../shadcn/badge";
import { Button } from "../shadcn/button";
import { Input } from "../shadcn/input";
import { Sheet, SheetContent, SheetTitle, SheetClose } from "../shadcn/sheet";

export type {
  GenerationHistoryFeedItem,
  GenerationHistoryFeedPage,
  GenerationHistoryOrigin,
  GenerationHistoryPipeline,
  GenerationHistoryPipelineStatus,
};

export interface GenerationHistoryDrawerProps {
  origin: GenerationHistoryOrigin;
  open: boolean;
  onClose: () => void;
  onSelect: (suiteId: string) => void;
  currentSuiteId?: string | null;
  renderMeta?: (item: GenerationHistoryFeedItem) => ReactNode;
  title?: string;
}

export function GenerationHistoryButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return <Button variant="outline" type="button" disabled={disabled} onClick={onClick} aria-haspopup="dialog">
    <History />生成记录
  </Button>;
}

export function GenerationHistoryDrawer(props: GenerationHistoryDrawerProps) {
  const { guest } = useGuestPreview();
  return <Sheet open={props.open} onOpenChange={open => { if (!open) props.onClose(); }}>
    <SheetContent aria-describedby={undefined} className="max-w-[490px] overflow-hidden">
      <header className="flex items-center justify-between">
        <SheetTitle className="m-0 text-lg">{props.title ?? "生成记录"}</SheetTitle>
        <SheetClose asChild><Button variant="ghost" size="icon" aria-label="关闭"><X /></Button></SheetClose>
      </header>
      {guest ? <GuestPreviewEmptyState name="生成记录" description="查看历史批次并继续创作。" />
        : <HistoryPages key={props.origin} {...props} />}
    </SheetContent>
  </Sheet>;
}

function HistoryPages({ origin, onSelect, onClose, currentSuiteId, renderMeta }: GenerationHistoryDrawerProps) {
  const scope = useDraftScope();
  const body = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState("");
  const [keyword, setKeyword] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setKeyword(input.trim()), 300);
    return () => clearTimeout(timer);
  }, [input]);
  const clear = () => { setInput(""); setKeyword(""); };

  const { data, error, isPending, isFetching, hasNextPage, fetchNextPage, refetch } = useInfiniteQuery({
    queryKey: queryKeys.historyPages(scope, origin, keyword),
    queryFn: async ({ pageParam, signal }) => {
      // Skip dispatch when an observer is immediately detached (StrictMode remount).
      await Promise.resolve();
      signal.throwIfAborted();
      const url = buildFeedUrl({ origin, keyword, limit: GENERATION_HISTORY_PAGE_SIZE, offset: pageParam });
      return getJson<GenerationHistoryFeedPage>(url, { signal });
    },
    initialPageParam: 0,
    getNextPageParam(page) {
      const next = page.offset + page.items.length;
      return page.items.length && next < page.total ? next : undefined;
    },
    retry: false,
    gcTime: 0,
  });
  const items = data?.pages.reduce<GenerationHistoryFeedItem[]>((rows, page) => mergeFeedPages(rows, page, false).items, []) ?? [];
  useEffect(() => {
    if (!sentinel.current || !hasNextPage || isFetching || error || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void fetchNextPage({ cancelRefetch: false });
    }, { root: body.current, rootMargin: "120px" });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [hasNextPage, isFetching, error, fetchNextPage, items.length, keyword]);

  return <>
    <div className="flex items-center gap-2 whitespace-nowrap">
      <Input type="search" aria-label="搜索生成记录" placeholder="搜索批次名称…" value={input} onChange={e => setInput(e.target.value)} />
      {input && <Button variant="ghost" onClick={clear}>清空</Button>}
      {data && <span className="text-xs text-muted-foreground">共 {data.pages[0].total} 条</span>}
    </div>
    <div ref={body} role="region" aria-label="历史批次" className="min-h-0 overflow-y-auto text-center text-sm">
      {isPending ? <p role="status">正在加载生成记录…</p> : items.length ? (
        <ul className="m-0 grid list-none gap-2 p-0" aria-label="生成记录列表">
          {items.map(item => {
            const thumbs = extractThumbnails(item, 4);
            const status = resolveItemStatus(item);
            const count = resolveCardCount(item);
            const current = item.suite.id === currentSuiteId;
            return <li key={item.suite.id} className="min-w-0">
              <Button variant="outline" className="h-auto w-full justify-start gap-3 rounded-xl p-3 text-left aria-current:border-primary aria-current:bg-muted"
                data-history-item={item.suite.id} data-current={current || undefined} aria-current={current || undefined}
                onClick={() => { onSelect(item.suite.id); onClose(); }}>
                <span aria-hidden="true" className="grid size-16 shrink-0 auto-rows-fr place-items-center gap-0.5 overflow-hidden rounded-md bg-muted text-xs data-[multiple=true]:grid-cols-2"
                  data-multiple={thumbs.length > 1}>
                  {thumbs.length ? thumbs.map((src, index) =>
                    <img key={index} className="size-full min-h-0 object-cover" src={src} loading="lazy" alt="" />) : "无图"}
                </span>
                <span className="grid min-w-0 flex-1 grid-cols-1 gap-2">
                  <span className="flex min-w-0 items-center justify-between gap-2">
                    <strong className="min-w-0 truncate">{item.suite.name}</strong>
                    <Badge className="shrink-0" data-status={status.tone} variant={status.tone === "failed" ? "destructive" :
                      status.tone === "completed" ? "success" : status.tone === "paused" ? "warning" : "secondary"}>{status.label}</Badge>
                  </span>
                  <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {current && <Badge>当前</Badge>}
                    {renderMeta?.(item)}
                    <span>{item.suite.origin === "viral_video" ? `已完成 ${item.completedCount ?? 0}/${count} 条` : `${count} 张`}</span>
                    <time dateTime={item.suite.createdAt}>{formatHistoryTime(item.suite.createdAt)}</time>
                  </span>
                </span>
              </Button>
            </li>;
          })}
        </ul>
      ) : !error && <>
        <p>{keyword ? "未找到匹配的生成记录" : "暂无生成记录"}</p>
        {keyword && <Button variant="outline" onClick={clear}>清空搜索</Button>}
      </>}
      {error ? <div role="alert"><p>{error.message}</p>
        <Button variant="outline" onClick={() => data ? void fetchNextPage() : void refetch()}>重试</Button>
      </div> : hasNextPage ? <div ref={sentinel}>
        <Button variant="ghost" disabled={isFetching} onClick={() => void fetchNextPage()}>{isFetching ? "正在加载更多…" : "加载更多"}</Button>
      </div> : !!items.length && <p className="pt-3 text-xs text-muted-foreground">已显示全部记录</p>}
    </div>
  </>;
}
