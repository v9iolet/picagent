import { useEffect, useRef, useState } from "react";
import { useDraftScope } from "../../context/DraftBoundary";
import { scopedBlobs, scopedStorage } from "../../lib/draft-scope";
import type { ProductCardSupplierImageDraft } from "../products/ProductCardEditorForm";
import type { PendingTxtAttachment } from "./onboarding-attachments";

type Image = Extract<ProductCardSupplierImageDraft, { kind: "new" }>;
type ImageMeta = Omit<Image, "previewUrl" | "bytesBase64">;
type TextMeta = Omit<PendingTxtAttachment, "bytesBase64">;
interface Attachments { images: ImageMeta[]; texts: TextMeta[] }
const messageKey = "picagent:home:message";
const filesKey = "picagent:home:files";
const empty: Attachments = { images: [], texts: [] };

function asBlob(base64: string, type: string) {
  return new Blob([Uint8Array.from(atob(base64), ch => ch.charCodeAt(0))], { type });
}

async function asDataUrl(blob?: Blob) {
  if (!blob) throw new Error("无法读取本地附件，请重新选择。");
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function useHomeDraft() {
  const scope = useDraftScope();
  const [storage] = useState(() => scopedStorage(scope));
  const [files] = useState(() => scopedBlobs(scope, "home"));
  const [message, updateMessage] = useState(() => storage.getItem(messageKey) ?? "");
  const [metadata] = useState<Attachments>(() => JSON.parse(storage.getItem(filesKey) ?? "null") ?? empty);
  const meta = useRef(metadata);
  const [pendingImages, updateImages] = useState<ProductCardSupplierImageDraft[]>([]);
  const [pendingTxtFiles, updateTexts] = useState<PendingTxtAttachment[]>([]);
  const [restoring, setRestoring] = useState(Boolean(metadata.images.length || metadata.texts.length));
  const [error, setError] = useState("");
  const pending = useRef(Promise.resolve());

  useEffect(() => {
    if (!metadata.images.length && !metadata.texts.length) return;
    let active = true;
    async function restore() {
      const blobs = await files.getBlobs([...metadata.images, ...metadata.texts].map(item => item.localId));
      const images = await Promise.all(metadata.images.map(async item => {
        const previewUrl = await asDataUrl(blobs.get(item.localId));
        return { ...item, previewUrl, bytesBase64: previewUrl.split(",")[1] };
      }));
      const texts = await Promise.all(metadata.texts.map(async item => ({
        ...item, bytesBase64: (await asDataUrl(blobs.get(item.localId))).split(",")[1],
      })));
      if (active) { updateImages(images); updateTexts(texts); }
    }
    void restore().catch(err => { if (active) setError(err.message); }).finally(() => { if (active) setRestoring(false); });
    return () => { active = false; };
  }, [files, metadata]);

  function persist(next: Attachments, additions: Map<string, Blob>) {
    meta.current = next;
    pending.current = pending.current.catch(() => {}).then(async () => {
      if (additions.size && !await files.putBlobs(additions)) throw new Error("本地附件未能保存，请重试。");
      if (next.images.length || next.texts.length) storage.setItem(filesKey, JSON.stringify(next));
      else storage.removeItem(filesKey);
      await files.pruneBlobs(new Set([...next.images, ...next.texts].map(item => item.localId)));
    });
    void pending.current.catch(err => setError(err.message));
  }
  function setPendingImages(items: ProductCardSupplierImageDraft[]) {
    const additions = new Map<string, Blob>();
    const images = items.filter((item): item is Image => item.kind === "new").map(({ bytesBase64, previewUrl, ...item }) => {
      if (!meta.current.images.some(previous => previous.localId === item.localId)) additions.set(item.localId, asBlob(bytesBase64, item.mimeType));
      return item;
    });
    persist({ ...meta.current, images }, additions);
    updateImages(items);
  }
  function setPendingTxtFiles(items: PendingTxtAttachment[]) {
    const additions = new Map<string, Blob>();
    const texts = items.map(({ bytesBase64, ...item }) => {
      if (!meta.current.texts.some(previous => previous.localId === item.localId)) additions.set(item.localId, asBlob(bytesBase64, "text/plain"));
      return item;
    });
    persist({ ...meta.current, texts }, additions);
    updateTexts(items);
  }

  function setMessage(value: string) {
    if (value.trim()) storage.setItem(messageKey, value);
    else storage.removeItem(messageKey);
    updateMessage(value);
  }
  async function clear() {
    await pending.current;
    storage.removeItem(filesKey);
    storage.removeItem(messageKey);
    await files.clearBlobs();
  }
  return { message, setMessage, pendingImages, setPendingImages, pendingTxtFiles, setPendingTxtFiles, restoring, error, flush: () => pending.current, clear };
}
