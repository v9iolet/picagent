import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { createSuiteStudioApp } from "@picagent/api/app";
import type { AuthService } from "@picagent/core/auth/auth-service";
import type { ModelSettings } from "@picagent/core/model-settings";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { MemoryLibraryRepository } from "@picagent/core/repositories/memory-library-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryViralVideoRepository } from "@picagent/core/repositories/memory-viral-video-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import type { ImageEditRequest, PlanLlmInput } from "@picagent/core/types";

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
