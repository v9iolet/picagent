import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { createSuiteStudioApp } from "../server/app.js";
import type { AuthService } from "../server/auth/auth-service.js";
import type { ModelSettings } from "../server/model-settings.js";
import { parseNormalizedPromptMarkdown } from "../server/prompt-library.js";
import { MemoryLibraryRepository } from "../server/repositories/memory-library-repository.js";
import { MemoryPromptRepository } from "../server/repositories/memory-prompt-repository.js";
import { MemorySuiteRepository } from "../server/repositories/memory-suite-repository.js";
import { MemoryViralVideoRepository } from "../server/repositories/memory-viral-video-repository.js";
import { MemoryStorage } from "../server/storage/memory-storage.js";
import type { ImageEditRequest, PlanLlmInput } from "../server/types.js";

export const base = "/api/viral-video/creators";
export const form = { gender: "female", ethnicity: "mixed", age: "mature", bodyType: "athletic", market: "japan", appearanceDetail: "圆眼镜" };
export async function creatorFixture({ vision = true, image = true, modelSettings, authService, output = {
  prompt: "portrait with round glasses", summary: "圆眼镜达人",
} }: { vision?: boolean; image?: boolean; modelSettings?: ModelSettings; authService?: AuthService; output?: unknown } = {}) {
  const portrait = await sharp({ create: { width: 320, height: 400, channels: 3, background: "teal" } }).png().toBuffer();
  const file = "prompt/normalized/viral-video-creator-prompt.md";
  const prompts = new MemoryPromptRepository();
  const [template] = await prompts.importRecords([parseNormalizedPromptMarkdown(await readFile(file, "utf8"), file)]);
  await prompts.publishVersion(template.templateVersionId);
  const storage = new MemoryStorage();
  const repo = new MemoryViralVideoRepository();
  const calls: string[] = [];
  const visionRequests: PlanLlmInput[] = [];
  const imageRequests: ImageEditRequest[] = [];
  const app = createSuiteStudioApp({
    repository: new MemorySuiteRepository(), storage, viralVideoRepository: repo, libraryRepository: new MemoryLibraryRepository(),
    promptRepository: prompts, modelSettings, authService,
    llmClient: vision ? { provider: "offline", model: "offline", isFake: true, async generatePlan(request) {
      calls.push("vision"); visionRequests.push(request); return output;
    } } : undefined,
    provider: image ? { async edit(request) {
      calls.push("image"); imageRequests.push(request); return { bytes: portrait, mimeType: "image/png" };
    } } : undefined,
  });
  return { app, repo, storage, portrait, calls, visionRequests, imageRequests, template };
}
