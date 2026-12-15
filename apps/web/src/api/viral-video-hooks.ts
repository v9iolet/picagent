import { deleteJson, getJson, patchJson, postJson, request } from "./http";
import type { HookFields, HookFilter, HookMetadataFilters, HookPage, HookView } from "@picagent/shared/viral-video-hooks";
const path = "/api/viral-video/hooks";
export const hookApi = {
  list(category: HookFilter, filters: HookMetadataFilters, cursor?: string, signal?: AbortSignal) {
    const query = new URLSearchParams({ category });
    for (const [key, value] of Object.entries(filters)) {
      if (value) query.set(key, value);
    }
    if (cursor) query.set("cursor", cursor);
    return getJson<HookPage>(path + "?" + query, { signal });
  },
  save(id: string | undefined, fields: Partial<HookFields>) {
    return id ? patchJson<HookView>(path + "/" + id, fields) : postJson<HookView>(path, fields);
  },
  remove(id: string) {
    return deleteJson(path + "/" + id);
  },
  upload(video: File, cover?: File) {
    const form = new FormData();
    form.set("video", video);
    if (cover) form.set("cover", cover);
    return request<
      Pick<HookFields, "videoObjectKey" | "coverObjectKey" | "durationSeconds" | "width" | "height">
    >(path + "/upload", { method: "POST", body: form });
  },
};
