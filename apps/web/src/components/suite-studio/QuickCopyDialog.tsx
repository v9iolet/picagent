import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import type { TaskRecompositeText } from "@picagent/shared/creation-schemas";
import { suiteApi } from "../../api/client";
import { Button } from "../shadcn/button";
import { Input } from "../shadcn/input";
import { StudioDialog } from "./StudioDialog";
import { message } from "./studio";

export function QuickCopyDialog({ taskId, versionId, design, minItems, close, refresh }: {
  taskId: string;
  versionId: string;
  design: TaskRecompositeText;
  minItems: 0 | 1;
  close(): void;
  refresh?: () => Promise<void>;
}) {
  const [headline, setHeadline] = useState(design.headline);
  const [subheadline, setSubheadline] = useState(design.subheadline ?? "");
  const [items, setItems] = useState(design.items ?? []);
  const invalid = !headline.trim() || items.length < minItems || items.some(item => !item.title.trim());
  const save = useMutation({
    mutationFn: () => suiteApi.recompositeText(taskId, {
      versionId, headline: headline.trim(), subheadline: subheadline.trim() || null,
      items: items.map(item => ({ ...item, title: item.title.trim(), subtitle: item.subtitle?.trim() || undefined })),
    }),
    onSuccess: async () => { await refresh?.(); close(); },
  });
  function update(index: number, fields: Partial<typeof items[number]>) {
    setItems(items.map((item, i) => i === index ? { ...item, ...fields } : item));
  }
  return <StudioDialog title="秒改文案" close={close} dismissDisabled={save.isPending}>
    <form onSubmit={event => {
      event.preventDefault();
      if (!invalid && !save.isPending) save.mutate();
    }}>
      <fieldset disabled={save.isPending} className="grid min-w-0 gap-4 [&_label]:grid [&_label]:gap-1">
        <p className="text-muted-foreground">保留底图，仅重新排版文案，不调用模型。修改商品本体文字请用「AI 改字」。</p>
        <label>主标题<Input required maxLength={160} value={headline} onChange={e => setHeadline(e.target.value)} /></label>
        <label>副标题<Input maxLength={160} placeholder="留空即可清除" value={subheadline} onChange={e => setSubheadline(e.target.value)} /></label>
        <div className="grid gap-2">
          <div className="flex items-center justify-between">
            <strong>卖点（{items.length}/3）</strong>
            <Button type="button" variant="outline" size="sm" disabled={items.length >= 3}
              onClick={() => setItems([...items, { title: "" }])}>添加卖点</Button>
          </div>
          {minItems > 0 && <p className="text-xs text-muted-foreground">当前版式至少保留 {minItems} 条卖点</p>}
          {items.map((item, index) => <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-2">
            <Input required aria-label={`卖点 ${index + 1}`} maxLength={160} placeholder="卖点"
              value={item.title} onChange={e => update(index, { title: e.target.value })} />
            <Input aria-label={`卖点 ${index + 1} 说明`} maxLength={160} placeholder="说明（选填）"
              value={item.subtitle ?? ""} onChange={e => update(index, { subtitle: e.target.value })} />
            <Button type="button" variant="ghost" size="sm" disabled={items.length <= minItems} aria-label={`移除卖点 ${index + 1}`}
              onClick={() => setItems(items.filter((_, i) => i !== index))}>移除</Button>
          </div>)}
        </div>
        {save.error && <p role="alert" className="text-destructive">{message(save.error)}</p>}
        <Button type="submit" disabled={invalid}>
          {save.isPending ? "正在合成…" : "保存文案"}
        </Button>
      </fieldset>
    </form>
  </StudioDialog>;
}
