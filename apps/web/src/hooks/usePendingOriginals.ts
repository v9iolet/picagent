import { useEffect, useMemo } from "react";
import { createIdempotencyKey, suiteApi, type ApiImage } from "../api/client";
import { useDraftScope } from "../context/DraftBoundary";
import { useStore } from "zustand";
import { createDraftPersistence, createWorkbenchStore } from "../lib/workbench-store";

export type OriginalPreview = Pick<ApiImage, "id" | "originalFilename" | "thumbnailPreviewUrl">;
interface Original { id: string; filename: string }
export function usePendingOriginals(area: string) {
  const scope = useDraftScope();
  const metadata = useMemo(() => createDraftPersistence<Original[]>(scope, area, "pending-originals", raw =>
    Array.isArray(raw) && raw.every(item => typeof item?.id === "string" && typeof item.filename === "string") ? raw : null,
  ), [area, scope]);
  const blobs = metadata.attachments;
  const store = useMemo(() => createWorkbenchStore(scope, area, () => ({
    entries: metadata.read() ?? [], storageError: "", images: [] as OriginalPreview[],
  })), [area, scope, metadata]);
  const { entries, storageError, images } = useStore(store);
  function save(next: Original[]) {
    const saved = next.length ? metadata.write(next) : metadata.remove();
    store.setState({ entries: next, storageError: saved ? "" : "浏览器未能保存原图列表，刷新前请检查本地存储空间与权限。" });
    return saved;
  }
  useEffect(() => {
    let active = true;
    const urls: string[] = [];
    void blobs.getBlobs(entries.map(item => item.id)).then(files => {
      if (!active) return;
      store.setState({ images: entries.flatMap(({ id, filename }) => {
        const file = files.get(id);
        if (!file) return [];
        const thumbnailPreviewUrl = URL.createObjectURL(file);
        urls.push(thumbnailPreviewUrl);
        return [{ id, originalFilename: filename, thumbnailPreviewUrl }];
      }) });
    });
    return () => { active = false; urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [entries, blobs, store]);
  async function add(files: File[]) {
    const added = files.map(file => ({ id: createIdempotencyKey(), filename: file.name }));
    if (!await blobs.putBlobs(new Map(added.map((item, index) => [item.id, files[index]])))) {
      throw new Error("本地空间不足，原图保存失败。");
    }
    save([...store.getState().entries, ...added]);
  }
  function remove(id: string) {
    if (save(store.getState().entries.filter(item => item.id !== id))) void blobs.deleteBlob(id);
  }
  function reorder(from: string, to: string) {
    const items = store.getState().entries.slice();
    const start = items.findIndex(item => item.id === from);
    const end = items.findIndex(item => item.id === to);
    if (start < 0 || end < 0 || start === end) return;
    items.splice(end, 0, items.splice(start, 1)[0]);
    save(items);
  }
  function clear() {
    const previous = store.getState().entries;
    if (!save([])) return;
    for (const item of previous) void blobs.deleteBlob(item.id);
  }
  async function readFiles() {
    const items = store.getState().entries;
    const files = await blobs.getBlobs(items.map(item => item.id));
    if (files.size !== items.length) throw new Error("无法读取本地原图，请重新选图。");
    return items.map(item => {
      const blob = files.get(item.id)!;
      return new File([blob], item.filename, { type: blob.type });
    });
  }
  async function upload(name: string) {
    return uploadOriginals(name, await readFiles());
  }
  return { images, entries, storageError, add, remove, reorder, clear, upload, readFiles };
}

export async function uploadOriginals(name: string, files: File[], cloneFrom?: { suiteId: string; imageIds: string[] }) {
  const suite = await suiteApi.create(name, undefined, cloneFrom);
  const offset = cloneFrom?.imageIds.length ?? 0;
  const uploaded: ApiImage[] = [];
  try {
    for (const file of files) {
      uploaded.push(await suiteApi.upload(suite.id, file, offset + uploaded.length + 1));
    }
  } catch (error) {
    await suiteApi.delete(suite.id).catch(() => undefined);
    throw error;
  }
  return { suiteId: suite.id, images: uploaded };
}
