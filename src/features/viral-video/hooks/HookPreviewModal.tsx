import { useState } from "react";
import type { HookView } from "../../../../shared/viral-video-hooks";
import { Modal } from "../../../components/ui/Modal";
import "./hooks.css";

export function HookPreviewModal({
  hooks,
  initialId,
  onSelect,
  onClose,
}: {
  hooks: HookView[];
  initialId: string;
  onSelect: (hook: HookView) => void;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(
    Math.max(
      0,
      hooks.findIndex((h) => h.id === initialId),
    ),
  );
  const hook = hooks[index];
  if (!hook) return null;
  return (
    <Modal aria-label="开头钩子预览" onClose={onClose} className="hook-modal">
      <header>
        <h2>{hook.name}</h2>
        <button onClick={onClose}>关闭</button>
      </header>
      {hook.videoPreviewUrl ? (
        <video
          key={hook.videoPreviewUrl}
          controls
          autoPlay
          playsInline
          poster={hook.coverPreviewUrl ?? undefined}
          src={hook.videoPreviewUrl}
        />
      ) : (
        hook.coverPreviewUrl && <img src={hook.coverPreviewUrl} alt={hook.name} />
      )}
      <p>{hook.intro}</p>
      <footer>
        <button disabled={index === 0} onClick={() => setIndex(index - 1)}>
          上一条
        </button>
        <button disabled={index + 1 >= hooks.length} onClick={() => setIndex(index + 1)}>
          下一条
        </button>
        <button
          className="btn-primary"
          onClick={() => {
            onSelect(hook);
            onClose();
          }}
        >
          使用此开头
        </button>
      </footer>
    </Modal>
  );
}
