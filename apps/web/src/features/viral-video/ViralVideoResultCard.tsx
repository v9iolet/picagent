import { Play, Maximize2 } from "lucide-react";
import { Button } from "../../components/shadcn/button";
import { Card } from "../../components/shadcn/card";
import { ModelSettingsMessage } from "../../pages/shared";
import { useEffect, useState } from "react";
import { currentVersion, inFlight, type ViralTask, type ViralVersion } from "../../api/viral-video";
import { VIRAL_TYPES, VIRAL_SHORT_DRAMA_TYPES } from "@picagent/shared/viral-video";

export type PreviewMode = "script" | "edit" | "copy" | "snapshot";
export interface TaskActions {
  busy: boolean;
  selectVersion(task: ViralTask, version: ViralVersion): void;
}
export function Versions({ task, busy, selectVersion }: TaskActions & { task: ViralTask }) {
  if (task.versions.length < 2) return null;
  return (
    <div role="group" className="flex flex-wrap gap-1" aria-label="视频版本">
      {task.versions.map((v) => (
        <Button size="sm"
          type="button"
          variant={task.currentVersionId === v.id ? "default" : "outline"}
          key={v.id}
          aria-pressed={task.currentVersionId === v.id}
          disabled={busy || v.status !== "completed" || task.currentVersionId === v.id}
          onClick={() => selectVersion(task, v)}
        >
          v{v.versionNo}
          {inFlight(v) ? " · 生成中" : v.status === "failed" ? " · 失败" : ""}
        </Button>
      ))}
    </div>
  );
}
export function VersionProgress({ version }: { version: ViralVersion }) {
  const [now, setNow] = useState(Date.now);
  const [queued] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const start = Date.parse(version.createdAt || version.submittedAt || "") || queued;
  return (
    <p role="status">
      v{version.versionNo} · {version.status === "pending" ? "排队中" : "渲染中"} · 已耗时{" "}
      {Math.max(0, Math.floor((now - start) / 1000))} 秒
    </p>
  );
}

export function ViralVideoResultCard({
  task,
  open,
  sync,
  retry,
  ...actions
}: TaskActions & {
  task: ViralTask;
  open(mode: PreviewMode): void;
  sync(): void;
  retry(): void;
}) {
  const selected = currentVersion(task);
  const latest = task.versions[task.versions.length - 1];
  const types: Record<string, { name: string }> = { ...VIRAL_TYPES, ...VIRAL_SHORT_DRAMA_TYPES };
  return (
    <Card role="article" aria-label={task.title} className="min-w-0 max-w-[340px] gap-2 p-3 [overflow-wrap:anywhere]">
      <header>
        <small>
          第 {task.ordinal} 条 · {types[task.scriptType]?.name ?? "自定义脚本"}
        </small>
        <h3 className="m-0 text-sm">{task.title}</h3>
      </header>
      <div role="group" aria-label="成片画面" className="relative mx-auto grid max-h-[clamp(240px,39vh,420px)] w-full place-items-center overflow-hidden rounded-lg bg-[#191c22] text-white" style={{ aspectRatio: selected.aspectRatio?.replace(":", "/") }}>
        {selected.videoUrl ? (
          <>
            <video className="absolute inset-0 size-full object-contain"
              src={selected.videoUrl}
              preload="metadata"
              muted
              playsInline
              onMouseEnter={(e) => void e.currentTarget.play().catch(() => {})}
              onMouseLeave={(e) => e.currentTarget.pause()}
            />
            <Button size="icon" className="absolute size-10 rounded-full bg-black/60" aria-label="播放预览" onClick={() => open("script")}>
              <Play />
            </Button>
            <Button size="icon" className="absolute right-2 bottom-2 bg-black/60" aria-label="全屏预览" onClick={() => open("script")}>
              <Maximize2 />
            </Button>
          </>
        ) : (
          <span>{latest.status === "failed" ? "视频生成失败" : "等待成片"}</span>
        )}
      </div>
      {inFlight(latest) && <VersionProgress key={latest.id} version={latest} />}
      {latest.status === "failed" && (
        <p role="alert" className="m-0 grid gap-2 rounded-md bg-red-50 p-2 text-sm text-red-800">
          <span>生成失败 · <ModelSettingsMessage code={latest.errorCode ?? undefined} message={latest.errorMessage || "视频服务未返回成片"} /></span>
          <span className="flex flex-wrap gap-1">
            {Boolean(latest.providerTaskId?.trim()) && (
              <Button variant="outline" size="sm" type="button" disabled={actions.busy} onClick={sync}>同步上游结果</Button>
            )}
            <Button variant="outline" size="sm" type="button" disabled={actions.busy} onClick={retry}>原样重试</Button>
          </span>
        </p>
      )}
      <Versions task={task} {...actions} />
      {task.postCopy && (
        <div role="group" aria-label="社媒文案摘要" className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 rounded-md bg-muted p-2 [&_button]:col-start-2 [&_button]:row-span-2 [&_button]:row-start-1">
          <strong>{task.postCopy.title}</strong>
          <small>{task.postCopy.hashtags.join(" ")}</small>
          <Button variant="outline" size="sm" type="button" onClick={() => open("copy")}>
            查看发布文案
          </Button>
        </div>
      )}
      <footer className="flex flex-wrap items-center gap-1">
        <Button variant="outline" size="sm" type="button" onClick={() => open("script")}>
          大图预览与改词
        </Button>
        {selected.videoUrl && (
          <Button asChild size="sm" variant="outline"><a href={selected.videoUrl + "?download=1"} download>
            下载 MP4
          </a></Button>
        )}
        <Button size="sm" type="button" onClick={() => open("edit")}>
          改提示词重出
        </Button>
      </footer>
    </Card>
  );
}
