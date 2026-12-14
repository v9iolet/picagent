import { useStore } from "zustand";
import { useDraftScope } from "../../context/DraftBoundary";
import { useAppConfig } from "../../context/AppConfigContext";
import { createTextStorageStore } from "../../lib/draft-storage";
import { scopedStorage, type DraftScope } from "../../lib/draft-scope";
import { createDraftPersistence, createDraftStores, createWorkbenchStore } from "../../lib/workbench-store";
import { toCreateSupplierImagePayloads, type ProductCardSupplierImageDraft } from "../products/supplier-images";
import type { PendingTxtAttachment } from "./onboarding-attachments";

type Image = Extract<ProductCardSupplierImageDraft, { kind: "new" }>;
type ImageMeta = Omit<Image, "previewUrl" | "bytesBase64">;
type TextMeta = Omit<PendingTxtAttachment, "bytesBase64">;
interface Attachments { images: ImageMeta[]; texts: TextMeta[] }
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

interface HomeDraft {
  message: string;
  pendingImages: ProductCardSupplierImageDraft[];
  pendingTxtFiles: PendingTxtAttachment[];
  restoring: boolean;
  textError: string;
  fileError: string;
}

export function createHomeDraft(scope: DraftScope, area: string) {
  // Keep the existing unquoted text key so pre-migration guest drafts remain claimable.
  const text = createTextStorageStore({ storage: scopedStorage(scope), key: "picagent:" + area + ":message" });
  const metadata = createDraftPersistence<Attachments>(scope, area, "files", raw => {
    const data = raw as Partial<Attachments> | null;
    return Array.isArray(data?.images) && Array.isArray(data.texts)
      && [...data.images, ...data.texts].every(item => typeof item?.localId === "string" && typeof item.filename === "string")
      ? { images: data.images, texts: data.texts } : null;
  });
  const files = metadata.attachments;
  const saved = metadata.read() ?? empty;
  const store = createWorkbenchStore<HomeDraft>(scope, area, () => ({
    message: "", pendingImages: [], pendingTxtFiles: [], restoring: false, fileError: "", textError: "",
  }));
  store.setState({ message: text.read() ?? "", restoring: !!(saved.images.length || saved.texts.length) });
  async function restore() {
    if (!store.getState().restoring) return;
    const blobs = await files.getBlobs([...saved.images, ...saved.texts].map(item => item.localId));
    const pendingImages = await Promise.all(saved.images.map(async item => {
      const previewUrl = await asDataUrl(blobs.get(item.localId));
      return { ...item, previewUrl, bytesBase64: previewUrl.split(",")[1] };
    }));
    const pendingTxtFiles = await Promise.all(saved.texts.map(async item => ({
      ...item, bytesBase64: (await asDataUrl(blobs.get(item.localId))).split(",")[1],
    })));
    store.setState({ pendingImages, pendingTxtFiles });
  }
  let pending = restore().catch(error => store.setState({ fileError: error.message }))
    .finally(() => store.setState({ restoring: false }));
  let known = new Set([...saved.images, ...saved.texts].map(item => item.localId));

  function persist() {
    const { pendingImages, pendingTxtFiles } = store.getState();
    pending = pending.catch(() => {}).then(async () => {
      const additions = new Map<string, Blob>();
      const images = pendingImages.filter((item): item is Image => item.kind === "new").map(({ bytesBase64, previewUrl, ...item }) => {
        if (!known.has(item.localId)) additions.set(item.localId, asBlob(bytesBase64, item.mimeType));
        return item;
      });
      const texts = pendingTxtFiles.map(({ bytesBase64, ...item }) => {
        if (!known.has(item.localId)) additions.set(item.localId, asBlob(bytesBase64, "text/plain"));
        return item;
      });
      if (additions.size && !await files.putBlobs(additions)) throw new Error("本地附件未能保存，请重试。");
      const ok = images.length || texts.length ? metadata.write({ images, texts }) : metadata.remove();
      if (!ok) throw new Error("浏览器未能保存附件列表，请检查存储空间与权限。");
      known = new Set([...images, ...texts].map(item => item.localId));
      await files.pruneBlobs(known);
      store.setState({ fileError: "" });
    });
    void pending.catch(error => store.setState({ fileError: error.message }));
  }
  return {
    store,
    setPendingImages(pendingImages: ProductCardSupplierImageDraft[]) { store.setState({ pendingImages }); persist(); },
    setPendingTxtFiles(pendingTxtFiles: PendingTxtAttachment[]) { store.setState({ pendingTxtFiles }); persist(); },
    setMessage(message: string) {
      const ok = message.trim() ? text.write(message) : text.remove();
      store.setState({ message, textError: ok ? "" : "浏览器未能保存文本，刷新前请检查本地存储空间与权限。" });
    },
    async flush() {
      if (store.getState().fileError) persist();
      await pending;
    },
    async clear() {
      await pending.catch(() => {});
      store.reset();
      text.remove();
      known.clear();
      if (metadata.remove()) await files.clearBlobs();
    },
    payload() {
      const { message, pendingImages, pendingTxtFiles } = store.getState();
      return {
        message: message.trim(),
        supplierImages: toCreateSupplierImagePayloads(pendingImages),
        txtFiles: pendingTxtFiles.map(({ filename, bytesBase64 }) => ({ filename, bytesBase64 })),
      };
    },
  };
}

// AppConfig is stable across routes and replaced on every identity change.
// A weak key lets logout release previews while pending writes finish in their original scope.
const homeSessions = new WeakMap<ReturnType<typeof useAppConfig>, ReturnType<typeof createDraftStores>>();

export function useHomeDraft(sessionId?: string) {
  const scope = useDraftScope();
  const area = sessionId ? "home-reply-" + sessionId : "home";
  const session = useAppConfig();
  let drafts = homeSessions.get(session);
  if (!drafts || drafts.scope !== scope) {
    drafts = createDraftStores(scope);
    homeSessions.set(session, drafts);
  }
  const draft = drafts.getOrCreate(area, () => createHomeDraft(scope, area));
  const state = useStore(draft.store);
  return {
    ...draft, restoring: state.restoring, error: state.textError || state.fileError,
    composer: {
      message: state.message, onMessageChange: draft.setMessage,
      pendingImages: state.pendingImages, onPendingImagesChange: draft.setPendingImages,
      pendingTxtFiles: state.pendingTxtFiles, onPendingTxtFilesChange: draft.setPendingTxtFiles,
    },
  };
}
