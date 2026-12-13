import { useMutation, useQueryClient } from "@tanstack/react-query";
import { VIRAL_MARKETS } from "@picagent/shared/viral-video";
import type { CreatorMarket, CreatorView } from "@picagent/shared/viral-video-creators";
import { deleteCreator, uploadCreator } from "../../../api/viral-video-creators";
import { Button } from "../../../components/shadcn/button";
import { Dialog, DialogContent, DialogTitle } from "../../../components/shadcn/dialog";
import { Input } from "../../../components/shadcn/input";
import { Textarea } from "../../../components/shadcn/textarea";
import { useDraftScope } from "../../../context/DraftBoundary";
import { useCreators, videoKeys } from "../viral-video-queries";

export function PresetManager({ onClose, onDeleted }: {
  onClose(): void; onDeleted(creator: CreatorView): void;
}) {
  const scope = useDraftScope();
  const client = useQueryClient();
  const creators = useCreators("system");
  const refresh = () => client.invalidateQueries({ queryKey: videoKeys.creators(scope, "system") });
  const create = useMutation({
    mutationFn: async (data: FormData) => {
      const file = data.get("portrait");
      const name = String(data.get("name")).trim();
      const profileSummary = String(data.get("summary")).trim();
      const regionKeys = data.getAll("market") as CreatorMarket[];
      if (!(file instanceof File) || !regionKeys.length || !name || [...name].length > 40 || !profileSummary || [...profileSummary].length > 300)
        throw new Error("请选择市场，填写 1–40 字名称与 1–300 字人物特征简述");
      return uploadCreator(file, { name, profileSummary, regionKeys });
    },
    onSuccess: refresh, gcTime: 0,
  });
  const remove = useMutation({
    mutationFn: (row: CreatorView) => deleteCreator(row.id),
    onSuccess: (_, row) => { onDeleted(row); return refresh(); },
  });
  const busy = create.isPending || remove.isPending;
  const error = create.error ?? remove.error ?? creators.error;
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent aria-describedby={undefined} className="text-sm">
      <header className="flex items-center justify-between">
        <DialogTitle className="m-0 text-lg">管理预设</DialogTitle>
        <Button variant="outline" type="button" disabled={busy} onClick={onClose}>关闭</Button>
      </header>
      <form className="grid gap-3" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        remove.reset();
        create.mutate(new FormData(form), { onSuccess: () => form.reset() });
      }}>
        <label>名称<Input name="name" required /></label>
        <label>人物特征简述<Textarea name="summary" required /></label>
        <fieldset className="m-0 flex flex-wrap gap-2 rounded-lg border border-solid border-border">
          <legend>适用市场</legend>
          {Object.entries(VIRAL_MARKETS).map(([key, label]) =>
            <label key={key}><input type="checkbox" name="market" value={key}/>{label}</label>)}
        </fieldset>
        <label>达人肖像<Input type="file" name="portrait" accept="image/png,image/jpeg,image/webp" required /></label>
        <Button disabled={busy}>新增预设</Button>
      </form>
      {error && <p role="alert" className="text-destructive">{error.message}</p>}
      <ul className="m-0 grid list-none gap-2 p-0">
        {creators.data?.map(row => <li className="flex justify-between rounded bg-muted p-2" key={row.id}>
          {row.name}
          {row.isBuiltin ? <small>系统内置 · 只读</small> :
            <Button variant="outline" size="sm" type="button" disabled={busy}
              onClick={() => { create.reset(); remove.mutate(row); }}>删除</Button>}
        </li>)}
      </ul>
    </DialogContent>
  </Dialog>;
}
