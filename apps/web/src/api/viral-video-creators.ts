import { deleteJson, getJson, postJson } from "./http";
import type { CreatorForm, CreatorMarket, CreatorPage, CreatorView } from "@picagent/shared/viral-video-creators";

const base = "/api/viral-video/creators";
export async function listCreators(scope: "system" | "mine", market: CreatorMarket | undefined, signal: AbortSignal) {
  const params = new URLSearchParams({ scope, limit: "50" });
  if (scope === "system" && market) params.set("market", market);
  const items: CreatorView[] = [];
  do {
    const page = await getJson<CreatorPage>(base + "?" + params, { signal });
    items.push(...page.items);
    if (!page.nextCursor) return items;
    params.set("cursor", page.nextCursor);
  } while (!signal.aborted);
  throw new DOMException("Aborted", "AbortError");
}

export async function uploadCreator(file: File, preset?: { name: string; profileSummary: string; regionKeys: CreatorMarket[] }) {
  if (file.size > 20 * 1024 * 1024) throw new Error("图片大小不能超过 20 MiB");
  const bytesBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
  return postJson<CreatorView>(base + (preset ? "/system" : "/upload"), {
    name: [...file.name.replace(/\.[^.]+$/, "").trim()].slice(0, 40).join("") || "上传达人", ...preset, bytesBase64,
  });
}

export const generateCreator = (form: CreatorForm) => postJson<CreatorView>(base + "/generate", form);
export const deleteCreator = (id: string) => deleteJson(base + "/" + encodeURIComponent(id));
