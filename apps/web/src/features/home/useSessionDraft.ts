import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { productDraftFieldsSchema, getMissingRequiredProductCardFields, type ProductCardFields } from "@picagent/shared/product-card";
import { productOnboardingApi, type ApiProductOnboardingDraftPatchPayload, type ApiProductOnboardingSession } from "../../api/client";
import { useDraftScope } from "../../context/DraftBoundary";
import { queryKeys } from "../../lib/query";
import { toUpdateSupplierImagePayloads, type ProductCardSupplierImageDraft } from "../products/supplier-images";
import { supplierImagesFromSession } from "./onboarding-attachments";

export function useSessionDraft(session: ApiProductOnboardingSession) {
  const scope = useDraftScope();
  const client = useQueryClient();
  const [images, setImages] = useState(() => supplierImagesFromSession(session));
  const [missing, setMissing] = useState(() => getMissingRequiredProductCardFields(session.draftCard));
  const [dirty, setDirty] = useState(false);
  const pending = useRef<ApiProductOnboardingDraftPatchPayload>({});
  const timer = useRef<number | undefined>(undefined);
  const inFlight = useRef<Promise<void> | null>(null);
  const { id } = session;
  const { mutateAsync, isPending, isSuccess, error } = useMutation({
    gcTime: 0,
    scope: { id: scope + "/onboarding/" + id },
    mutationFn: async (patch: ApiProductOnboardingDraftPatchPayload) => {
      if (patch.draftCard) {
        const parsed = productDraftFieldsSchema.safeParse(patch.draftCard);
        if (!parsed.success) throw new Error(parsed.error.issues[0].message);
      }
      return productOnboardingApi.saveDraft(id, patch);
    },
    onSuccess: updated => {
      client.setQueryData(queryKeys.onboarding(scope, id), updated);
      void client.invalidateQueries({ queryKey: queryKeys.onboardingLists(scope) });
    },
  });

  // Drain changes in order. A response may replace uploaded files with server
  // IDs, but must never replace a newer edit or re-send the same file on typing.
  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    if (inFlight.current) return inFlight.current;
    async function drain() {
      while (pending.current.draftCard || pending.current.supplierImages) {
        const patch = pending.current;
        pending.current = {};
        try {
          const updated = await mutateAsync(patch);
          if (patch.supplierImages && !pending.current.supplierImages) setImages(supplierImagesFromSession(updated));
        } catch (error) {
          pending.current = { ...patch, ...pending.current };
          throw error;
        }
      }
      setDirty(false);
    }
    inFlight.current = drain().finally(() => { inFlight.current = null; });
    return inFlight.current;
  }, [mutateAsync]);

  useEffect(() => () => {
    // Only flush debounced edits. A failed leave attempt already tried the pending patch.
    if (timer.current !== undefined) void flush().catch(() => {});
  }, [flush]);

  function schedule(patch: ApiProductOnboardingDraftPatchPayload) {
    pending.current = { ...pending.current, ...patch };
    setDirty(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush().catch(() => {}), patch.supplierImages ? 120 : 500);
  }
  return {
    flush, images, missing, error, isPending,
    status: isPending ? "保存中…" : error ? "草稿保存失败" : dirty ? "待保存…" : isSuccess ? "已自动保存" : "",
    changeFields(draftCard: ProductCardFields) {
      setMissing(getMissingRequiredProductCardFields(draftCard));
      schedule({ draftCard });
    },
    changeImages(next: ProductCardSupplierImageDraft[]) {
      setImages(next);
      schedule({ supplierImages: toUpdateSupplierImagePayloads(next) });
    },
  };
}
