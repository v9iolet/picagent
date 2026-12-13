import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { suiteNameSchema } from "@picagent/shared/creation-schemas";
import { suiteApi } from "../../api/client";
import { useDraftScope } from "../../context/DraftBoundary";
import { useZodForm } from "../../lib/form";
import { Button } from "../shadcn/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../shadcn/dropdown-menu";
import { Input } from "../shadcn/input";
import { StudioDialog } from "./StudioDialog";
import { useSuiteCache } from "./suite-queries";
import type { StudioState } from "./studio";

export function BatchMenu({ state, disabled, onEdit, onDelete }: {
  state: StudioState;
  disabled: boolean;
  onEdit(): void;
  onDelete(): void;
}) {
  const { id, name } = state.suite;
  const cache = useSuiteCache(useDraftScope());
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const form = useZodForm(suiteNameSchema, { defaultValues: { name } });
  const mutation = useMutation({
    async mutationFn(nextName: string | null) {
      if (nextName === null) await suiteApi.delete(id);
      else await suiteApi.rename(id, nextName);
    },
    async onSuccess(_, nextName) {
      if (nextName === null) onDelete();
      else await cache.refresh(id);
      setDialog(null);
    },
  });
  function open(next: "rename" | "delete") {
    form.reset({ name });
    mutation.reset();
    setDialog(next);
  }
  function canvas(gallery = false) {
    void cache.invalidate(id);
    void navigate({ to: "/create/canvas/$suiteId", params: { suiteId: id }, search: gallery ? { view: "gallery" } : {} });
  }
  const running = state.pipeline?.status === "running";
  return <>
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline" aria-label="批次菜单" disabled={disabled}>···</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onEdit}>编辑同款配置</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => open("rename")}>重命名</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => canvas()}>进入创作板精修</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => canvas(true)}>货架预览导出</DropdownMenuItem>
        <DropdownMenuItem className="text-destructive" disabled={running} onSelect={() => open("delete")}>删除</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {dialog && <StudioDialog title={dialog === "rename" ? "重命名批次" : "删除批次"}
      dismissDisabled={mutation.isPending} close={() => setDialog(null)}>
      {dialog === "rename" ? <form className="grid gap-3" onSubmit={form.handleSubmit(values => mutation.mutate(values.name))}>
        <Input aria-label="新的批次名称" {...form.register("name")} />
        {form.formState.errors.name && <span role="alert">请输入批次名称</span>}
        <Button type="submit" disabled={mutation.isPending}>保存</Button>
      </form> : <>
        <p>删除批次「{name}」及其图片？</p>
        <Button variant="destructive" disabled={mutation.isPending || running} onClick={() => mutation.mutate(null)}>确认删除</Button>
      </>}
      {mutation.error && <p className="text-destructive" role="alert">{mutation.error.message}</p>}
    </StudioDialog>}
  </>;
}
