import * as z from "zod";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { creatorGenerationSchema } from "@picagent/shared/creation-schemas";
import { VIRAL_CREATOR_ATTRIBUTES } from "@picagent/shared/viral-video";
import type { CreatorForm, CreatorMarket, CreatorView } from "@picagent/shared/viral-video-creators";
import { deleteCreator, generateCreator, uploadCreator } from "../../../api/viral-video-creators";
import { useGuestPreview, GuestPreviewEmptyState } from "../../../components/GuestPreviewEmptyState";
import { Button } from "../../../components/shadcn/button";
import { Dialog, DialogContent, DialogTitle } from "../../../components/shadcn/dialog";
import { Input } from "../../../components/shadcn/input";
import { Textarea } from "../../../components/shadcn/textarea";
import { useOptionalAuth } from "../../../context/AuthContext";
import { useDraftScope } from "../../../context/DraftBoundary";
import { useZodForm } from "../../../lib/form";
import { VideoSelect } from "../VideoSelect";
import { useCreators, videoKeys } from "../viral-video-queries";
import { PresetManager } from "./PresetManager";

const labels = { gender: "性别", ethnicity: "外貌特征", age: "年龄段", bodyType: "身材" };
// The shared schema builds the four enum fields dynamically, so TS loses their literal keys.
const attribute = <K extends keyof typeof labels>(key: K) =>
  z.enum(Object.keys(VIRAL_CREATOR_ATTRIBUTES[key]) as CreatorForm[K][]);
const schema = creatorGenerationSchema.extend({
  gender: attribute("gender"), ethnicity: attribute("ethnicity"), age: attribute("age"), bodyType: attribute("bodyType"),
}).refine(row => [...(row.appearanceDetail ?? "")].length <= 300,
  { path: ["appearanceDetail"], message: "外貌细节最多 300 字" });
const defaults: CreatorForm = {
  gender: "any", ethnicity: "east_asian", age: "young_adult", bodyType: "standard", appearanceDetail: "",
};

function CreatorCard({ creator, selected, toggle, remove, disabled }: {
  creator: CreatorView; selected: boolean; toggle(): void; remove?: () => void; disabled: boolean;
}) {
  const [preview, setPreview] = useState<{ left: number; top: number } | null>(null);
  return <article className="relative min-w-0" onMouseLeave={() => setPreview(null)}>
    <Button type="button" variant="outline" className="grid h-auto w-full min-w-0 gap-1 p-1 text-xs aria-pressed:border-[#227354] aria-pressed:bg-[#f3faf6] aria-pressed:hover:bg-[#f3faf6]"
      aria-label={creator.name} aria-pressed={selected} disabled={disabled} onClick={toggle}
      onMouseEnter={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        const width = Math.min(280, window.innerWidth - 16);
        setPreview({ left: Math.max(8, rect.right + width + 16 <= window.innerWidth ? rect.right + 8 : rect.left - width - 8),
          top: Math.max(8, Math.min(rect.top, window.innerHeight - 382)) });
      }}>
      <img className="aspect-[3/4] w-full min-w-0 rounded object-cover" src={creator.thumbnailUrl} alt="" />
      <span className="min-w-0 truncate">{creator.name}</span>
    </Button>
    {remove && <Button className="absolute top-1 right-1 size-5 rounded-full" size="icon" type="button"
      aria-label={`删除${creator.name}`} disabled={disabled} onClick={remove}>×</Button>}
    {preview && createPortal(<img className="pointer-events-none fixed z-[90] max-h-[calc(100dvh-16px)] w-[280px] max-w-[95vw] rounded-lg object-contain shadow-lg"
      alt={creator.name + "肖像预览"} src={creator.imageUrl} style={preview}/>, document.body)}
  </article>;
}

export interface CreatorSelectorProps {
  market?: CreatorMarket;
  selected: CreatorView | null;
  onChange: (creator: CreatorView | null) => void;
}

export function CreatorSelectorSection({ market, selected, onChange }: CreatorSelectorProps) {
  const { guest, allowAction } = useGuestPreview();
  const auth = useOptionalAuth();
  const scope = useDraftScope();
  const client = useQueryClient();
  const [ai, setAi] = useState(false);
  const [library, setLibrary] = useState<"system" | "mine">("system");
  const [manage, setManage] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [generated, setGenerated] = useState<CreatorView[]>([]);
  const list = useCreators(library, market, !ai);
  const form = useZodForm(schema, { defaultValues: defaults });
  const detail = form.watch("appearanceDetail") ?? "";
  const count = [...detail].length;
  const refresh = () => client.invalidateQueries({ queryKey: videoKeys.creators(scope, "mine") });
  function forget(row: CreatorView) {
    setGenerated(items => items.filter(item => item.id !== row.id));
    if (selected?.id === row.id) onChange(null);
  }
  const upload = useMutation({ mutationFn: (file: File) => uploadCreator(file), onSuccess: refresh, gcTime: 0 });
  const remove = useMutation({
    mutationFn: (row: CreatorView) => deleteCreator(row.id),
    onSuccess: (_, row) => { forget(row); return refresh(); },
  });
  const generate = useMutation({
    mutationFn: generateCreator,
    onSuccess: row => {
      setGenerated(items => [row, ...items]);
      onChange(row);
      return refresh();
    },
  });
  const busy = upload.isPending || generate.isPending || remove.isPending;
  const error = upload.error ?? generate.error ?? remove.error ?? (!ai && list.error);
  function resetErrors() {
    upload.reset();
    remove.reset();
    generate.reset();
  }
  const rows = ai ? generated : list.data ?? [];
  const shown = !ai && library === "system" && selected?.sourceKind === "system_preset" && !rows.some(row => row.id === selected.id)
    ? [selected, ...rows] : rows;
  const grid = <div role="group" aria-label="出镜达人列表" className="grid grid-cols-[repeat(auto-fill,minmax(74px,1fr))] gap-2">
    {shown.map(row => <CreatorCard key={row.id} creator={row} selected={selected?.id === row.id}
      toggle={() => onChange(selected?.id === row.id ? null : row)} disabled={busy}
      remove={!ai && library === "mine" && !row.isBuiltin && row.sourceKind !== "system_preset"
        ? () => remove.mutate(row) : undefined}/>)}
  </div>;
  const choice = "aria-pressed:bg-[#18181b] aria-pressed:text-white! aria-pressed:hover:bg-[#18181b] transition-none";
  return <section className="grid gap-2" aria-label="出镜达人">
    <header className="flex items-center justify-between gap-2">
      <h2 className="shrink-0">出镜达人</h2>
      {selected && <span className="truncate">{selected.name} <Button variant="ghost" size="sm" type="button"
        onClick={() => onChange(null)}>清除选中</Button></span>}
    </header>
    <nav aria-label="达人来源" className="flex flex-wrap gap-2">
      {[false, true].map(value => <Button type="button" variant="outline" className={choice} key={String(value)}
        disabled={busy} aria-pressed={ai === value} onClick={() => { resetErrors(); setAi(value); }}>
        {value ? "AI 生成达人" : "达人库"}
      </Button>)}
    </nav>
    {ai ? <form aria-label="生成出镜达人" className="grid gap-2" onSubmit={form.handleSubmit(data => {
      if (allowAction()) generate.mutate({ ...data, market });
    })}>
      <div className="grid grid-cols-2 gap-2">
        {(Object.keys(labels) as (keyof typeof labels)[]).map(key =>
          <VideoSelect key={key} label={labels[key]} value={form.watch(key)}
            options={VIRAL_CREATOR_ATTRIBUTES[key]} onChange={value => form.setValue(key, value as CreatorForm[typeof key])} />)}
      </div>
      <label className="grid gap-1">外貌细节
        <Textarea {...form.register("appearanceDetail")} aria-invalid={count > 300} />
      </label>
      <small>{count} / 300</small>
      <Button type="submit" disabled={busy || count > 300}>{generate.isPending ? "正在生成达人…" : "AI 生成达人"}</Button>
      <strong>本次已生成</strong>
    </form> : <nav aria-label="达人库分类" className="flex flex-wrap gap-1">
      {(["system", "mine"] as const).map(key => <Button type="button" variant="ghost" size="sm" className={choice}
        key={key} disabled={busy} aria-pressed={library === key} onClick={() => { resetErrors(); setLibrary(key); }}>
        {key === "system" ? "系统推荐" : "我的达人"}
      </Button>)}
      {(!auth?.authEnabled || auth.user?.role === "admin") && <Button variant="outline" size="sm" type="button"
        className="ml-auto" disabled={busy} onClick={() => { resetErrors(); setManage(true); }}>管理预设</Button>}
    </nav>}
    {!ai && library === "mine" && (guest ? <>
      <GuestPreviewEmptyState name="我的达人" description="上传或管理自己的出镜达人。" />
      <Button variant="outline" type="button" onClick={allowAction}>上传达人</Button>
    </> : <label className="relative cursor-pointer rounded-md border border-dashed border-input p-2 text-center">
      {upload.isPending ? "正在上传…" : "+ 上传达人"}
      <Input className="absolute inset-0 h-full cursor-pointer opacity-0" type="file" accept="image/png,image/jpeg,image/webp"
        disabled={busy} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) { resetErrors(); upload.mutate(file); }
        }}/>
    </label>)}
    {!ai && list.isLoading && <small role="status">正在加载达人…</small>}
    {shown.length > 0 && <>
      {!expanded && grid}
      <Button type="button" variant="outline" onClick={() => setExpanded(true)}>查看全部出镜达人</Button>
    </>}
    {error && <p role="alert" className="text-destructive">{error.message}</p>}
    {manage && <PresetManager onClose={() => setManage(false)} onDeleted={forget} />}
    <Dialog open={expanded} onOpenChange={setExpanded}>
      <DialogContent aria-describedby={undefined} className="w-[min(700px,94vw)]">
        <header className="flex items-center justify-between">
          <DialogTitle className="m-0 text-lg">选择出镜达人</DialogTitle>
          <Button type="button" variant="outline" onClick={() => setExpanded(false)}>关闭</Button>
        </header>
        {grid}
      </DialogContent>
    </Dialog>
  </section>;
}
