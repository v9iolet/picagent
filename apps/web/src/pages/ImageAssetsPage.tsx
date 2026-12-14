import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ImageOff, X } from "lucide-react";
import { libraryDeleteSchema, libraryListSchema } from "@picagent/shared/resource-schemas";
import { suiteApi, type ApiLibraryResource as Resource } from "../api/client";
import { AppShell } from "../components/AppShell";
import { ConfirmAction } from "../components/ConfirmAction";
import { useGuestPreview, GuestPreviewEmptyState } from "../components/GuestPreviewEmptyState";
import { Badge } from "../components/shadcn/badge";
import { Button } from "../components/shadcn/button";
import { Card } from "../components/shadcn/card";
import { Checkbox } from "../components/shadcn/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "../components/shadcn/dialog";
import { Input } from "../components/shadcn/input";
import { Label } from "../components/shadcn/label";
import { Separator } from "../components/shadcn/separator";
import { useToast } from "../components/ui/ToastProvider";
import { useAuth } from "../context/AuthContext";
import { LibraryFilter } from "../features/library/LibraryFilter";
import {
  dimensionsFor, promptSnapshotValue, promptTextFor, ratioFor, resourceLabel, sourceOriginLabel, stageLabel, statusLabel,
} from "../features/library/library-helpers";
import { draftScope } from "../lib/draft-scope";
import { useZodForm } from "../lib/form";
import { queryKeys } from "../lib/query";
import { cn } from "../lib/utils";

const types = [["all", "全部生成图"], ["task_image_version", "AI 生成结果"], ["base_image", "白底底图"],
  ["process_image", "过程图"], ["reverse_reference_asset", "爆品图反推"]] as const;
const statuses = [["published", "已发布"], ["draft", "草稿"], ["archived", "已归档"], ["all", "全部状态"]] as const;
const PAGE_SIZE = 24;
type Removal = { resource: Resource } | { ids: string[] };

function Preview({ item, thumbnail }: { item: Resource; thumbnail?: boolean }) {
  return <div className={cn("grid place-items-center overflow-hidden rounded-lg bg-muted", thumbnail ? "aspect-square" : "h-56")}>
    {item.previewUrl ? <img className={cn("w-full object-contain", thumbnail ? "aspect-square" : "h-56")}
      src={item.previewUrl} alt={item.title} loading={thumbnail ? "lazy" : "eager"} /> :
      <span className="grid justify-items-center gap-2 p-6 text-muted-foreground"><ImageOff />暂无预览</span>}
  </div>;
}

function Snapshot({ item }: { item: Resource }) {
  const version = item.templateVersionId ?? item.promptSnapshot?.templateVersionId ?? item.promptSnapshot?.promptTemplateVersionId
    ?? item.source.templateVersionId;
  return <div className="grid min-w-0 gap-2">
    <strong>提示词快照</strong>
    <span>模板版本 · {String(version ?? "未记录")}</span>
    <p className="whitespace-pre-wrap rounded-md bg-muted p-3 leading-relaxed">{promptTextFor(item)}</p>
    {item.promptSnapshot && <details>
      <summary className="cursor-pointer text-muted-foreground">完整快照与输入参数</summary>
      <pre className="whitespace-pre-wrap text-xs">{JSON.stringify(item.promptSnapshot, null, 2)}</pre>
    </details>}
  </div>;
}

function Parameters({ item }: { item: Resource }) {
  return <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-muted-foreground [&_dd]:m-0 [&_dd]:text-foreground">
    <dt>图片比例</dt><dd>{ratioFor(item)}</dd>
    <dt>图片尺寸</dt><dd>{dimensionsFor(item)}</dd>
    <dt>清晰度</dt><dd>{promptSnapshotValue(item, "quality")}</dd>
    <dt>模型</dt><dd>{promptSnapshotValue(item, "model")}</dd>
  </dl>;
}

function Inspector({ item, busy, clear, remove, changeStatus }: {
  item?: Resource; busy: boolean; clear(): void; remove(item: Resource): void; changeStatus(status: "published" | "archived"): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const navigate = useNavigate();
  const { showToast } = useToast();
  async function reuse(resource: Resource) {
    try { await navigator.clipboard.writeText(promptTextFor(resource)); }
    catch { showToast("复制失败，请选中提示词手动复制", { tone: "error" }); return; }
    showToast("已复制提示词，正在前往创建新方案");
    void navigate({ href: "/create/suite?prefillName=" + encodeURIComponent(resource.title + " · 复用方案") });
  }
  return <aside aria-label="图片详情" className="grid min-w-0 auto-rows-max content-start gap-4 overflow-auto rounded-xl border border-solid border-border bg-card p-4 wrap-anywhere">
    <header className="flex items-center justify-between">
      <strong className="text-base">图片详情</strong>
      {item && <Button variant="ghost" size="icon" aria-label="清除详情" onClick={clear}><X /></Button>}
    </header>
    {!item ? <p className="text-muted-foreground">选择一张图片资产，查看生成参数与提示词快照。</p> : <>
      <Preview item={item} />
      <div className="grid gap-2">
        <h2 className="text-lg">{item.title}</h2>
        <p className="text-muted-foreground">{item.summary || stageLabel(item.stage)}</p>
        <div className="flex flex-wrap gap-1">
          <Badge variant="secondary">{statusLabel(item.status)}</Badge>
          <Badge variant="outline">{resourceLabel(item)}</Badge>
          <Badge variant="outline">{item.stage === "aplus_image" ? "A+详情" : stageLabel(item.stage)}</Badge>
          {item.source.generatedBy === "image_editor" && <Badge variant="outline">编辑生成</Badge>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {item.resourceType === "reverse_reference_asset" && <>
          <Button disabled={item.status === "published" || busy} onClick={() => changeStatus("published")}>发布</Button>
          <Button variant="outline" disabled={item.status === "archived" || busy} onClick={() => changeStatus("archived")}>归档</Button>
        </>}
        {item.previewUrl && <Button asChild variant="outline"><a href={item.previewUrl} download={item.title + ".png"}>下载图片</a></Button>}
        <Button variant="outline" className="text-destructive!" disabled={busy} onClick={() => remove(item)}>删除图片</Button>
      </div>
      <Separator />
      <Button variant="outline" onClick={() => setExpanded(true)}>查看完整提示词快照</Button>
      <Snapshot item={item} />
      <Button onClick={() => void reuse(item)}>复制提示词并新建方案</Button>
      <Separator />
      <strong>生成参数</strong>
      <Parameters item={item} />
      <strong>资产信息</strong>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-2 text-xs text-muted-foreground [&_dd]:m-0 [&_dd]:text-foreground">
        <dt>资源 ID</dt><dd>{item.id}</dd>
        <dt>版本</dt><dd>{item.resourceVersionId}</dd>
        <dt>来源</dt><dd>{[sourceOriginLabel(item), item.source.objectKey ?? item.source.code].filter(Boolean).join(" · ") || "工作台业务对象"}</dd>
        <dt>更新时间</dt><dd>{new Date(item.updatedAt).toLocaleString("zh-CN")}</dd>
      </dl>
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="w-[min(880px,92vw)] grid-cols-1 wrap-anywhere">
          <div className="flex justify-between">
            <DialogTitle>{item.title}</DialogTitle>
            <DialogClose asChild><Button variant="ghost" size="icon" aria-label="关闭提示词"><X /></Button></DialogClose>
          </div>
          <DialogDescription>{resourceLabel(item)} · {stageLabel(item.stage)} · 历史快照，只读</DialogDescription>
          <div className="grid grid-cols-[1fr_1.6fr] items-start gap-6">
            <div className="grid gap-3"><Preview item={item} /><Parameters item={item} /></div>
            <Snapshot item={item} />
          </div>
        </DialogContent>
      </Dialog>
    </>}
  </aside>;
}

export function ImageAssetsPage() {
  const { guest } = useGuestPreview();
  const client = useQueryClient();
  const key = queryKeys.assets(draftScope(useAuth()));
  const { showToast } = useToast();
  const search = useZodForm(libraryListSchema.pick({ query: true }));
  const [query, setQuery] = useState("");
  const [type, setType] = useState<typeof types[number][0]>("all");
  const [status, setStatus] = useState<typeof statuses[number][0]>("published");
  const [page, setPage] = useState(1);
  const [selectedId, select] = useState<string | null>();
  const [checked, setChecked] = useState<string[]>([]);
  const [removal, setRemoval] = useState<Removal>();
  const filters = {
    scope: "image" as const, query, page, pageSize: PAGE_SIZE,
    resourceType: type === "all" ? undefined : type, status: status === "all" ? undefined : status,
  };
  const list = useQuery({
    queryKey: [...key, filters], queryFn: () => suiteApi.listLibraryResources(filters), enabled: !guest, staleTime: 0,
  });
  const items = list.data?.items.filter(item => item.resourceType !== "prompt_template" && item.resourceType !== "input_image") ?? [];
  const total = list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const selected = selectedId === null ? undefined : items.find(item => item.id === selectedId) ?? items[0];
  const ids = items.filter(item => checked.includes(item.id)).map(item => item.id);
  const allChecked = !!items.length && ids.length === items.length;
  function reset(next = 1) {
    setPage(next);
    select(undefined);
    setChecked([]);
  }
  useEffect(() => {
    if (list.data && page > pages) reset(pages);
  }, [list.data, page, pages]);

  const refresh = () => client.invalidateQueries({ queryKey: key });
  const change = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "archived" | "published" }) => suiteApi.setLibraryResourceStatus(id, status),
    onSuccess: (_, { status }) => {
      showToast(status === "published" ? "资源已发布" : "资源已归档");
      return refresh();
    },
  });
  const remove = useMutation({
    mutationFn: async (target: Removal) => {
      if ("resource" in target) {
        await suiteApi.deleteLibraryResource(target.resource.id);
        return [target.resource.id];
      }
      const result = await suiteApi.batchDeleteLibraryResources(libraryDeleteSchema.parse(target).ids);
      return [...new Set([...result.deletedIds, ...result.alreadyDeletedIds])];
    },
    onSuccess: (removed, target) => {
      setChecked(current => current.filter(id => !removed.includes(id)));
      showToast("resource" in target ? "图片已从资源库删除" : "已删除 " + removed.length + " 张图片");
      return refresh();
    },
    onSettled: () => setRemoval(undefined),
  });
  const busy = change.isPending || remove.isPending;
  const error = list.error || change.error || remove.error;
  return <AppShell activeNav="assets" fullHeight crumbs={[{ label: "图片库" }]}
    statusText={guest ? undefined : list.isFetching ? "正在同步图片资产…" : "共 " + total + " 项"}
    statusTone={list.isFetching ? "running" : error ? "error" : "pass"}>
    <title>图片库 · PicAgent</title>
    <main aria-label="图片库" className="grid min-h-0 flex-1 grid-cols-[188px_minmax(0,1fr)_minmax(320px,28%)] gap-4 p-4">
      <Card className="content-start overflow-auto p-3">
        <h2 className="px-2 text-base">图片筛选</h2>
        <LibraryFilter label="资产类型" name="resourceType" value={type} options={types} onChange={value => { setType(value); reset(); }} />
        <Separator />
        <LibraryFilter label="状态" name="resourceStatus" value={status} options={statuses} onChange={value => { setStatus(value); reset(); }} />
        <p className="px-2 text-xs leading-relaxed text-muted-foreground">图片库仅沉淀 AI 生成与派生图片，每张保留对应提示词快照。删除不影响历史引用。</p>
      </Card>
      <section className="flex min-h-0 flex-col gap-3">
        <form className="flex items-center gap-2" onSubmit={search.handleSubmit(({ query: value }) => {
          if (guest) return;
          const next = value?.trim() ?? "";
          if (next === query && page === 1) void list.refetch();
          setQuery(next);
          reset();
        })}>
          <h1 className="mr-auto shrink-0 text-xl">图片资产</h1>
          <Input type="search" className="max-w-xs" {...search.register("query")} placeholder="搜索图片资产标题或摘要" aria-label="搜索图片资产" />
          <Button className="shrink-0" disabled={guest}>搜索</Button>
        </form>
        {guest ? <GuestPreviewEmptyState variant="page" name="图片库" description="在这里检索和管理已归档的图片资产。" /> : <>
          <div className="flex flex-wrap items-center gap-2">
            <Label><Checkbox checked={allChecked || (ids.length ? "indeterminate" : false)} disabled={!items.length || busy}
              onCheckedChange={() => setChecked(allChecked ? [] : items.map(item => item.id))} />全选当前页</Label>
            <span className="mr-auto text-muted-foreground">{ids.length ? `已选 ${ids.length} / ${items.length} 项 · 共 ${total} 项` : `当前共 ${total} 项`}</span>
            {!!ids.length && <Button variant="ghost" onClick={() => setChecked([])}>取消选择</Button>}
            <Button variant="outline" className="text-destructive!" disabled={!ids.length || busy} onClick={() => setRemoval({ ids })}>
              {ids.length ? `批量删除 (${ids.length})` : "批量删除"}
            </Button>
          </div>
          {error && <p role="alert" className="text-destructive">{error.message}
            <Button variant="link" onClick={() => { change.reset(); remove.reset(); void list.refetch(); }}>重新加载</Button></p>}
          <div className="min-h-0 flex-1 overflow-auto p-1">
            {list.isPending ? <p role="status">正在加载图片资产…</p> : items.length ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-3">
                {items.map(item => <article key={item.id} aria-label={item.title} className="relative min-w-0">
                  <button type="button" aria-pressed={item === selected} onClick={() => select(item.id)}
                    className={cn("grid w-full cursor-pointer grid-cols-1 gap-1 rounded-xl border border-solid bg-card p-2 text-left shadow-sm hover:border-primary",
                      item === selected ? "border-primary ring-1 ring-primary" : "border-border")}>
                    <Preview item={item} thumbnail />
                    <Badge variant="secondary" className="absolute top-3 right-3">{statusLabel(item.status)}</Badge>
                    <strong className="mt-1 truncate">{item.title}</strong>
                    <span className="truncate text-xs text-muted-foreground">{item.summary || stageLabel(item.stage)}</span>
                    <span className="flex justify-between text-xs text-muted-foreground">{resourceLabel(item)}<span>{item.resourceVersionId.slice(0, 8)}</span></span>
                  </button>
                  <Checkbox className="absolute top-3 left-3 size-5" aria-label={"选择 " + item.title} checked={ids.includes(item.id)}
                    disabled={busy} onCheckedChange={value => setChecked(value ? [...ids, item.id] : ids.filter(id => id !== item.id))} />
                </article>)}
              </div>
            ) : !error && <div className="mt-12 text-center"><strong>没有匹配的图片资产</strong><p>可以调整搜索词、状态或左侧筛选条件。</p></div>}
          </div>
          <footer className="flex items-center gap-2" aria-label="图片资产分页">
            <span className="mr-auto">第 {page} / {pages} 页 · 共 {total} 项</span>
            <Button variant="outline" disabled={list.isFetching || busy || page <= 1} onClick={() => reset(page - 1)}>上一页</Button>
            <Button variant="outline" disabled={list.isFetching || busy || page >= pages} onClick={() => reset(page + 1)}>下一页</Button>
          </footer>
        </>}
      </section>
      <Inspector key={selected?.id} item={selected} clear={() => select(null)} busy={busy}
        remove={resource => setRemoval({ resource })} changeStatus={status => selected && change.mutate({ id: selected.id, status })} />
    </main>
    {removal && <ConfirmAction
      title={"resource" in removal ? `确认删除「${removal.resource.title}」？` : `确认删除已选的 ${removal.ids.length} 张图片？`}
      description="删除后将从图片资源库和资源选择弹窗中移除，删除后不会影响已生成的任务和历史记录。"
      busy={remove.isPending} confirmLabel="确认删除" onConfirm={() => remove.mutate(removal)} onCancel={() => setRemoval(undefined)} />}
  </AppShell>;
}
