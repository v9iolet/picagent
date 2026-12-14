import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listingCopyApi, type ApiListingJob, type ApiPlatformProfile } from "../../api/client";
import { useDraftScope } from "../../context/DraftBoundary";
import { queryKeys } from "../../lib/query";
import { ModelSettingsMessage } from "../../pages/shared";
import { Button } from "../shadcn/button";
import { Card } from "../shadcn/card";
import { Drawer } from "../ui/Drawer";
import type { StudioState } from "../suite-studio/studio";
import { ListingCopyResult, listingMessage } from "./ListingCopyResult";

export function ListingCopyDrawer({ state, profiles, close }: {
  state: StudioState;
  profiles: ApiPlatformProfile[];
  close: () => void;
}) {
  const client = useQueryClient();
  const scope = useDraftScope();
  const suiteId = state.suite.id;
  // Lock dismissal in the click event itself, before Query publishes pending state.
  const [locked, setLocked] = useState(false);
  function submit(action: () => Promise<ApiListingJob>) {
    setLocked(true);
    mutation.mutate(action);
  }
  const mutation = useMutation({
    onSettled: () => setLocked(false),
    mutationFn: (action: () => Promise<ApiListingJob>) => action(),
    async onSuccess(job) {
      const queryKey = queryKeys.listing(scope, suiteId, job.id);
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, job);
      await client.invalidateQueries({ queryKey: queryKeys.suite(scope, suiteId) });
    },
  });
  // The parent already observes studio-state, including late creation after structural planning.
  const id = state.listingCopy?.id ?? mutation.data?.id;
  const waiting = state.pipeline?.config.listingCopy && state.pipeline.status === "running";
  const detail = useQuery({
    queryKey: queryKeys.listing(scope, suiteId, id),
    enabled: !!id && scope !== "guest",
    queryFn: ({ signal }) => listingCopyApi.get(id!, signal),
    refetchInterval: query => query.state.data?.status === "running" && !query.state.error ? 1000 : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: query => query.state.data?.status === "running",
    staleTime: 0,
  });
  const job = detail.data;
  const profile = profiles.find(p => p.code === job?.platform);
  return <Drawer title="商品上架文案" onClose={close} dismissDisabled={locked} closeOnBackdrop={false}
    className="w-[min(600px,100%)]! overflow-hidden text-sm [&_h2]:m-0 [&_h2]:text-lg [&>header_button]:cursor-pointer [&>header_button]:border-0 [&>header_button]:bg-transparent">
    <div className="grid min-h-0 grid-cols-1 content-start gap-4 overflow-y-auto p-5">
      <strong className="break-all text-muted-foreground">{state.suite.name}</strong>
      {mutation.error && <p role="alert" className="text-destructive"><ModelSettingsMessage message={listingMessage(mutation.error)} /></p>}
      {detail.error && <p role="alert" className="text-destructive">{listingMessage(detail.error)}
        <Button variant="outline" onClick={() => void detail.refetch()}>重试读取</Button>
      </p>}
      {job ? <ListingCopyResult key={job.id} job={job} blocked={locked}
        domestic={profile?.marketScope === "domestic"} rules={profile?.listingCopyRules}
        save={content => submit(() => listingCopyApi.save(job.id, content))}
        regenerate={() => submit(() => listingCopyApi.regenerate(job.id))} />
        : id ? !detail.error && <p role="status">正在读取文案…</p>
        : waiting ? <p role="status">正在等待本批次的文案任务…</p>
        : <Card className="px-5">
          <p>本批次暂无上架文案。可用该批次的商品实拍原图和卖点生成文案。</p>
          <Button disabled={locked} onClick={() => submit(() => listingCopyApi.generateForSuite(suiteId))}>
            {locked ? "正在提交…" : "一键生成上架文案"}
          </Button>
        </Card>}
    </div>
  </Drawer>;
}
