import { VIRAL_LANGUAGES } from "@picagent/shared/viral-video";
import { hookMetadataPatchSchema, type HookMetadata, type HookMetadataFilters } from "@picagent/shared/viral-video-hooks";

export const speechModes = {
  none: "无口播", voiceover: "画外音", on_camera: "出镜口播",
} satisfies Record<HookMetadata["speechMode"], string>;

export const hookLanguages = Object.fromEntries(
  Object.entries(VIRAL_LANGUAGES).filter(([code]) => code !== "pure_music"),
);

export function suggestedHookFilters(language?: string): HookMetadataFilters {
  if (!language) return {};
  return language === "pure_music" ? { speechMode: "none" } : { language };
}

export function readHookMetadata(data: FormData, original?: HookMetadata) {
  function tags(name: "techniques" | "productCategories" | "requiredFeatures") {
    const raw = String(data.get(name) ?? "");
    if (raw === original?.[name].join("、")) return original[name];
    return raw.split(/[、，,]/).map(value => value.trim()).filter(Boolean);
  }
  const reveal = String(data.get("revealAt") ?? "").trim();
  const revealAtMs = reveal ? Math.round(Number(reveal) * 1000) : null;
  const result = hookMetadataPatchSchema.safeParse({
    techniques: tags("techniques"),
    productCategories: tags("productCategories"),
    requiredFeatures: tags("requiredFeatures"),
    markets: data.getAll("markets"),
    languages: data.getAll("languages"),
    compatibleTypes: data.getAll("compatibleTypes"),
    speechMode: data.get("speechMode"),
    aspectRatio: data.get("aspectRatio"),
    revealAtMs,
  });
  if ((revealAtMs !== null && revealAtMs / 1000 !== Number(reveal)) ||
      result.error?.issues.some(issue => issue.path[0] === "revealAtMs"))
    throw new Error("揭晓时刻须为不超过视频时长的非负秒数（最多 3 位小数）");
  if (!result.success) throw new Error("请检查钩子标注，每组最多 32 项，每项限 64 字");
  return result.data;
}
