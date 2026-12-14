import { useHistoryOnCompletion } from "../../components/generation-history/useHistoryOnCompletion";
import { ModelSettingsMessage } from "../../pages/shared";
import { useState, type ReactNode } from "react";
import { inFlight, viralVideoApi, type ViralTask } from "../../api/viral-video";
import { suiteApi } from "../../api/suites";
import { GenerationHistoryButton, GenerationHistoryDrawer } from "../../components/generation-history/GenerationHistoryDrawer";
import { StudioProgressBar } from "../../components/suite-studio/StudioProgressBar";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/shadcn/button";
import { Card } from "../../components/shadcn/card";
import { Input } from "../../components/shadcn/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/shadcn/tabs";
import { useDraftScope } from "../../context/DraftBoundary";
import { queryKeys } from "../../lib/query";
import { useVideoDraftStore } from "./viral-video-draft-store";
import { useVideoBatch, videoInterval, videoKeys } from "./viral-video-queries";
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
  const scope = useDraftScope();
  const client = useQueryClient();
  const workspace = useVideoDraftStore();
  const query = useVideoBatch(scope, suiteId);
  const batch = query.data;
  const running = !!videoInterval(batch);
  useHistoryOnCompletion("viral_video", suiteId, running);
  const readError = query.error?.message;
  const [history, setHistory] = useState(false);
  const [title, setTitle] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ id: string; mode: PreviewMode }>();
  const key = videoKeys.batch(scope, suiteId);
  const refreshHistory = () => client.invalidateQueries({ queryKey: queryKeys.history(scope, "viral_video") });
  const update = useMutation({
    mutationFn: (action: () => Promise<unknown>) => action(),
    onMutate: () => client.cancelQueries({ queryKey: key }),
    onSuccess: async () => {
      await Promise.all([client.invalidateQueries({ queryKey: key }), refreshHistory()]);
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => suiteApi.delete(id),
    onMutate: () => client.cancelQueries({ queryKey: key }),
    onSuccess: (_, id) => {
      // The deletion can finish after the user navigates away.
      workspace.clearDraftSuiteId(id);
      client.removeQueries({ queryKey: key });
      void refreshHistory();
    },
  });
  const busy = update.isPending || remove.isPending;
  const error = (update.error ?? remove.error)?.message ?? "";
  function mutate(action: () => Promise<unknown>) {
    if (suiteId && !busy) {
      remove.reset();
      update.mutate(action);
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
  const failedVersions = batch?.tasks.flatMap(({ versions }) => {
    const latest = versions[versions.length - 1];
    return latest?.status === "failed" && !versions.some(inFlight) ? [latest] : [];
  }) ?? [];
  const retryableFailedCount = failedVersions.filter(v => v.errorCode !== "VIDEO_SUBMISSION_UNKNOWN").length;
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
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        {batch ? (
          <div className="min-w-0">
            {title === null ? (
              <Button variant="ghost" className="h-6 max-w-full truncate px-0 text-base font-bold" type="button" title="重命名批次" onClick={() => setTitle(batch.name)}>
                {batch.name}
              </Button>
            ) : (
              <form className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (title.trim())
                    void mutate(async () => {
                      await suiteApi.rename(batch.suiteId, title.trim());
                      setTitle(null);
                    });
                }}
              >
                <Input
                  autoFocus
                  aria-label="批次名称"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setTitle(null);
                  }}
                />
                <Button variant="outline" type="submit" disabled={busy || !title.trim()}>
                  保存
                </Button>
                <Button variant="outline" type="button" onClick={() => setTitle(null)}>
                  取消
                </Button>
              </form>
            )}
            <p className="m-0 text-xs text-muted-foreground">
              {inputLabels(batch).join(" · ")} ·{" "}
              <time dateTime={batch.suite.createdAt}>{new Date(batch.suite.createdAt).toLocaleString()}</time>
            </p>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {batch && <Button variant="outline" disabled={busy || query.isFetching} onClick={() => void query.refetch()}>刷新状态</Button>}
          <GenerationHistoryButton disabled={busy} onClick={() => setHistory(true)} />
          {batch?.completedCount ? (
            <Button variant="outline" asChild><a href={viralVideoApi.exportUrl(batch.suiteId)} download>
              打包下载 ZIP
            </a></Button>
          ) : (
            <Button variant="outline" type="button" disabled>
              打包下载 ZIP
            </Button>
          )}
          <Button variant="outline"
            type="button"
            disabled={!batch || busy || disabled}
            onClick={() => {
              if (window.confirm("确认删除这个爆款视频批次？")) {
                update.reset();
                remove.mutate(batch!.suiteId, { onSuccess: () => onDeleted(batch!.suiteId) });
              }
            }}
          >
            删除批次
          </Button>
          <Button variant="outline" type="button" disabled={disabled || busy} onClick={reset}>
            ＋ 新建
          </Button>
        </div>
      </header>
      <Tabs value={tab} onValueChange={value => setTab(value as typeof tab)}>
        <TabsList aria-label="工作区视图" className="bg-transparent p-0">
          {(["result", "library"] as const).map(key => (
            <TabsTrigger key={key} value={key} className="cursor-pointer text-[#52525b]! data-[state=active]:bg-[#18181b] data-[state=active]:text-white! data-[state=active]:hover:bg-[#27272a]">
              {key === "result" ? "当前结果" : "开头钩子库"}
            </TabsTrigger>
          ))}
        </TabsList>
        {error && <p role="alert"><ModelSettingsMessage message={error} /></p>}
        <TabsContent value="library">{library}</TabsContent>
        <TabsContent value="result">
          {readError && (
            <p role="alert">
              {readError}{" "}
              <Button variant="outline"
                type="button"
                onClick={() => void query.refetch()}
              >
                重新读取批次
              </Button>
            </p>
          )}
          {!batch && !readError && (suiteId ? <p>正在读取批次…</p> : (
            <Card role="region" className="mx-auto mt-8 max-w-md justify-items-center gap-1 px-4 text-sm [&_h2]:text-base" aria-label="视频生成指引">
              <h2>提交后可在这里查看批次进度。</h2>
              <ol className="list-decimal pl-5">
                <li>上传商品原图</li>
                <li>选择创作类型或填写脚本</li>
                <li>确认参数，点击生成视频</li>
              </ol>
            </Card>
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
                  <Button variant="outline"
                    type="button"
                    disabled={busy}
                    onClick={() => void mutate(() => viralVideoApi.retryScript(batch.suiteId))}
                  >
                    重试编剧规划
                  </Button>
                </p>
              )}
              {!script && failedVersions.length > 0 && (
                <div className="my-2 flex flex-wrap items-center gap-2">
                  {retryableFailedCount > 0 && (
                    <Button type="button" disabled={busy} onClick={() => mutate(() => viralVideoApi.retryFailed(batch.suiteId))}>
                      一键重试失败视频（{retryableFailedCount} 条）
                    </Button>
                  )}
                  {failedVersions.length > retryableFailedCount && (
                    <p role="status" className="text-sm text-amber-900">提交结果未知的视频不会自动重试，请先核对上游后再单条处理。</p>
                  )}
                </div>
              )}
              {!!batch.totalCount && (
                <small>
                  已完成 {batch.completedCount} / {batch.totalCount} 条
                </small>
              )}
              <div role="group" aria-label="视频结果列表" className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(min(100%,255px),1fr))] items-start gap-3">
                {script &&
                  running &&
                  Array.from({ length: count ?? 1 }, (_, i) => (
                    <div
                      className="grid max-h-96 animate-pulse place-items-center rounded-lg bg-muted text-muted-foreground"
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
        </TabsContent>
      </Tabs>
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
          error={error || readError || ""}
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
