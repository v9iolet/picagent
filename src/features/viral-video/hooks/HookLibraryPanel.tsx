import { useEffect, useRef, useState } from "react";
import { VIRAL_HOOK_CATEGORIES } from "../../../../shared/viral-video";
import { formatHookDuration } from "../../../../shared/viral-video-hooks";
import type { HookFilter, HookPage, HookView } from "../../../../shared/viral-video-hooks";
import { hookApi } from "../../../api/viral-video-hooks";
import { HookManageModal } from "./HookManageModal";
import { HookPreviewModal } from "./HookPreviewModal";
import "./hooks.css";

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
      player.currentTime = 0;
    }
    return () => player.pause();
  }, [active, autoplay, hover, hook.videoPreviewUrl]);
  return (
    <article className="hook-card" data-selected={selected ? "true" : undefined} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button type="button" className="hook-cover" aria-label={`预览${hook.name}`} onClick={onPreview}>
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
        <span>{formatHookDuration(hook.durationSeconds)}</span>
        {selected && <b>已引用</b>}
      </button>
      <div className="hook-card-info">
        <strong>{hook.name}</strong>
        <p>{hook.intro}</p>
        {!hook.canPassVideoReference && (
          <small>{hook.videoPreviewUrl ? "未配置公网存储" : "仅参考镜头手法"}</small>
        )}
        <button type="button" aria-pressed={selected} onClick={onSelect}>
          使用此开头
        </button>
      </div>
    </article>
  );
}

export function HookLibraryPanel({
  value,
  onChange,
  visible = true,
}: {
  value: HookView | null;
  onChange(hook: HookView | null): void;
  visible?: boolean;
}) {
  const [category, setCategory] = useState<HookFilter>("all");
  const [cursor, setCursor] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState<HookPage>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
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
    const syncDialog = () => setDialogOpen(Boolean(document.querySelector("dialog[open]")));
    const dialogs = new MutationObserver(syncDialog);
    dialogs.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["open"],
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
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError("");
    hookApi
      .list(category, cursor, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted)
          setPage((previous) => ({
            ...result,
            items: cursor ? [...previous!.items, ...result.items] : result.items,
          }));
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [category, cursor, revision]);
  function reload(filter: HookFilter) {
    setCategory(filter);
    setCursor(undefined);
    setPage(undefined);
    setBusy(true);
    setRevision((n) => n + 1);
  }
  const items = page?.items ?? [];
  return (
    <section className="hook-library" ref={panel} hidden={!visible} aria-label="开头钩子库">
      <header>
        <h2>开头钩子库</h2>
        <div className="hook-library-actions">
          <label>
            <input
              type="checkbox"
              role="switch"
              checked={autoplay}
              onChange={(e) => setAutoplay(e.target.checked)}
            />{" "}
            自动播放
          </label>
          <button type="button" onClick={() => setManage(true)}>
            ＋ 管理/新增钩子
          </button>
        </div>
      </header>
      <div className="hook-filters" role="group" aria-label="钩子分类">
        {Object.entries({ all: "全部", ...VIRAL_HOOK_CATEGORIES }).map(([code, name]) => (
          <button
            type="button"
            key={code}
            aria-pressed={category === code}
            onClick={() => reload(code as HookFilter)}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="hook-grid">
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
      {error && (
        <p role="alert">
          {error}{" "}
          <button type="button" onClick={() => setRevision((n) => n + 1)}>
            重试
          </button>
        </p>
      )}
      {busy ? (
        <p role="status">正在加载钩子…</p>
      ) : (
        !error &&
        (items.length === 0 ? (
          <p>当前分类暂无钩子</p>
        ) : (
          page?.nextCursor && (
            <button type="button" onClick={() => setCursor(page.nextCursor!)}>
              加载更多
            </button>
          )
        ))
      )}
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
            reload(category === "all" ? "all" : hook.categoryCode);
          }}
          onDeleted={(id) => {
            if (value?.id === id) onChange(null);
            setManage(false);
            reload(category);
          }}
        />
      )}
    </section>
  );
}
