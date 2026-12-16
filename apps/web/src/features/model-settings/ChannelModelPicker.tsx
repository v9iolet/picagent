import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  capabilityLabels, inferModelProtocol, modelCatalog, type ChannelModel, type ModelCapability,
} from "@picagent/shared/model-settings";
import { modelDiscoverySchema } from "@picagent/shared/model-settings-schemas";
import { validationError } from "@picagent/shared/validation";
import { modelSettingsApi } from "../../api/model-settings";
import { Button } from "../../components/shadcn/button";
import { Checkbox } from "../../components/shadcn/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "../../components/shadcn/dialog";
import { Input } from "../../components/shadcn/input";
import { Label } from "../../components/shadcn/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/shadcn/tabs";

function nextCapability(id: string, used?: ReadonlySet<ModelCapability>): ModelCapability | undefined {
  if (!used?.has("video") && (modelCatalog.video.some(entry => entry.matches(id)) || /\bvideo\b/i.test(id))) return "video";
  if (!used?.has("image") && (modelCatalog.image.some(entry => entry.matches(id)) || /\bimage\b/i.test(id))) return "image";
  return (["vision", "image", "video"] as const).find(capability => !used?.has(capability));
}

export function ChannelModelPicker({ existing, connection, close, add }: {
  existing: ReadonlyMap<string, ReadonlySet<ModelCapability>>;
  connection: { baseUrl: string; apiKey: string; channelId?: string }; close(): void; add(rows: ChannelModel[]): void;
}) {
  const [search, setSearch] = useState("");
  const [manualId, setManualId] = useState("");
  const [tab, setTab] = useState("new");
  const [candidates, setCandidates] = useState<string[]>([]);
  const [selected, setSelected] = useState(new Map<string, ChannelModel>());
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const pull = useMutation({
    gcTime: 0,
    mutationFn: () => {
      const parsed = modelDiscoverySchema.safeParse(connection);
      if (!parsed.success) throw new Error(validationError(parsed.error).message);
      pending.current = new AbortController();
      return modelSettingsApi.discoverModels(parsed.data, pending.current.signal);
    },
    onSuccess: ({ modelIds }) => {
      setCandidates(current => [...new Set([...current, ...modelIds.filter(id => !existing.has(id))])]);
      setSearch("");
      setTab("new");
    },
  });
  const visible = (tab === "new" ? candidates : [...existing.keys()]).filter(id => id.toLowerCase().includes(search.trim().toLowerCase()));
  const checked = visible.filter(id => selected.has(id)).length;
  function choose(ids: string[], value: boolean) {
    setSelected(current => {
      const next = new Map(current);
      for (const id of ids) {
        const capability = nextCapability(id, existing.get(id));
        if (value && capability) next.set(id, { id, capability, protocol: inferModelProtocol(id, capability, connection.baseUrl) });
        else next.delete(id);
      }
      return next;
    });
  }
  function addManual() {
    const id = manualId.trim();
    if (!id) return;
    setManualId("");
    setSearch(existing.has(id) ? id : "");
    setTab(existing.has(id) ? "existing" : "new");
    if (!existing.has(id)) setCandidates(current => current.includes(id) ? current : [...current, id]);
    choose([id], true);
  }

  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="w-[min(600px,90vw)] grid-cols-1">
      <DialogTitle>选择渠道模型</DialogTitle>
      <DialogDescription aria-live="polite">已选 {selected.size} 个模型。可从已有模型中添加另一种能力。</DialogDescription>
      <div className="flex gap-2 [&_button]:shrink-0">
        <Input aria-label="模型 ID" placeholder="输入模型 ID" value={manualId} onChange={event => setManualId(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) addManual(); }} />
        <Button variant="outline" disabled={!manualId.trim()} onClick={addManual}>添加</Button>
        <Button variant="outline" disabled={pull.isPending} onClick={() => pull.mutate()}>{pull.isPending ? "拉取中…" : "拉取模型列表"}</Button>
      </div>
      {pull.error && <p className="text-destructive" role="alert">{pull.error.message}</p>}
      <Input type="search" aria-label="搜索模型" placeholder="搜索模型" value={search} onChange={event => setSearch(event.target.value)} />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="模型列表">
          <TabsTrigger value="new">待添加的模型 ({candidates.length})</TabsTrigger>
          <TabsTrigger value="existing">已有的模型 ({existing.size})</TabsTrigger>
        </TabsList>
        <TabsContent value={tab} className="grid max-h-[40vh] gap-2 overflow-auto p-1 wrap-anywhere">
          {tab === "new" && !!visible.length && <div className="flex items-center gap-2">
            <span className="mr-auto">当前列表已选 {checked} / {visible.length}</span>
            <Button size="sm" variant="outline" disabled={checked === visible.length} onClick={() => choose(visible, true)}>全选当前列表</Button>
            <Button size="sm" variant="outline" disabled={!checked} onClick={() => choose(visible, false)}>取消当前列表</Button>
          </div>}
          {visible.length ? visible.map(id => {
            const capability = nextCapability(id, existing.get(id));
            return <Label key={id} className="p-1">
              <Checkbox aria-label={id} disabled={!capability} checked={selected.has(id)} onCheckedChange={value => choose([id], !!value)} />
              {id}<span className="ml-auto shrink-0 text-xs text-muted-foreground">{capability ? capabilityLabels[capability] : "已添加全部能力"}</span>
            </Label>;
          }) : <p role="status" className="py-4 text-center text-muted-foreground">
              {search.trim() ? "没有匹配的模型。" : tab === "existing" ? "渠道暂无模型。" : pull.isPending ? "正在拉取模型列表…" :
                pull.isSuccess ? "没有新的模型可添加。" : "输入模型 ID 或拉取模型列表。"}
            </p>}
        </TabsContent>
      </Tabs>
      <DialogFooter>
        <DialogClose asChild><Button variant="outline">取消</Button></DialogClose>
        <Button disabled={!selected.size} onClick={() => add([...selected.values()])}>确定</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
