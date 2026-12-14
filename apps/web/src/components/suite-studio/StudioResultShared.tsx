import { useQuery } from "@tanstack/react-query";
import { useDraftScope } from "../../context/DraftBoundary";
import { queryKeys } from "../../lib/query";
import { useEffect, useEffectEvent, useState, type ComponentProps } from "react";
import type { ResolvedDeliverySlot } from "@picagent/shared/workbench-delivery";
import { createGenerationActions, suiteApi } from "../../api/client";
import { LazyImageEditorModal } from "../../features/image-editor/LazyImageEditorModal";
import { message } from "./studio";

export const JOB_SUCCESS_STATUSES = ["completed", "succeeded"] as const;

export const readRetryJobStatus = async (job: string, signal?: AbortSignal) =>
  (await suiteApi.getBatch(job, signal)).batch.status;

export const readImageEditJobStatus = async (job: string, signal?: AbortSignal) =>
  ((await suiteApi.getImageEditTask(job, signal)).task as { status: string }).status;

const inProgress = (status?: string) => !!status && ["running", "generating", "pending", "queued"].includes(status);

export function useResultJob(
  job: string,
  readStatus: (job: string, signal?: AbortSignal) => Promise<string>,
  success: readonly string[],
  suiteId: string,
  refresh: (id: string, signal?: AbortSignal) => Promise<void>,
  setJob: (id: string) => void,
  notify: (text: string) => void,
  failureMessage = "图片生成失败，请重试。",
) {
  const scope = useDraftScope();
  const kind = readStatus === readRetryJobStatus ? "retry" : "edit";
  const { data, error } = useQuery({
    queryKey: queryKeys.resultJob(scope, suiteId, kind, job),
    enabled: !!job && scope !== "guest",
    queryFn: ({ signal }) => readStatus(job, signal),
    staleTime: 0,
    refetchInterval: query => inProgress(query.state.data) ? 3000 : false,
    refetchIntervalInBackground: false,
    retry: false,
    gcTime: 0,
  });
  const refreshStarted = useEffectEvent(() => {
    void refresh(suiteId).catch(cause => notify(message(cause)));
  });
  useEffect(() => {
    if (job && kind === "retry") refreshStarted();
  }, [job, kind, suiteId]);
  const finish = useEffectEvent(async (signal: AbortSignal) => {
    try {
      if (error) throw error;
      await refresh(suiteId, signal);
      if (!signal.aborted) notify(success.includes(data!) ? "图片已更新" : failureMessage);
    } catch (cause) {
      if (!signal.aborted) notify(message(cause));
    } finally {
      if (!signal.aborted) setJob("");
    }
  });
  useEffect(() => {
    if (!job || (!error && (!data || inProgress(data)))) return;
    const controller = new AbortController();
    void finish(controller.signal);
    return () => controller.abort();
  }, [job, data, error, suiteId]);
}

export function StudioImageEditorHost({
  card,
  initialTool,
  onClose,
  onEditJobStarted,
  onRetryJobStarted,
  onNotify,
}: {
  card: ResolvedDeliverySlot | null;
  initialTool?: ComponentProps<typeof LazyImageEditorModal>["initialTool"];
  onClose: () => void;
  onEditJobStarted: (childTaskId: string, parentTaskId: string) => void;
  onRetryJobStarted: (batchId: string, parentTaskId: string) => void;
  onNotify: (text: string) => void;
}) {
  const [submitGeneration] = useState(createGenerationActions);
  if (!card || !card.versionId || !card.previewUrl) return null;
  const targetTaskId = card.editChildTaskId ?? card.parentTaskId;
  const parentTaskId = card.parentTaskId;
  return (
    <LazyImageEditorModal
      key={card.versionId}
      initialTool={initialTool}
      task={{ id: targetTaskId, title: card.title, promptDraft: card.promptText }}
      version={{
        id: card.versionId,
        versionNumber: card.versionNumber ?? 1,
        previewUrl: card.previewUrl,
        width: card.width ?? 1024,
        height: card.height ?? 1024,
        promptSnapshot: card.promptSnapshot,
      }}
      onClose={onClose}
      onOperationAdded={async (op, summary) => {
        await suiteApi.upsertImageEditOperation(
          targetTaskId,
          op as unknown as Record<string, unknown>,
          summary,
        );
      }}
      onSubmit={async (selection, instruction, key) => {
        const res = await suiteApi.submitImageEdit(targetTaskId, {
          ...selection,
          sourceCardId: targetTaskId,
          parentVersionId: selection.sourceVersionId,
          summary: instruction,
        }, key);
        onClose();
        onEditJobStarted(String((res.childTask as { id: string }).id), parentTaskId);
        onNotify("已提交图片编辑，正在生成图片…");
      }}
      onRegenerate={async () => {
        if (card.editChildTaskId) {
          await submitGeneration(targetTaskId, card.versionId, (key) => suiteApi.regenerateImageEditTask(targetTaskId, key));
          onClose();
          onEditJobStarted(card.editChildTaskId, parentTaskId);
          onNotify("已提交再次生成，正在更新图片…");
        } else {
          const result = await submitGeneration(parentTaskId, card.versionId,
            (key) => suiteApi.regenerateTaskFromEdit(parentTaskId, card.versionId!, key));
          onClose();
          onRetryJobStarted(result.batchId, parentTaskId);
          onNotify("已提交单张生成。");
        }
      }}
    />
  );
}
