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
    <div className="vv-row vv-versions" aria-label="视频版本">
      {task.versions.map((v) => (
        <button
          type="button"
          key={v.id}
          aria-pressed={task.currentVersionId === v.id}
          disabled={busy || v.status !== "completed" || task.currentVersionId === v.id}
          onClick={() => selectVersion(task, v)}
        >
          v{v.versionNo}
          {inFlight(v) ? " · 生成中" : v.status === "failed" ? " · 失败" : ""}
        </button>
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
    <article className="vv-card">
      <header>
        <small>
          第 {task.ordinal} 条 · {types[task.scriptType]?.name ?? "自定义脚本"}
        </small>
        <h3>{task.title}</h3>
      </header>
      <div className="vv-media" style={{ aspectRatio: selected.aspectRatio?.replace(":", "/") }}>
        {selected.videoUrl ? (
          <>
            <video
              src={selected.videoUrl}
              preload="metadata"
              muted
              playsInline
              onMouseEnter={(e) => void e.currentTarget.play().catch(() => {})}
              onMouseLeave={(e) => e.currentTarget.pause()}
            />
            <button type="button" className="vv-play" aria-label="播放预览" onClick={() => open("script")}>
              ▶
            </button>
            <button type="button" className="vv-full" aria-label="全屏预览" onClick={() => open("script")}>
              ⛶
            </button>
          </>
        ) : (
          <span>{latest.status === "failed" ? "视频生成失败" : "等待成片"}</span>
        )}
      </div>
      {inFlight(latest) && <VersionProgress key={latest.id} version={latest} />}
      {latest.status === "failed" && (
        <p role="alert">
          <span>生成失败 · <ModelSettingsMessage code={latest.errorCode ?? undefined} message={latest.errorMessage || "视频服务未返回成片"} /></span>
          <span className="vv-alert-actions">
            {Boolean(latest.providerTaskId?.trim()) && (
              <button type="button" disabled={actions.busy} onClick={sync}>同步上游结果</button>
            )}
            <button type="button" disabled={actions.busy} onClick={retry}>原样重试</button>
          </span>
        </p>
      )}
      <Versions task={task} {...actions} />
      {task.postCopy && (
        <div className="vv-copy">
          <strong>{task.postCopy.title}</strong>
          <small>{task.postCopy.hashtags.join(" ")}</small>
          <button type="button" onClick={() => open("copy")}>
            查看发布文案
          </button>
        </div>
      )}
      <footer>
        <button type="button" onClick={() => open("script")}>
          大图预览与改词
        </button>
        {selected.videoUrl && (
          <a href={selected.videoUrl + "?download=1"} download>
            下载 MP4
          </a>
        )}
        <button type="button" onClick={() => open("edit")}>
          改提示词重出
        </button>
      </footer>
    </article>
  );
}
