import { Link, useNavigate } from "@tanstack/react-router";
import { useGuestPreview, GuestPreviewEmptyState } from "../components/GuestPreviewEmptyState";
import { canvasExcludedBatch } from "@picagent/shared/canvas-origin";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useDraftScope } from "../context/DraftBoundary";
import { queryKeys } from "../lib/query";
import { Button } from "../components/shadcn/button";
import { Input } from "../components/shadcn/input";
import { useState } from "react";
import { suiteApi } from "../api/client";
import { AppShell } from "../components/AppShell";
import { CreateToolsNav } from "../features/create/CreateToolsNav";
import { Icon } from "./shared";

export function CanvasListPage() {
  const navigate = useNavigate();
  const { guest, allowAction } = useGuestPreview();
  const scope = useDraftScope();
  const [search, setSearch] = useState("");
  const { data: canvases, error: loadError, refetch } = useQuery({
    queryKey: queryKeys.canvases(scope),
    queryFn: ({ signal }) => suiteApi.listCanvases(signal),
    select: items => items.filter(item => !canvasExcludedBatch(item.origin)),
    staleTime: 0,
    enabled: !guest && scope !== "guest",
  });
  const create = useMutation({
    mutationFn: () => suiteApi.create("未命名画布", "canvas"),
  });

  return (
    <AppShell activeNav="create" crumbs={[{ label: "创建", to: "/create/suite" }, { label: "生图画布" }]} fullHeight>
      <div className="grid min-h-0 flex-1 grid-rows-[auto_1fr] lg:grid-cols-[68px_minmax(0,1fr)] lg:grid-rows-1">
        <CreateToolsNav activeTool="canvas" />
        <main className="min-h-0 overflow-auto p-6 lg:px-[8%] [&_p]:text-muted-foreground">
          <header className="mb-5 flex items-center justify-between text-xl">
            <h1>生图画布</h1>
            <Button type="button" disabled={create.isPending} onClick={() => {
              if (allowAction()) create.mutate(undefined, {
                onSuccess: canvas => void navigate({ to: "/create/canvas/$suiteId", params: { suiteId: canvas.id } }),
              });
            }}><Icon name="image" />{create.isPending ? "正在创建…" : "新建空白画布"}</Button>
          </header>
          <Input className="mb-4 max-w-md bg-card" type="search" aria-label="搜索画布" placeholder="搜索画布名称" value={search} onChange={event => setSearch(event.target.value)} />
          {create.error && <p role="alert">{create.error.message}</p>}
          {guest ? <GuestPreviewEmptyState variant="page" name="画布" description="可以新建画布，或继续编辑已有作品。" /> : loadError ? <p role="alert">画布列表加载失败 <Button variant="outline" onClick={() => void refetch()}>重试</Button></p>
            : !canvases ? <p role="status">正在加载画布…</p>
              : !canvases.length ? <p>暂无画布</p> : (
                <ul className="grid gap-3 xl:grid-cols-2" aria-label="画布列表">
                  {canvases.filter(canvas => canvas.name.includes(search.trim())).map((canvas) => (
                    <li key={canvas.id}>
                      <Link className="flex items-center gap-4 rounded-xl border bg-card p-3 hover:shadow-md [&_small]:block [&_small]:text-muted-foreground [&_strong]:wrap-anywhere [&>svg]:ml-auto" to="/create/canvas/$suiteId" params={{ suiteId: canvas.id }}>
                        <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted text-muted-foreground [&_img]:size-full [&_img]:object-cover">{canvas.coverPreviewUrl ? <img src={canvas.coverPreviewUrl} alt="" loading="lazy" /> : <Icon name="columns" />}</span>
                        <span><strong>{canvas.name}</strong><small>{canvas.origin === "canvas" ? "自由画布" : "商品套图"} · {canvas.taskCount ?? 0} 张任务卡</small></span>
                        <Icon name="arrow-right" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
        </main>
      </div>
    </AppShell>
  );
}
