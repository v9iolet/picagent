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
  const reveal = data.get("revealAt");
  const result = hookMetadataPatchSchema.safeParse({
    techniques: tags("techniques"),
    productCategories: tags("productCategories"),
    requiredFeatures: tags("requiredFeatures"),
    markets: data.getAll("markets"),
    languages: data.getAll("languages"),
    compatibleTypes: data.getAll("compatibleTypes"),
    speechMode: data.get("speechMode"),
    aspectRatio: data.get("aspectRatio"),
    revealAtMs: reveal ? Math.round(Number(reveal) * 1000) : null,
  });
  if (!result.success) throw new Error("请检查钩子标注，每组最多 32 项，每项限 64 字");
  return result.data;
}
