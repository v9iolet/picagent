import { ModelSettingsMessage } from "../../pages/shared";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { inFlight, viralVideoApi, type ViralBatchState, type ViralTask } from "../../api/viral-video";
import { suiteApi } from "../../api/suites";
import { GenerationHistoryDrawer } from "../../components/generation-history/GenerationHistoryDrawer";
import { StudioProgressBar } from "../../components/suite-studio/StudioProgressBar";
import { usePolling } from "../../hooks/usePolling";
import { ViralVideoResultCard, type PreviewMode, type TaskActions } from "./ViralVideoResultCard";
import { inputLabels, ViralVideoPreviewModal } from "./ViralVideoPreviewModal";

export function ViralVideoResultPanel({
  suiteId,
  tab,
  setTab,
  library,
  reset,
  onDeleted,
  select,
  disabled,
}: {
  suiteId?: string;
  tab: "result" | "library";
  setTab(value: "result" | "library"): void;
  library: ReactNode;
  reset(): void;
  onDeleted(deletedSuiteId: string): void;
  select(id: string): void;
  disabled: boolean;
}) {
  const [batch, setBatch] = useState<ViralBatchState>();
  const [readError, setReadError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  const [title, setTitle] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ id: string; mode: PreviewMode }>();
  const lock = useRef(false);
  const sequence = useRef(0);
  const lifetime = useRef<AbortController>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);
  const running = batch?.run.status === "running" || batch?.tasks.some((t) => t.versions.some(inFlight));
  usePolling(
    async (signal) => {
      const seq = sequence.current;
      const next = await viralVideoApi.state(suiteId!, signal);
      if (!signal.aborted && seq === sequence.current) setBatch(next);
    },
    {
      enabled: !!suiteId && !busy && !readError && (!batch || !!running),
      intervalMs: 3500,
      initialDelayMs: 0,
      onError: (err) => setReadError(err instanceof Error ? err.message : "读取批次失败"),
    },
    [suiteId],
  );
  async function mutate(
    action: () => Promise<unknown>,
    after?: () => void,
    options?: { runAfterOnAbort?: boolean },
  ) {
    if (!suiteId || lock.current) return;
    const signal = lifetime.current!.signal;
    lock.current = true;
    sequence.current++;
    setBusy(true);
    setError("");
    try {
      await action();
      if (signal.aborted) {
        if (options?.runAfterOnAbort) after?.();
        return;
      }
      if (after) after();
      else {
        try {
          const next = await viralVideoApi.state(suiteId, signal);
          if (!signal.aborted) {
            setBatch(next);
            setReadError("");
          }
        } catch {
          if (!signal.aborted) setReadError("操作已提交，读取批次失败");
        }
      }
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      lock.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }
  const actions: TaskActions = {
    busy,
    selectVersion: (task, v) => void mutate(() => viralVideoApi.selectVersion(suiteId!, task.id, v.id)),
  };
  const open = (task: ViralTask, mode: PreviewMode) => setPreview({ id: task.id, mode });
  const task = batch?.tasks.find((t) => t.id === preview?.id);
  const script = batch?.run.currentPhase === "viral_scripting";
  const failed = batch?.run.status === "failed" || batch?.run.status === "partial_failed";
  const headline = running
    ? script
      ? "正在编排爆款分镜脚本…"
      : "正在渲染视频（已完成 " + batch?.completedCount + " / " + batch?.totalCount + "，预计耗时数分钟）…"
    : batch?.run.status === "partial_failed"
      ? "部分失败"
      : failed
        ? "生成失败"
        : "已完成";
  const input = batch?.inputSnapshot;
  const count =
    input?.creationMode === "custom_script"
      ? input.customScriptCount
      : Object.values(input?.viralTypes ?? {}).reduce((a, b) => a + b, 0);
  return (
    <>
      <header>
        {batch ? (
          <div>
            {title === null ? (
              <button type="button" title="重命名批次" onClick={() => setTitle(batch.name)}>
                {batch.name}
              </button>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (title.trim())
                    void mutate(async () => {
                      await suiteApi.rename(batch.suiteId, title.trim());
                      setTitle(null);
                    });
                }}
              >
                <input
                  autoFocus
                  aria-label="批次名称"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setTitle(null);
                  }}
                />
                <button type="submit" disabled={busy || !title.trim()}>
                  保存
                </button>
                <button type="button" onClick={() => setTitle(null)}>
                  取消
                </button>
              </form>
            )}
            <p>
              {inputLabels(batch).join(" · ")} ·{" "}
              <time dateTime={batch.suite.createdAt}>{new Date(batch.suite.createdAt).toLocaleString()}</time>
            </p>
          </div>
        ) : null}
        <div className="vv-row">
          <button type="button" onClick={() => setHistory(true)}>
            生成记录
          </button>
          {batch?.completedCount ? (
            <a href={viralVideoApi.exportUrl(batch.suiteId)} download>
              打包下载 ZIP
            </a>
          ) : (
            <button type="button" disabled>
              打包下载 ZIP
            </button>
          )}
          <button
            type="button"
            disabled={!batch || busy || disabled}
            onClick={() => {
              if (window.confirm("确认删除这个爆款视频批次？")) {
                const targetId = suiteId!;
                void mutate(
                  () => suiteApi.delete(targetId),
                  () => onDeleted(targetId),
                  { runAfterOnAbort: true },
                );
              }
            }}
          >
            删除批次
          </button>
          <button type="button" disabled={disabled || busy} onClick={reset}>
            ＋ 新建
          </button>
        </div>
      </header>
      <nav className="vv-view-tabs" aria-label="工作区视图">
        <button type="button" aria-pressed={tab === "result"} onClick={() => setTab("result")}>
          当前结果
        </button>
        <button type="button" aria-pressed={tab === "library"} onClick={() => setTab("library")}>
          开头钩子库
        </button>
      </nav>
      {error && <p role="alert"><ModelSettingsMessage message={error} /></p>}
      {tab === "library" ? (
        library
      ) : (
        <>
          {readError && (
            <p role="alert">
              {readError}{" "}
              <button
                type="button"
                onClick={() => {
                  setBatch(undefined);
                  setReadError("");
                }}
              >
                重新读取批次
              </button>
            </p>
          )}
          {!batch && !readError && (suiteId ? <p>正在读取批次…</p> : (
            <section className="vv-empty" aria-label="视频生成指引">
              <h2>提交后可在这里查看批次进度。</h2>
              <ol>
                <li>上传商品原图</li>
                <li>选择创作类型或填写脚本</li>
                <li>确认参数，点击生成视频</li>
              </ol>
            </section>
          ))}
          {batch && (
            <>
              <StudioProgressBar
                headline={headline}
                progressLabel="批次进度"
                percent={
                  running
                    ? script
                      ? 5
                      : Math.round(15 + (80 * batch.completedCount) / Math.max(1, batch.totalCount))
                    : 100
                }
                steps={[
                  {
                    key: "script",
                    index: "1",
                    label: "编剧规划",
                    state: script ? (failed ? "failed" : "active") : "done",
                  },
                  {
                    key: "render",
                    index: "2",
                    label: "渲染视频",
                    state: script ? "pending" : running ? "active" : failed ? "failed" : "done",
                  },
                ]}
              />
              {script && failed && (
                <p role="alert">
                  <ModelSettingsMessage code={batch.run.errorCode} message={batch.run.errorMessage || "编剧规划失败"} />{" "}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void mutate(() => viralVideoApi.retryScript(batch.suiteId))}
                  >
                    重试编剧规划
                  </button>
                </p>
              )}
              {!!batch.totalCount && (
                <small>
                  已完成 {batch.completedCount} / {batch.totalCount} 条
                </small>
              )}
              <div className="vv-grid">
                {script &&
                  running &&
                  Array.from({ length: count ?? 1 }, (_, i) => (
                    <div
                      className="vv-skeleton"
                      key={i}
                      style={{ aspectRatio: input?.platformRatio.split("-")[1]?.replace(":", "/") }}
                    >
                      正在规划第 {i + 1} 条分镜…
                    </div>
                  ))}
                {batch.tasks.map((t) => (
                  <ViralVideoResultCard
                    key={t.id}
                    task={t}
                    {...actions}
                    open={(mode) => open(t, mode)}
                    sync={() => void mutate(() => viralVideoApi.sync(batch.suiteId, t.id))}
                    retry={() => void mutate(() => viralVideoApi.retry(batch.suiteId, t.id))}
                  />
                ))}
              </div>
            </>
          )}
        </>
      )}
      {batch && preview && task && (
        <ViralVideoPreviewModal
          key={task.id}
          batch={batch}
          task={task}
          mode={preview.mode}
          close={() => setPreview(undefined)}
          move={(offset) => {
            const next = batch.tasks[batch.tasks.indexOf(task) + offset];
            if (next) open(next, "script");
          }}
          regenerate={(text) => void mutate(() => viralVideoApi.regenerate(batch.suiteId, task.id, text))}
          error={error || readError}
          {...actions}
        />
      )}
      <GenerationHistoryDrawer
        origin="viral_video"
        currentSuiteId={suiteId}
        open={history}
        onClose={() => setHistory(false)}
        onSelect={(id) => {
          setTab("result");
          select(id);
        }}
      />
    </>
  );
}
