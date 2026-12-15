import { useState } from "react";
import type { OriginalPreview } from "../../hooks/usePendingOriginals";
import { IMAGE_UPLOAD_ACCEPT, useImageUpload } from "../../hooks/useImageUpload";
import { ProductImageGuideTip } from "../product-image-guide/ProductImageGuideTip";

const maxProductImages = 6;

interface Props<T extends OriginalPreview> {
  images: T[];
  busy: boolean;
  historical?: boolean;
  canUpload?: boolean;
  upload: (files: File[]) => void;
  onUploadError: (message: string) => void;
  reorder?: (from: string, to: string) => void;
  remove: (image: T) => void;
}

export function StudioProductImageUpload<T extends OriginalPreview>({ images, busy, historical, canUpload = true, upload, onUploadError, remove, reorder }: Props<T>) {
  const [drag, setDrag] = useState(false);
  const { prepareFiles } = useImageUpload({
    existingCount: images.length,
    maxCount: maxProductImages,
    countMessage: `每个批次最多上传 ${maxProductImages} 张商品原图。`,
  });
  function selectFiles(files: FileList | null) {
    if (busy || !canUpload || !files?.length) return;
    try {
      upload(prepareFiles(Array.from(files)));
    } catch (error) {
      onUploadError(error instanceof Error ? error.message : "图片上传失败");
    }
  }
  return (
    <section>
      <div className="flex items-center justify-between gap-2 [&_h2]:m-0!">
        <div className="inline-flex min-w-0 items-center gap-1">
          <h2>商品原图</h2>
          <ProductImageGuideTip label="商品原图上传说明" />
        </div>
        <small>{images.length} / {maxProductImages}</small>
      </div>
      <div
        className="grid grid-cols-3 gap-2 rounded-lg data-[dragging=true]:ring-2 data-[dragging=true]:ring-primary" data-dragging={drag}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          selectFiles(e.dataTransfer.files);
        }}
      >
        {images.map((im) => (
          <div role="group" aria-label={"已选原图 " + im.originalFilename} className="relative aspect-square overflow-hidden rounded-lg bg-muted" key={im.id} draggable={Boolean(reorder) && !busy}
            onDragStart={event => event.dataTransfer.setData("text/plain", im.id)}
            onDragEnd={() => setDrag(false)}
            onDrop={event => {
              setDrag(false);
              const from = event.dataTransfer.getData("text/plain");
              if (from && reorder && !busy) { event.preventDefault(); event.stopPropagation(); reorder(from, im.id); }
            }}>
            <img className="size-full object-contain" draggable={false} alt={im.originalFilename} src={im.thumbnailPreviewUrl} />
            <button className="absolute! top-1! right-1! size-5! cursor-pointer rounded-full! border-0! bg-black/70! p-0! text-white!" type="button" aria-label={"移除 " + im.originalFilename} onClick={() => remove(im)}>
              ×
            </button>
          </div>
        ))}
        {images.length < maxProductImages && canUpload && (
          <label className="relative col-span-3 grid h-20 cursor-pointer place-content-center justify-items-center overflow-hidden rounded-lg border border-dashed border-input bg-background text-xs text-muted-foreground hover:border-primary focus-within:ring-2 not-first:col-span-1 not-first:aspect-square not-first:h-auto">
            <b className="text-xl">＋</b>上传原图
            <input
              className="absolute inset-0 size-full cursor-pointer opacity-0" type="file"
              accept={IMAGE_UPLOAD_ACCEPT}
              aria-label="上传商品原图"
              multiple
              onChange={(e) => {
                selectFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>
      {historical && (
        <small>补充或移除原图仅用于下一批生成，历史批次保持不变。</small>
      )}
    </section>
  );
}
