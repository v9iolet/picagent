import { Button } from "../../../components/shadcn/button";
import { useState } from "react";
import { formatHookDuration } from "@picagent/shared/viral-video-hooks";
import type { HookView } from "@picagent/shared/viral-video-hooks";
import { HookPreviewModal } from "./HookPreviewModal";

export function HookReferenceField({
  value,
  onChange,
  onOpenLibrary,
}: {
  value: HookView | null;
  onChange: (hook: HookView | null) => void;
  onOpenLibrary: () => void;
}) {
  const [preview, setPreview] = useState(false);
  return (
    <section className="flex! flex-wrap items-center gap-2" aria-label="参考开头钩子">
      <h3 className="m-0 w-full text-sm">
        参考开头钩子 <small>选填</small>
      </h3>
      {value ? (
        <>
          <Button variant="outline"
            type="button"
            className="size-12 overflow-hidden p-0"
            aria-label={"预览" + value.name}
            onClick={() => setPreview(true)}
          >
            {value.coverPreviewUrl ? <img className="size-full object-cover" src={value.coverPreviewUrl} alt="" /> : "▶"}
          </Button>
          <strong className="min-w-0 truncate">{value.name}</strong>
          <small>{formatHookDuration(value.durationSeconds)}</small>
          <Button variant="outline" type="button" onClick={onOpenLibrary}>
            替换
          </Button>
          <Button variant="outline" type="button" onClick={() => onChange(null)}>
            移除
          </Button>
          {preview && (
            <HookPreviewModal
              hooks={[value]}
              initialId={value.id}
              onClose={() => setPreview(false)}
              onSelect={onChange}
            />
          )}
        </>
      ) : (
        <>
          <p className="m-0 text-xs text-muted-foreground">从右侧钩子库选择本批视频的开场手法。</p>
          <Button variant="outline" type="button" onClick={onOpenLibrary}>
            选择开头钩子
          </Button>
        </>
      )}
    </section>
  );
}
