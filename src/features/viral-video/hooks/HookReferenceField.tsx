import { useState } from "react";
import { formatHookDuration } from "../../../../shared/viral-video-hooks";
import type { HookView } from "../../../../shared/viral-video-hooks";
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
    <section className="hook-reference" aria-label="参考开头钩子">
      <h3>
        参考开头钩子 <small>选填</small>
      </h3>
      {value ? (
        <>
          <button
            type="button"
            className="hook-thumb"
            aria-label={"预览" + value.name}
            onClick={() => setPreview(true)}
          >
            {value.coverPreviewUrl ? <img src={value.coverPreviewUrl} alt="" /> : "▶"}
          </button>
          <strong>{value.name}</strong>
          <small>{formatHookDuration(value.durationSeconds)}</small>
          <button type="button" onClick={onOpenLibrary}>
            替换
          </button>
          <button type="button" onClick={() => onChange(null)}>
            移除
          </button>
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
          <p>从右侧钩子库选择本批视频的开场手法。</p>
          <button type="button" onClick={onOpenLibrary}>
            选择开头钩子
          </button>
        </>
      )}
    </section>
  );
}
