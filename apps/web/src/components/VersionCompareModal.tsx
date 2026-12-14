import { Modal } from "./ui/Modal";
import { buttonVariants } from "./shadcn/button";
import { useState } from "react";
import type { ApiSuiteTask, ApiTaskVersion } from "../api/client";
import type { LightboxPreview } from "./BeforeAfterLightbox";
import { Icon, ImageWithState } from "../pages/shared";

function promptExcerpt(version: ApiTaskVersion): string {
  const snapshot = version.promptSnapshot ?? {};
  const text = snapshot.finalPrompt ?? snapshot.prompt;
  return typeof text === "string" && text.trim() ? text.trim() : "未记录冻结提示词快照";
}

function modelLabel(task: ApiSuiteTask, version: ApiTaskVersion): string {
  const attempt = task.attempts.find((item) => item.id === version.attemptId);
  const channel = attempt?.contextSnapshot?.channel as { channelName?: string } | undefined;
  return attempt?.model ? [channel?.channelName, attempt.model].filter(Boolean).join(" · ") : "默认生图模型";
}

export function VersionCompareModal({
  task,
  onClose,
  onSelectVersion,
  onComparePreview,
}: {
  task: ApiSuiteTask;
  onClose: () => void;
  onSelectVersion: (task: ApiSuiteTask, versionId: string, selection: "current" | "final") => Promise<void>;
  onComparePreview: (preview: LightboxPreview) => void;
}) {
  const ordered = task.versions.slice().sort((a, b) => b.versionNumber - a.versionNumber);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => ordered.slice(0, 2).map((item) => item.id));
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const togglePick = (id: string) => {
    setSelectedIds((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      if (current.length >= 2) return [current[1], id];
      return [...current, id];
    });
  };

  const openSliderCompare = () => {
    if (selectedIds.length < 2) return;
    const picked = selectedIds
      .map((id) => ordered.find((item) => item.id === id))
      .filter((item): item is ApiTaskVersion => Boolean(item))
      .sort((a, b) => a.versionNumber - b.versionNumber);
    if (picked.length < 2) return;
    const [older, newer] = picked;
    onComparePreview({
      url: newer.previewUrl,
      title: `${task.title} · 版本对比`,
      subtitle: `v${older.versionNumber} vs v${newer.versionNumber}`,
      beforeUrl: older.previewUrl,
      beforeLabel: `旧版 · v${older.versionNumber}`,
      afterLabel: `新版 · v${newer.versionNumber}`,
    });
  };

  const handleSelect = async (versionId: string, selection: "current" | "final") => {
    setError("");
    setBusyId(`${versionId}:${selection}`);
    try {
      await onSelectVersion(task, versionId, selection);
    } catch {
      setError("版本选择失败，请重试。");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Modal size="xl" aria-labelledby="vc-title" onClose={onClose} className="grid grid-cols-1 gap-4 p-5">
        <header className="flex flex-wrap items-center justify-between gap-3 [&_span]:text-xs [&_span]:text-muted-foreground [&_h2]:text-lg">
          <div>
            <span>VERSION COMPARE GALLERY</span>
            <h2 id="vc-title">{task.title} · 多版本横向对比（共 {ordered.length} 版）</h2>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className={buttonVariants()}
              disabled={selectedIds.length < 2}
              onClick={openSliderCompare}
            >
              卷帘对比已选 2 版 ({selectedIds.length}/2)
            </button>
            <button type="button" className={buttonVariants({ variant: "ghost", size: "icon" })} aria-label="关闭版本对比" onClick={onClose}>
              <Icon name="x" />
            </button>
          </div>
        </header>

        {error && <p role="alert" className="text-destructive">{error}</p>}
        <div className="flex gap-4 overflow-x-auto p-1">
          {ordered.map((version) => {
            const picked = selectedIds.includes(version.id);
            return (
              <article key={version.id} data-picked={picked} className="grid w-80 shrink-0 content-start gap-3 rounded-xl border p-3 data-[picked=true]:ring-2">
                <div className="flex justify-between">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={picked} onChange={() => togglePick(version.id)} />
                    <strong>v{version.versionNumber}</strong>
                  </label>
                  <div className="flex gap-1 text-xs [&_span]:rounded [&_span]:px-2 [&_span]:py-1">
                    {version.isCurrent && <span className="bg-muted">当前版</span>}
                    {version.isFinal && <span className="bg-emerald-50 text-emerald-700">终版</span>}
                  </div>
                </div>
                <button
                  type="button"
                  className="h-[280px] overflow-hidden rounded-md"
                  onClick={() => onComparePreview({ url: version.previewUrl, title: `${task.title} · v${version.versionNumber}`, subtitle: `${version.width} × ${version.height}` })}
                >
                  <ImageWithState src={version.previewUrl} alt={`${task.title} v${version.versionNumber}`} loading="lazy" retryable={false} />
                </button>
                <div className="grid gap-1 text-xs text-muted-foreground">
                  <span>{version.width} × {version.height}</span>
                  <span>{modelLabel(task, version)}</span>
                  {version.createdAt && <span>{new Date(version.createdAt).toLocaleString("zh-CN")}</span>}
                </div>
                <p className="h-28 overflow-y-auto rounded-md bg-muted p-2 wrap-anywhere" title={promptExcerpt(version)}>{promptExcerpt(version)}</p>
                <div className="flex items-center gap-3 [&_button]:rounded-md [&_button]:border [&_button]:px-3 [&_button]:py-1">
                  <button
                    type="button"
                    disabled={version.isCurrent || busyId !== null}
                    onClick={() => void handleSelect(version.id, "current")}
                  >
                    {version.isCurrent ? "已是当前" : "设为当前"}
                  </button>
                  <button
                    type="button"
                    className="font-medium"
                    disabled={version.isFinal || busyId !== null}
                    onClick={() => void handleSelect(version.id, "final")}
                  >
                    {version.isFinal ? "已是终版" : "设为终版"}
                  </button>
                  <a className="ml-auto underline" href={version.previewUrl} download={`${task.title}_v${version.versionNumber}.png`}>下载</a>
                </div>
              </article>
            );
          })}
        </div>
    </Modal>
  );
}
