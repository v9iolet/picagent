import { useEffect, useRef, useState } from "react";
import { createIdempotencyKey, suiteApi, type ApiImage } from "../api/client";
import { useDraftScope } from "../context/DraftBoundary";
import { scopedBlobs, scopedStorage } from "../lib/draft-scope";

export type OriginalPreview = Pick<ApiImage, "id" | "originalFilename" | "thumbnailPreviewUrl">;
interface Original { id: string; filename: string }
export function usePendingOriginals(area: string) {
  const scope = useDraftScope();
  const [storage] = useState(() => scopedStorage(scope));
  const [blobs] = useState(() => scopedBlobs(scope, area));
  const key = "picagent:" + area + ":pending-originals";
  const [entries, setEntries] = useState<Original[]>(() => JSON.parse(storage.getItem(key) ?? "[]"));
  const [images, setImages] = useState<OriginalPreview[]>([]);
  const latest = useRef(entries);
  function save(next: Original[]) {
    if (next.length) storage.setItem(key, JSON.stringify(next));
    else storage.removeItem(key);
    latest.current = next;
    setEntries(next);
  }
  useEffect(() => {
    let active = true;
    const urls: string[] = [];
    void blobs.getBlobs(entries.map(item => item.id)).then(files => {
      if (!active) return;
      setImages(entries.flatMap(({ id, filename }) => {
        const file = files.get(id);
        if (!file) return [];
        const thumbnailPreviewUrl = URL.createObjectURL(file);
        urls.push(thumbnailPreviewUrl);
        return [{ id, originalFilename: filename, thumbnailPreviewUrl }];
      }));
    });
    return () => { active = false; urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [entries, blobs]);
  async function add(files: File[]) {
    const added = files.map(file => ({ id: createIdempotencyKey(), filename: file.name }));
    if (!await blobs.putBlobs(new Map(added.map((item, index) => [item.id, files[index]])))) {
      throw new Error("本地空间不足，原图保存失败。");
    }
    save([...latest.current, ...added]);
  }
  function remove(id: string) {
    save(latest.current.filter(item => item.id !== id));
    void blobs.deleteBlob(id);
  }
  function reorder(from: string, to: string) {
    const items = latest.current.slice();
    const start = items.findIndex(item => item.id === from);
    const end = items.findIndex(item => item.id === to);
    if (start < 0 || end < 0 || start === end) return;
    items.splice(end, 0, items.splice(start, 1)[0]);
    save(items);
  }
  function clear() {
    const previous = latest.current;
    save([]);
    for (const item of previous) void blobs.deleteBlob(item.id);
  }
  async function upload(name: string) {
    const items = latest.current;
    const files = await blobs.getBlobs(items.map(item => item.id));
    if (files.size !== items.length) throw new Error("无法读取本地原图，请重新选图。");
    const suite = await suiteApi.create(name);
    const uploaded: ApiImage[] = [];
    try {
      for (const item of items) {
        const blob = files.get(item.id)!;
        uploaded.push(await suiteApi.upload(suite.id, new File([blob], item.filename, { type: blob.type }), uploaded.length + 1));
      }
    } catch (error) {
      await suiteApi.delete(suite.id);
      throw error;
    }
    return { suiteId: suite.id, images: uploaded };
  }
  return { images, entries, add, remove, reorder, clear, upload };
}
