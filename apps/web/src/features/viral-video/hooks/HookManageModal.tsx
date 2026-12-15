import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { VIRAL_HOOK_CATEGORIES, VIRAL_MARKETS, VIRAL_SHORT_DRAMA_TYPES, VIRAL_TYPES } from "@picagent/shared/viral-video";
import { defaultHookMetadata } from "@picagent/shared/viral-video-hooks";
import type { HookCategory, HookFields, HookView } from "@picagent/shared/viral-video-hooks";
import { uploadWithProgress } from "../../../api/http";
import { hookApi } from "../../../api/viral-video-hooks";
import { Button } from "../../../components/shadcn/button";
import { Checkbox } from "../../../components/shadcn/checkbox";
import { Input } from "../../../components/shadcn/input";
import { Sheet, SheetContent, SheetTitle } from "../../../components/shadcn/sheet";
import { Textarea } from "../../../components/shadcn/textarea";
import { useDraftScope } from "../../../context/DraftBoundary";
import { useHookChoices, videoKeys } from "../viral-video-queries";
import { VideoSelect } from "../VideoSelect";
import { hookLanguages, readHookMetadata, speechModes } from "./hook-metadata";

interface Props {
  onClose(): void;
  onSaved(hook: HookView): void;
  onDeleted(id: string): void;
}

async function readFields(data: FormData, hook: HookView | undefined, progress: (value: number) => void) {
  const name = String(data.get("name") ?? "").trim();
  const intro = String(data.get("intro") ?? "").trim();
  const sort = String(data.get("sort") ?? "").trim();
  const sortOrder = Number(sort);
  if (!name || [...name].length > 40) throw new Error("名称须为 1 至 40 字");
  if (!intro || [...intro].length > 200) throw new Error("镜头手法须为 1 至 200 字");
  if (!sort || !Number.isInteger(sortOrder) || sortOrder < -2147483648 || sortOrder > 2147483647)
    throw new Error("排序须为 32 位整数");
  const fields: Partial<HookFields> = {
    name, intro, sortOrder, categoryCode: data.get("category") as HookCategory,
    ...readHookMetadata(data, hook),
  };
  if (data.get("source") === "external_url") {
    fields.videoSourceKind = "external_url";
    fields.externalVideoUrl = String(data.get("url"));
    fields.externalCoverUrl = String(data.get("coverUrl") || "") || null;
    fields.durationSeconds = Number(data.get("duration"));
  } else {
    const video = data.get("video") as File;
    const cover = data.get("cover") as File;
    if (video?.size) {
      const media = new FormData();
      media.set("video", video);
      if (cover?.size) media.set("cover", cover);
      progress(0);
      const uploaded = await uploadWithProgress<Awaited<ReturnType<typeof hookApi.upload>>>(
        "/api/viral-video/hooks/upload", media, { onProgress: progress },
      );
      Object.assign(fields, { videoSourceKind: "upload" }, uploaded);
    } else if (cover?.size || hook?.videoSourceKind !== "upload") throw new Error("请选择要上传的视频");
  }
  const duration = fields.durationSeconds ?? hook?.durationSeconds;
  if (fields.revealAtMs != null && duration != null && fields.revealAtMs / 1000 > duration)
    throw new Error("揭晓时刻不能超过钩子视频时长");
  return fields;
}

export function HookManageModal({ onClose, onSaved, onDeleted }: Props) {
  const scope = useDraftScope();
  const client = useQueryClient();
  const hooks = useHookChoices();
  const [id, setId] = useState("new");
  const [progress, setProgress] = useState<number>();
  const [confirm, setConfirm] = useState(false);
  const hook = hooks.data?.find(row => row.id === id);
  const refresh = () => client.invalidateQueries({ queryKey: videoKeys.hooks(scope) });
  const save = useMutation({
    mutationFn: async (data: FormData) => {
      if (hook?.isBuiltin || scope === "guest") throw new Error("此钩子仅供查看");
      const fields = await readFields(data, hook, setProgress);
      return hookApi.save(hook?.id, fields);
    },
    onSuccess: refresh,
    onSettled: () => setProgress(undefined),
    gcTime: 0,
  });
  const remove = useMutation({
    mutationFn: (id: string) => hookApi.remove(id),
    onSuccess: refresh,
  });
  const busy = save.isPending || remove.isPending;
  const error = hooks.error ?? save.error ?? remove.error;
  return <Sheet open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <SheetContent aria-describedby={undefined} className="max-w-[500px] text-sm">
      <header className="flex items-center justify-between">
        <SheetTitle className="m-0 text-lg">管理开头钩子</SheetTitle>
        <Button variant="outline" disabled={busy} onClick={onClose}>关闭</Button>
      </header>
      <VideoSelect label="选择钩子" disabled={busy || !hooks.data} value={id} onChange={value => {
        save.reset();
        remove.reset();
        setConfirm(false);
        setId(value);
      }} options={{ new: "新增钩子", ...Object.fromEntries(hooks.data?.map(row => [row.id, row.name]) ?? []) }} />
      {hooks.isLoading && <p role="status">正在加载钩子…</p>}
      {hooks.data && <form className="grid gap-3" onSubmit={event => {
        event.preventDefault();
        if (!busy && !hook?.isBuiltin) save.mutate(new FormData(event.currentTarget), { onSuccess: onSaved });
      }}>
        <HookFieldsEditor key={id} hook={hook} disabled={busy || !!hook?.isBuiltin} />
        {hook?.isBuiltin ? <p>内置钩子仅供查看</p> : <footer className="flex justify-end gap-2">
          {hook && <Button type="button" variant="outline" disabled={busy} onClick={() => {
            if (!confirm) setConfirm(true);
            else remove.mutate(hook.id, { onSuccess: () => onDeleted(hook.id) });
          }}>{confirm ? "确认删除" : "删除钩子"}</Button>}
          <Button type="submit" disabled={busy}>{busy ? "处理中…" : "保存钩子"}</Button>
        </footer>}
        {progress !== undefined && <label className="grid gap-1">上传视频与封面 {progress}%
          <progress className="w-full accent-primary" value={progress} max={100} />
        </label>}
      </form>}
      {error && <p role="alert" className="text-destructive">{error.message}</p>}
    </SheetContent>
  </Sheet>;
}

function HookFieldsEditor({ hook, disabled }: { hook?: HookView; disabled: boolean }) {
  const [source, setSource] = useState<string>(hook?.videoSourceKind ?? "upload");
  const [category, setCategory] = useState<string>(hook?.categoryCode ?? Object.keys(VIRAL_HOOK_CATEGORIES)[0]);
  return <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0 [&_label]:grid [&_label]:gap-1" disabled={disabled}>
    <label>名称<Input name="name" required maxLength={40} defaultValue={hook?.name} /></label>
    <VideoSelect label="分类" name="category" value={category} disabled={disabled} onChange={setCategory} options={VIRAL_HOOK_CATEGORIES} />
    <label>镜头手法<Textarea name="intro" required maxLength={200} defaultValue={hook?.intro} /></label>
    <HookMetadataEditor hook={hook} disabled={disabled} />
    <label>排序<Input type="number" name="sort" defaultValue={hook?.sortOrder ?? 0} /></label>
    <VideoSelect label="视频来源" name="source" value={source} disabled={disabled} onChange={setSource}
      options={{ upload: "本地上传视频（2–15s MP4/MOV）", external_url: "外部公网 HTTPS 链接" }} />
    {source === "upload" ? <>
      <label>视频文件<Input type="file" name="video" accept=".mp4,.mov" required={hook?.videoSourceKind !== source} /></label>
      <label>视频封面（选填）<Input type="file" name="cover" accept="image/jpeg,image/png,image/webp" /></label>
    </> : <>
      <label>视频链接<Input type="url" name="url" required defaultValue={hook?.externalVideoUrl ?? ""} /></label>
      <label>封面链接（选填）<Input type="url" name="coverUrl" defaultValue={hook?.externalCoverUrl ?? ""} /></label>
      <label>时长（秒）<Input type="number" name="duration" min={2} max={15} step="any" required defaultValue={hook?.durationSeconds} /></label>
    </>}
  </fieldset>;
}

const videoTypes = Object.fromEntries(
  Object.entries({ ...VIRAL_TYPES, ...VIRAL_SHORT_DRAMA_TYPES }).map(([key, type]) => [key, type.name]),
);

function HookMetadataEditor({ hook, disabled }: { hook?: HookView; disabled: boolean }) {
  const metadata = hook ?? defaultHookMetadata();
  const [mode, setMode] = useState<string>(metadata.speechMode);
  const [ratio, setRatio] = useState<string>(metadata.aspectRatio);
  function choices(name: "languages" | "markets" | "compatibleTypes", label: string, options: Record<string, string>) {
    const selected = metadata[name];
    const values = new Set([...selected, ...Object.keys(options)]);
    return <div role="group" aria-label={label} className="grid gap-1.5">
      {label}
      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
        {[...values].map(value => <label key={value} className="flex! items-center wrap-anywhere">
          <Checkbox name={name} value={value} disabled={disabled} defaultChecked={selected.includes(value)} />
          {options[value] ?? value}
        </label>)}
      </div>
    </div>;
  }
  return <details className="rounded-md border border-solid border-border p-2.5"
    onInvalidCapture={event => { event.currentTarget.open = true; }}>
    <summary className="cursor-pointer">钩子标注（选填）</summary>
    <div className="mt-3 grid gap-3">
      <div className="grid grid-cols-2 gap-2">
        <VideoSelect label="口播模式" name="speechMode" options={speechModes} value={mode} onChange={setMode} disabled={disabled} />
        <VideoSelect label="画面比例" name="aspectRatio" options={{ "9:16": "9:16", "1:1": "1:1", "16:9": "16:9" }}
          value={ratio} onChange={setRatio} disabled={disabled} />
      </div>
      <label>揭晓时刻（秒）<Input name="revealAt" type="number" min={0} max={15} step={0.001}
        defaultValue={metadata.revealAtMs == null ? "" : metadata.revealAtMs / 1000} /></label>
      <label>适用品类<Input name="productCategories" placeholder="如饮具、厨具" defaultValue={metadata.productCategories.join("、")} /></label>
      <label>手法标签<Input name="techniques" placeholder="如推近、反转" defaultValue={metadata.techniques.join("、")} /></label>
      <label>所需商品特征<Input name="requiredFeatures" placeholder="如透明、可折叠" defaultValue={metadata.requiredFeatures.join("、")} /></label>
      <small className="text-muted-foreground">多项用顿号或逗号分隔，每组最多 32 项，每项限 64 字。</small>
      {choices("languages", "钩子语言", hookLanguages)}
      {choices("markets", "适用市场", VIRAL_MARKETS)}
      {choices("compatibleTypes", "适用爆款类型", videoTypes)}
    </div>
  </details>;
}
