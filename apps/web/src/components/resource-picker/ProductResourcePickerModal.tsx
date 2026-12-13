import { Modal } from "../ui/Modal";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useDraftScope } from "../../context/DraftBoundary";
import { queryKeys } from "../../lib/query";
import { Button } from "../shadcn/button";
import {
  ApiHttpError,
  suiteApi,
  type ApiLibraryResource,
  type ApiProductMaterialRef,
} from "../../api/client";
import { Icon } from "../../pages/shared";

export interface ProductResourceSelection extends ApiProductMaterialRef {
  resourceType?: "base_image";
  mimeType?: string | null;
}

export interface ProductResourcePickerModalProps {
  open: boolean;
  onClose: () => void;
  max?: number;
  initialSelected?: ProductResourceSelection[];
  onConfirm: (selected: ProductResourceSelection[]) => void | Promise<void>;
  onError?: (error: unknown) => void;
  title?: string;
  eyebrow?: string;
  subtitle?: string;
  confirmLabel?: string;
  allowEmpty?: boolean;
}

function isAvailableProductResource(resource: ApiLibraryResource): boolean {
  return resource.status === "published" && resource.resourceType === "base_image";
}

export function ProductResourcePickerModal(props: ProductResourcePickerModalProps) {
  return props.open ? <ResourceSelection {...props} /> : null;
}

function ResourceSelection({
  onClose,
  max = 3,
  initialSelected = [],
  onConfirm,
  onError,
  title = "选择白底底图",
  eyebrow = "PRODUCT MATERIALS",
  subtitle,
  confirmLabel = "确认绑定",
  allowEmpty = false,
}: ProductResourcePickerModalProps) {
  const scope = useDraftScope();
  const limit = Math.min(3, Math.max(0, Math.floor(max)));
  // Snapshot once per opening. A background board refresh must not reset a pending reorder.
  const [initial] = useState(() => initialSelected.slice().sort((a, b) => a.order - b.order).slice(0, limit));
  const { data, error: loadError } = useQuery({
    queryKey: [...queryKeys.assets(scope), "canvas-materials", initial.map(item => item.resourceId)],
    enabled: scope !== "guest",
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const result = await suiteApi.listLibraryResources({ resourceType: "base_image", status: "published", pageSize: 100 }, signal);
      const items = result.items.filter(isAvailableProductResource);
      const ids = new Set(items.map(item => item.id));
      const unavailable = new Set<string>();
      let deleted = 0;
      await Promise.all(initial.filter(ref => !ids.has(ref.resourceId)).map(async ref => {
        try {
          const detail = await suiteApi.getLibraryResource(ref.resourceId, signal);
          if (!isAvailableProductResource(detail)) unavailable.add(ref.resourceId);
        } catch (error) {
          if (!(error instanceof ApiHttpError && error.status === 404)) throw error;
          unavailable.add(ref.resourceId);
          deleted++;
        }
      }));
      const removedNotice = !unavailable.size ? "" : deleted === unavailable.size
        ? `已移除 ${deleted} 张已删除的图片` : !deleted
        ? `已移除 ${unavailable.size} 张历史原图引用（请改选白底底图）`
        : `已移除 ${unavailable.size} 张不可选的图片`;
      return { items, removedNotice, unavailable };
    },
  });
  const { items, removedNotice } = data ?? {};
  const [draft, setSelected] = useState(initial);
  const selected = draft.filter(ref => !data?.unavailable.has(ref.resourceId)).map((ref, idx) => ({ ...ref, order: idx + 1 }));
  const { mutate: confirm, isPending: loading, error: confirmError } = useMutation({
    mutationFn: async () => onConfirm(selected),
    onSuccess: onClose,
    onError,
  });

  const removeSelected = (resourceId: string) => {
    setSelected(selected.filter(ref => ref.resourceId !== resourceId));
  };

  const toggle = (item: ApiLibraryResource) => {
    if (selected.some(ref => ref.resourceId === item.id)) return removeSelected(item.id);
    if (selected.length >= limit) return;
    setSelected([...selected, {
      libraryReferenceId: "",
      resourceId: item.id,
      resourceVersionId: item.resourceVersionId,
      order: selected.length + 1,
      title: item.title,
      previewUrl: item.previewUrl ?? `/api/library/resources/${encodeURIComponent(item.id)}/preview`,
      resourceType: "base_image",
      mimeType: item.mimeType,
    }]);
  };

  const move = (index: number, target: number) => {
    if (loading || index < 0 || target < 0 || target >= selected.length || target === index) return;
    const next = selected.slice();
    next.splice(target, 0, ...next.splice(index, 1));
    setSelected(next);
  };

  const resolvedSubtitle = subtitle ?? `最多 ${limit} 张已发布白底底图，按顺序作为主图和补充角度`;

  return (
    <Modal
      size="lg"
      aria-label={title}
      onClose={onClose}
      dismissDisabled={loading}
      className="flex flex-col gap-4 p-5"
    >
      <div className="flex justify-between [&_strong]:block [&_strong]:text-lg [&_small]:text-muted-foreground">
        <div>
          <span className="text-xs tracking-wider text-muted-foreground">{eyebrow}</span>
          <strong>{title}</strong>
          <small>{resolvedSubtitle}</small>
        </div>
        <button type="button" aria-label="关闭图片库选择器" disabled={loading} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>

      {removedNotice && (
        <p className="rounded-md bg-amber-50 p-2 text-amber-900" role="status">
          {removedNotice}
        </p>
      )}

      {confirmError instanceof Error && <p role="alert" className="text-destructive">{confirmError.message}</p>}
      {loadError ? (
        <p className="text-destructive" role="alert">
          图片库加载失败
        </p>
      ) : !items ? (
        <p className="py-6 text-center text-muted-foreground" role="status">
          正在加载图片库…
        </p>
      ) : (
        !items.length && <p className="py-6 text-center text-muted-foreground">暂无已发布的白底底图</p>
      )}

      <div className="grid max-h-[48dvh] grid-cols-[repeat(auto-fill,minmax(145px,1fr))] gap-3 overflow-y-auto p-1">
        {items?.map((item) => {
          const active = selected.some((ref) => ref.resourceId === item.id);
          return (
            <button
              type="button"
              key={item.id}
              aria-pressed={active}
              disabled={loading || (!active && selected.length >= limit)}
              data-testid="material" className="relative grid grid-cols-1 gap-1 rounded-lg border p-2 text-left aria-pressed:border-primary aria-pressed:ring-1 [&_img]:aspect-square [&_img]:w-full [&_img]:object-contain [&_strong]:truncate"
              onClick={() => toggle(item)}
            >
              <span className="absolute top-3 right-3 grid size-5 place-items-center rounded border bg-primary text-white empty:bg-card">{active ? "✓" : ""}</span>
              {item.previewUrl && <img src={item.previewUrl} alt={item.title} />}
              <strong>{item.title}</strong>
              <small>
                白底底图 · {item.resourceVersionId.slice(0, 8)}
              </small>
            </button>
          );
        })}
      </div>

      {data && selected.length > 0 && (
        <div data-testid="material-order" className="space-y-2 border-t pt-3 [&>div]:flex [&>div]:gap-3 [&_span]:mr-auto [&_span]:truncate [&_button]:shrink-0 [&_button:hover]:underline">
          <strong>已选顺序（{selected.length}/{limit}）</strong>
          {selected.map((item, index) => (
            <div
              key={item.resourceId}
              draggable={!loading}
              className="cursor-grab active:cursor-grabbing"
              onDragStart={event => event.dataTransfer.setData("application/x-material", item.resourceId)}
              onDragOver={event => event.preventDefault()}
              onDrop={event => {
                event.preventDefault();
                const id = event.dataTransfer.getData("application/x-material");
                move(selected.findIndex(ref => ref.resourceId === id), index);
              }}
            >
              <span>
                {index + 1}. {item.title ?? item.resourceId.slice(0, 8)}
              </span>
              <button type="button" disabled={loading || index === 0} onClick={() => move(index, index - 1)}>
                上移
              </button>
              <button
                type="button"
                disabled={loading || index === selected.length - 1}
                onClick={() => move(index, index + 1)}
              >
                下移
              </button>
              <button
                type="button"
                className="text-destructive"
                disabled={loading}
                onClick={() => removeSelected(item.resourceId)}
              >
                移除
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="flex justify-end gap-4 border-t pt-3">
        <button type="button" disabled={loading} onClick={onClose}>
          取消
        </button>
        <Button
          type="button"
          disabled={!data || (!allowEmpty && !selected.length) || loading}
          onClick={() => void confirm()}
        >
          {loading ? "保存中…" : confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
