import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PROMPT_STAGES, templateCreateSchema, templatePatchSchema } from "@picagent/shared/resource-schemas";
import { X } from "lucide-react";
import * as z from "zod";
import { suiteApi, type ApiLibraryResource as Resource, type ApiPromptTemplateCopy as Version } from "../api/client";
import { AppShell } from "../components/AppShell";
import { Choice } from "../components/Choice";
import { Field } from "../components/Field";
import { Badge } from "../components/shadcn/badge";
import { Button } from "../components/shadcn/button";
import { Card } from "../components/shadcn/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle, DialogTrigger } from "../components/shadcn/dialog";
import { Input } from "../components/shadcn/input";
import { Separator } from "../components/shadcn/separator";
import { Textarea } from "../components/shadcn/textarea";
import { useToast } from "../components/ui/ToastProvider";
import { useAuth } from "../context/AuthContext";
import { LibraryFilter } from "../features/library/LibraryFilter";
import { promptTextFor, stageLabel, templateStatusLabel, templateUsedBy } from "../features/library/library-helpers";
import { draftScope } from "../lib/draft-scope";
import { useZodForm } from "../lib/form";
import { queryKeys } from "../lib/query";
import { cn } from "../lib/utils";

const statuses = [["published", "在用"], ["retired", "已下架"], ["draft", "草稿"], ["all", "全部"]] as const;
const stages = PROMPT_STAGES.map(stage => [stage, stageLabel(stage)] as const);
const messages = { name: "请填写模板名称，最多 200 字", body: "请填写 System Prompt", code: "请填写模板代码，最多 160 字" };
const draftSchema = templatePatchSchema.pick({ name: true, body: true, userPromptTemplate: true }).required();
type Draft = z.output<typeof draftSchema>;
type Operation = { action: "copy" | "publish" | "retire"; version: Version } | { action: "save"; version: Version; draft: Draft };

function NewTemplate({ stage, close, created }: { stage: Version["stage"]; close(): void; created(version: Version): void }) {
  const generatesImage = stage === "base_refine" || stage === "task_image" || stage === "aplus_image";
  const form = useZodForm(templateCreateSchema, {
    defaultValues: { stage, kind: generatesImage ? "direct_generation" : "planner", executionTarget: generatesImage ? "image_model" : "llm" }, mode: "onTouched", messages,
  });
  const { errors } = form.formState;
  const create = useMutation({ mutationFn: suiteApi.createPromptTemplate, onSuccess: created });
  return <Dialog open onOpenChange={open => { if (!open && !create.isPending) close(); }}>
    <DialogContent>
      <DialogTitle>新建模板草稿</DialogTitle>
      <DialogDescription>保存后可在草稿中检查内容，发布后才会用于创作。</DialogDescription>
      <form noValidate className="grid gap-3" onSubmit={form.handleSubmit(data => create.mutate(data))}>
        <Field label="模板代码" error={errors.code?.message}><Input {...form.register("code")} /></Field>
        <Field label="模板名称" error={errors.name?.message}><Input {...form.register("name")} /></Field>
        <div className="grid grid-cols-3 gap-2">
          <Choice label="执行阶段" options={stages} value={form.watch("stage")} onChange={value => form.setValue("stage", value)} />
          <Choice label="模板类型" options={[[ "planner", "规划" ], ["direct_generation", "直接生成"], ["repair", "修复"]]}
            value={form.watch("kind")} onChange={value => form.setValue("kind", value)} />
          <Choice label="执行目标" options={[["llm", "语言模型"], ["image_model", "生图模型"]]}
            value={form.watch("executionTarget")} onChange={value => form.setValue("executionTarget", value)} />
        </div>
        <Field label="System Prompt" error={errors.body?.message}><Textarea rows={5} {...form.register("body")} /></Field>
        <Field label="User Prompt 模板"><Textarea {...form.register("userPromptTemplate")} /></Field>
        {create.error && <p className="text-destructive" role="alert">{create.error.message}</p>}
        <DialogFooter>
          <DialogClose asChild><Button type="button" disabled={create.isPending} variant="outline">取消</Button></DialogClose>
          <Button disabled={create.isPending}>创建草稿</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

function Editor({ version, busy, run }: { version: Version; busy: boolean; run(op: Operation): void }) {
  const editable = version.status === "draft";
  const form = useZodForm(draftSchema, { mode: "onTouched", messages, defaultValues: {
    name: version.name, body: version.body, userPromptTemplate: version.userPromptTemplate ?? "",
  } });
  const { errors, isDirty } = form.formState;
  return <form className="grid gap-3" noValidate onSubmit={form.handleSubmit(draft => {
    if (editable && !busy) run({ action: "save", version, draft });
  })}>
    {!editable && <p className="rounded-md bg-muted p-2">只读版本，修改请点击上方“复制新草稿”。</p>}
    <Field label="模板名称" error={errors.name?.message}><Input {...form.register("name")} readOnly={!editable || busy} /></Field>
    <Field label="System Prompt" error={errors.body?.message}><Textarea rows={6} {...form.register("body")} readOnly={!editable || busy} /></Field>
    <Field label="User Prompt 模板"><Textarea rows={4} {...form.register("userPromptTemplate")} readOnly={!editable || busy} /></Field>
    {editable && <div className="flex items-center gap-2">
      <Button disabled={busy}>保存草稿</Button>
      <Button type="button" variant="outline" disabled={busy || isDirty} onClick={() => run({ action: "publish", version })}>发布此版本</Button>
      {isDirty && <small>请先保存修改</small>}
    </div>}
  </form>;
}

function TemplateDetails({ item, close }: { item: Resource; close(): void }) {
  const templateId = String(item.source.templateId ?? "");
  const key = queryKeys.templates(draftScope(useAuth()));
  const client = useQueryClient();
  const { showToast } = useToast();
  const [id, setId] = useState(item.templateVersionId);
  const [revision, setRevision] = useState(0);
  const versionsKey = [...key, "versions", templateId];
  const { data: versions = [], error } = useQuery({
    queryKey: versionsKey, enabled: !!templateId, queryFn: () => suiteApi.listPromptTemplateVersions(templateId),
  });
  const active = versions.find(version => version.templateVersionId === id) ?? versions[0];
  const mutation = useMutation({
    mutationFn: (op: Operation) => {
      const versionId = op.version.templateVersionId;
      switch (op.action) {
        case "copy": return suiteApi.copyPromptTemplateVersion(versionId);
        case "save": return suiteApi.updatePromptTemplate(versionId, op.draft);
        case "publish": return suiteApi.publishPromptTemplate(versionId);
        case "retire": return suiteApi.retirePromptTemplate(versionId);
      }
    },
    onSuccess: async (result, { action }) => {
      showToast({ copy: "已创建模板草稿 v" + result.versionNo, save: "模板草稿已保存", publish: "模板版本已发布", retire: "模板版本已下线" }[action]);
      await Promise.all([client.invalidateQueries({ queryKey: versionsKey }), client.invalidateQueries({ queryKey: [...key, "list"] })]);
      setId(result.templateVersionId);
      setRevision(n => n + 1);
    },
  });
  const busy = mutation.isPending;
  const run = mutation.mutate;
  return <>
    <div className="flex items-center justify-between">
      <strong className="text-base">模板详情与版本</strong>
      <Button variant="ghost" size="icon" aria-label="清除详情" onClick={close}><X /></Button>
    </div>
    <h2 className="text-lg">{active?.name ?? item.title}</h2>
    <div className="flex gap-2">
      <Badge variant="outline">{stageLabel(item.stage)}</Badge>
      <Badge variant="secondary">v{String(active?.versionNo ?? item.source.versionNo)} · {templateStatusLabel(active?.status ?? item.status)}</Badge>
    </div>
    <p>{item.summary || stageLabel(item.stage)}</p>
    <dl className="m-0 grid grid-cols-[auto_1fr] gap-2 text-xs text-muted-foreground [&_dd]:m-0 [&_dd]:text-foreground">
      <dt>使用功能</dt><dd>{templateUsedBy(item).join("、") || "未绑定运行功能（历史模板）"}</dd>
      <dt>资源 ID</dt><dd>{item.id}</dd>
      <dt>模板代码</dt><dd>{String(item.source.code ?? "未记录")}</dd>
      <dt>当前版本 ID</dt><dd>{active?.templateVersionId ?? item.resourceVersionId}</dd>
      <dt>更新时间</dt><dd>{new Date(item.updatedAt).toLocaleString("zh-CN")}</dd>
    </dl>
    <div className="flex gap-2">
      <Dialog>
        <DialogTrigger asChild><Button variant="outline">查看完整正文</Button></DialogTrigger>
        <DialogContent className="w-[min(800px,90vw)] grid-cols-1 wrap-anywhere">
          <DialogTitle>{active?.name ?? item.title}</DialogTitle>
          <DialogDescription>System Prompt 正文 · v{String(active?.versionNo ?? item.source.versionNo)} · 当前版本快照</DialogDescription>
          <pre className="whitespace-pre-wrap">{active?.body ?? promptTextFor(item)}</pre>
          <DialogClose asChild><Button variant="outline" aria-label="关闭正文预览">关闭</Button></DialogClose>
        </DialogContent>
      </Dialog>
      <Button disabled={!active || busy} onClick={() => run({ action: "copy", version: active })}>复制新草稿</Button>
    </div>
    <Separator />
    <strong>模板版本管理</strong>
    {(error || mutation.error) && <p role="alert" className="text-destructive">{(error || mutation.error)?.message}</p>}
    <div role="group" aria-label="模板版本" className="grid gap-1">
      {versions.map(version => <div key={version.templateVersionId} className="flex gap-1">
        <Button className="flex-1 justify-between" aria-pressed={active === version} disabled={busy}
          variant={active === version ? "secondary" : "ghost"} onClick={() => setId(version.templateVersionId)}>
          <span>v{version.versionNo} · {templateStatusLabel(version.status)}</span>
          <small>{version.templateVersionId.slice(0, 8)}</small>
        </Button>
        {version.status === "published" && <Button disabled={busy} variant="outline" onClick={() => run({ action: "retire", version })}>下线</Button>}
        {version.status === "draft" && active !== version && <Button disabled={busy} onClick={() => run({ action: "publish", version })}>发布</Button>}
      </div>)}
    </div>
    {active && <Editor key={active.templateVersionId + revision} version={active} busy={busy} run={run} />}
  </>;
}

export function PromptTemplatesPage() {
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState<"all" | Version["stage"]>("all");
  const [status, setStatus] = useState<typeof statuses[number][0]>("published");
  const [selectedId, select] = useState<string | null>();
  const [creating, setCreating] = useState(false);
  const key = queryKeys.templates(draftScope(useAuth()));
  const client = useQueryClient();
  const search = useZodForm(z.object({ query: z.string().trim() }));
  const filters = { resourceType: "prompt_template" as const, status: status === "all" ? undefined : status,
    stage: stage === "all" ? undefined : stage, query, pageSize: 100 };
  const list = useQuery({ queryKey: [...key, "list", filters], queryFn: () => suiteApi.listLibraryResources(filters) });
  const items = list.data?.items ?? [];
  const selected = selectedId === null ? undefined : items.find(item => item.templateVersionId === selectedId) ?? items[0];
  return <AppShell activeNav="templates" fullHeight crumbs={[{ label: "模板库" }]}
    statusText={list.isFetching ? "正在同步提示词模板…" : "已加载 " + items.length + " 项"}
    statusTone={list.isFetching ? "running" : list.error ? "error" : "pass"}>
    <title>模板库 · PicAgent</title>
    <main className="grid min-h-0 flex-1 grid-cols-[190px_minmax(0,1fr)_minmax(350px,30%)] gap-4 p-4">
      <Card role="region" aria-label="模板筛选" className="content-start overflow-y-auto p-3">
        <h2 className="px-2 text-base">模板筛选</h2>
        <LibraryFilter name="templateStatus" label="状态" options={statuses} value={status} onChange={value => { select(undefined); setStatus(value); }} />
        <Separator />
        <LibraryFilter name="templateStage" label="执行阶段" options={[[ "all", "全部阶段" ], ...stages]} value={stage} onChange={value => { select(undefined); setStage(value); }} />
      </Card>
      <section className="flex min-h-0 flex-col gap-3">
        <header className="flex items-center justify-between">
          <h1 className="text-xl">提示词模板</h1>
          <Button onClick={() => setCreating(true)}>新建模板</Button>
        </header>
        <form className="flex gap-2" onSubmit={search.handleSubmit(data => {
          if (data.query === query) void list.refetch();
          setQuery(data.query);
          select(undefined);
        })}>
          <Input {...search.register("query")} type="search" placeholder="搜索提示词模板名称或正文" aria-label="搜索提示词模板" />
          <Button className="shrink-0" variant="outline">搜索</Button>
        </form>
        {list.error && <p role="alert" className="text-destructive">{list.error.message}</p>}
        <div role="region" aria-label="模板列表" className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(244px,1fr))] content-start gap-3 overflow-auto p-1">
          {list.isPending ? <p role="status">正在加载提示词模板…</p> : !items.length && !list.error ?
            <div><strong>没有匹配的提示词模板</strong><p>可以调整搜索词、状态或左侧执行阶段筛选条件。</p></div> :
            items.map(item => <article key={item.id} data-testid="template-card" aria-label={item.title}
              className={cn("relative grid content-start gap-2 rounded-xl border border-solid bg-card p-4 text-left shadow-sm wrap-anywhere hover:border-primary",
                selected === item ? "border-primary ring-1 ring-primary" : "border-border")}>
              <div className="flex justify-between gap-2">
                <Badge variant="secondary" data-testid="template-stage">{stageLabel(item.stage)}</Badge>
                <Badge variant={item.status === "published" ? "success" : "outline"}>{templateStatusLabel(item.status)}</Badge>
              </div>
              <h3 className="text-base">
                <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-left after:absolute after:inset-0"
                  aria-pressed={selected === item} onClick={() => select(item.templateVersionId)}>{item.title}</button>
              </h3>
              <div className="flex flex-wrap gap-1" aria-label="使用功能">
                {templateUsedBy(item).length ? templateUsedBy(item).map(feature => <Badge variant="outline" key={feature}>{feature}</Badge>) :
                  <Badge variant="secondary">未绑定运行功能</Badge>}
              </div>
              <p className="line-clamp-2 text-muted-foreground">{promptTextFor(item)}</p>
              <div className="flex justify-between gap-3 text-xs text-muted-foreground">v{String(item.source.versionNo ?? "-")}<span>{String(item.source.code ?? item.resourceVersionId.slice(0, 8))}</span></div>
            </article>)}
        </div>
      </section>
      <aside aria-label="模板详情与版本" key={selected?.id}
        className="grid min-w-0 auto-rows-max content-start gap-3 overflow-auto rounded-xl border border-solid border-border bg-card p-4 wrap-anywhere">
        {selected ? <TemplateDetails item={selected} close={() => select(null)} /> :
          <p className="text-muted-foreground">选择一个提示词模板，查看版本历史并管理草稿或发布版本。</p>}
      </aside>
    </main>
    {creating && <NewTemplate stage={stage === "all" ? "plan" : stage} close={() => setCreating(false)}
      created={version => {
        setCreating(false);
        setStatus("draft");
        setStage(version.stage);
        setQuery("");
        search.reset({ query: "" });
        select(version.templateVersionId);
        void client.invalidateQueries({ queryKey: key });
      }} />}
  </AppShell>;
}
