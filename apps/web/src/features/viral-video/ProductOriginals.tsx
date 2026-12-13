import { Button } from "../../components/shadcn/button";
import { Input } from "../../components/shadcn/input";
import { useEffect, useState } from "react";
import { createIdempotencyKey } from "../../api/http";
import { IMAGE_UPLOAD_ACCEPT, prepareImageUpload } from "../../hooks/useImageUpload";
import { InfoTip } from "../../components/ui/InfoTip";
import { useVideoDraftStore, type VideoDraftStore, type Draft } from "./viral-video-draft-store";

type Images = Draft["images"];
async function verifyStatic(file: File) {
  const data = new DataView(await file.arrayBuffer());
  const word = (offset: number) => data.getUint32(offset);
  const png = data.byteLength >= 8 && word(0) === 0x89504e47;
  const webp = data.byteLength >= 12 && word(8) === 0x57454250;
  const jpeg = data.byteLength >= 3 && data.getUint16(0) === 0xffd8 && data.getUint8(2) === 0xff;
  const actualType = png ? "image/png" : webp ? "image/webp" : jpeg ? "image/jpeg" : null;
  if (actualType !== file.type) throw new Error("图片内容与格式不符，请选择静态 PNG、JPEG 或 WebP");
  for (let i = png ? 8 : 12; (png || webp) && i + 8 <= data.byteLength; ) {
    const tag = word(i + (png ? 4 : 0));
    if (tag === 0x6163544c || tag === 0x414e494d) throw new Error("请使用静态商品图片，暂不支持动图");
    const size = png ? word(i) : data.getUint32(i + 4, true);
    i += png ? size + 12 : size + (size % 2) + 8;
  }
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("无法读取图片，请重新选择");
  });
  bitmap.close();
}

export async function cacheOriginals({ originals, readDraft }: VideoDraftStore, files: File[], existingCount: number): Promise<Images> {
  const checked = prepareImageUpload(files, { existingCount, maxCount: 5, maxBytes: 20 * 1024 * 1024 });
  await Promise.all(checked.map(verifyStatic));
  const images = checked.map((file) => ({
    id: readDraft().imageGroup + "/" + createIdempotencyKey(),
    filename: file.name,
  }));
  await originals.putBlobs(new Map(images.map((image, i) => [image.id, checked[i]])));
  return images;
}

export async function encodeOriginals({ originals }: VideoDraftStore, images: Images) {
  const blobs = await originals.getBlobs(images.map((image) => image.id));
  return Promise.all(
    images.map(async ({ id, filename }) => {
      const blob = blobs.get(id);
      if (!blob) throw new Error("草稿原图不可用，请移除后重新上传");
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("读取原图失败"));
        reader.readAsDataURL(blob);
      });
      return { filename, dataUrl };
    }),
  );
}

function Thumbnail({ image }: { image: Images[number] }) {
  const { originals } = useVideoDraftStore();
  const [url, setUrl] = useState("");
  useEffect(() => {
    let active = true;
    let url = "";
    void originals.getBlob(image.id).then((blob) => {
      if (active && blob) setUrl((url = URL.createObjectURL(blob)));
    });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [image.id]);
  return <img className="size-full rounded-lg object-cover" draggable={false} src={url || undefined} alt={image.filename} />;
}

export function ProductOriginals({
  images,
  busy,
  upload,
  change,
}: {
  images: Images;
  busy: boolean;
  upload(files: File[]): void;
  change(images: Images): void;
}) {
  const { originals } = useVideoDraftStore();
  const [dragged, setDragged] = useState("");
  return (
    <section>
      <div className="flex items-center gap-2 [&_small]:ml-auto">
        <h2>商品实拍原图</h2>
        <InfoTip
          label="多角度拍摄说明"
          content="建议拍摄同一商品的正面、背面、手持、特写、闭盒和开盒图，使用干净背景。第一张为主外观图，可拖动调整顺序。"
        />
        <small>{images.length} / 5</small>
      </div>
      <div
        role="group" aria-label="商品原图列表"
        className="flex flex-wrap gap-2"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!busy && e.dataTransfer.files.length) upload(Array.from(e.dataTransfer.files));
        }}
      >
        {images.map((image, i) => (
          <div
            key={image.id}
            role="group" aria-label={image.filename}
            className="relative size-[60px] cursor-grab"
            draggable={!busy}
            onDragStart={(e) => {
              setDragged(image.id);
              e.dataTransfer.setData("text/plain", image.id);
            }}
            onDragEnd={() => setDragged("")}
            onDrop={(e) => {
              if (!dragged || busy) return;
              e.preventDefault();
              e.stopPropagation();
              const next = images.filter((item) => item.id !== dragged);
              const source = images.find((item) => item.id === dragged);
              if (source) {
                next.splice(i, 0, source);
                change(next);
              }
              setDragged("");
            }}
          >
            <Thumbnail image={image} />
            <Button size="icon" className="absolute -top-1 -right-1 size-5 rounded-full"
              type="button"
              aria-label={"移除 " + image.filename}
              onClick={() => {
                change(images.filter((item) => item.id !== image.id));
                void originals.deleteBlob(image.id);
              }}
            >
              ×
            </Button>
          </div>
        ))}
        {images.length < 5 && (
          <label className="relative grid h-[60px] min-w-[60px] cursor-pointer place-content-center rounded-lg border border-dashed border-input bg-muted text-center text-xs hover:border-primary only:w-full">
            <b>＋</b>上传原图
            <Input className="absolute inset-0 h-full cursor-pointer opacity-0"
              type="file"
              multiple
              accept={IMAGE_UPLOAD_ACCEPT}
              aria-label="上传商品原图"
              onChange={(e) => {
                if (e.target.files?.length) upload([...e.target.files]);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>
    </section>
  );
}
