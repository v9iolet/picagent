import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Plus, Trash2 } from "lucide-react";
import { PRODUCT_CARD_MAX_SUPPLIER_IMAGES } from "@picagent/shared/product-card";
import { Button } from "../../components/shadcn/button";
import { Badge } from "../../components/shadcn/badge";
import { InfoTip } from "../../components/ui/InfoTip";
import { IMAGE_UPLOAD_ACCEPT } from "../../hooks/useImageUpload";
import { readSupplierImageFiles, type ProductCardSupplierImageDraft as Image } from "./supplier-images";

export function SupplierImages({ images, change, disabled, readOnly, reading, onReading }: {
  images: Image[]; change(images: Image[]): void; disabled: boolean; readOnly: boolean;
  reading: boolean; onReading(value: boolean): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const locked = disabled || reading;
  async function add(files: FileList) {
    if (locked || !files.length) return;
    onReading(true);
    const { added, errors } = await readSupplierImageFiles(files, images);
    if (!input.current) return;
    if (added.length) change([...images, ...added]);
    setError(errors.join("；"));
    input.current.value = "";
    onReading(false);
  }
  function move(index: number, delta: number) {
    const next = [...images];
    next.splice(index + delta, 0, ...next.splice(index, 1));
    change(next);
  }
  return <section className="grid gap-2" aria-label="供应商参考图"
    onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); void add(event.dataTransfer.files); }}>
    <div className="flex items-center gap-2">
      <strong>供应商参考图</strong>
      <InfoTip label="供应商参考图边界说明" title="参考图用途" align="start"
        content="供应商参考图仅用于认款展示与建档识别，不流入创作页生图原图区。首图为封面，支持 JPG、PNG 和 WebP，每张最多 12 MiB。" />
      <span className="ml-auto text-xs text-muted-foreground">{images.length} / {PRODUCT_CARD_MAX_SUPPLIER_IMAGES}</span>
    </div>
    <div className="flex flex-wrap gap-2">
      {images.map((image, index) => <figure key={image.localId} data-supplier-filename={image.filename}
        className="relative m-0 grid w-24 gap-1" title={image.filename}>
        <img src={image.previewUrl} alt={image.filename} className="h-20 w-full rounded-md bg-muted object-contain" />
        {!index && <Badge className="absolute top-1 left-1">封面</Badge>}
        {!readOnly && <div className="flex justify-between">
          <Button type="button" variant="ghost" size="icon" aria-label={`左移 ${image.filename}`}
            disabled={locked || !index} onClick={() => move(index, -1)}><ArrowLeft /></Button>
          <Button type="button" variant="ghost" size="icon" aria-label={`右移 ${image.filename}`}
            disabled={locked || index === images.length - 1} onClick={() => move(index, 1)}><ArrowRight /></Button>
          <Button type="button" variant="ghost" size="icon" aria-label={`移除 ${image.filename}`}
            disabled={locked} onClick={() => { setError(""); change(images.filter(item => item !== image)); }}><Trash2 /></Button>
        </div>}
      </figure>)}
      {readOnly && !images.length && <span className="text-muted-foreground">未上传供应商参考图</span>}
      {!readOnly && <>
        <input hidden type="file" ref={input} multiple accept={IMAGE_UPLOAD_ACCEPT} aria-label="上传供应商参考图"
          disabled={locked} onChange={event => { if (event.target.files) void add(event.target.files); }} />
        {images.length < PRODUCT_CARD_MAX_SUPPLIER_IMAGES && <Button type="button" variant="outline"
          className="h-20 w-24 border-dashed" disabled={locked} onClick={() => input.current?.click()}>
          <Plus />{reading ? "读取中" : "上传"}
        </Button>}
      </>}
    </div>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </section>;
}
