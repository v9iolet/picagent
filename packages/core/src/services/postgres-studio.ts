import type { Pool } from "pg";
import type { StorageAdapter } from "../types.js";
import { PostgresViralVideoRepository } from "../repositories/postgres-viral-video-repository.js";
import { PostgresListingRepository } from "../repositories/postgres-listing-copy-repository.js";
import { GptImageProvider } from "../providers/gpt-image-provider.js";
import { ModelSettings, PostgresModelSettingsRepository } from "../model-settings.js";
import { defaultImageOptions } from "@picagent/shared/model-settings";
import { requestImageEditorEdit, supportedImageEditorOutpaintRatios } from "../providers/image-editor-provider.js";
import { PostgresPlanRepository } from "../repositories/postgres-plan-repository.js";
import { PostgresCategoryPromptRepository } from "../repositories/postgres-category-prompt-repository.js";
import { PostgresPlatformRepository } from "../repositories/postgres-platform-repository.js";
import { PostgresRagClient } from "../repositories/postgres-rag-client.js";
import { PostgresSuiteRepository } from "../repositories/postgres-suite-repository.js";
import { PostgresTaskRepository } from "../repositories/postgres-task-repository.js";
import { PostgresPromptRepository } from "../repositories/postgres-prompt-repository.js";
import { PostgresLibraryRepository } from "../repositories/postgres-library-repository.js";
import { PostgresReverseRepository } from "../repositories/postgres-reverse-repository.js";
import { PostgresPipelineRepository } from "../repositories/postgres-pipeline-repository.js";
import { PostgresProductCardRepository } from "../repositories/postgres-product-card-repository.js";
import { PostgresProductOnboardingRepository } from "../product-onboarding/index.js";
import { PostgresReplicaRepository } from "../repositories/postgres-replica-repository.js";
import { ImageEditorService, type ImageEditProvider, type ImageSource } from "../image-editor.js";
import { PostgresImageEditorRepository } from "../repositories/postgres-image-editor-repository.js";
import { DashScopeOcrProvider } from "../providers/dashscope-ocr-provider.js";
import sharp from "sharp";

export function createPostgresStudio(pool: Pool, storage: StorageAdapter) {
  const modelSettings = new ModelSettings(new PostgresModelSettingsRepository(pool));
  const resolveOcrProvider = async () => {
    const selected = await modelSettings.resolve("vision");
    return selected ? new DashScopeOcrProvider(selected.baseUrl, selected.apiKey, selected.model, 300_000, selected.source, selected.protocol) : null;
  };
  const resolveImageEditorProvider = async (reference?: { channelId: string; modelId: string }): Promise<ImageEditProvider | null> => {
    const selected = await modelSettings.resolve("image", reference);
    if (!selected) return null;
    const imageProvider = new GptImageProvider(selected.baseUrl, selected.apiKey, selected.protocol);
    const imageOptions = selected.imageOptions ?? defaultImageOptions(selected.model);
    return {
      name: "openai-compatible-image",
      version: selected.model,
      channel: selected.source,
      capabilitiesVersion: "v2",
      capabilities: () => ({
        imageToImage: process.env.IMAGE_EDITOR_IMAGE_TO_IMAGE !== "false",
        addText: process.env.IMAGE_EDITOR_ADD_TEXT !== "false",
        changeText: process.env.IMAGE_EDITOR_CHANGE_TEXT !== "false",
        redraw: process.env.IMAGE_EDITOR_REDRAW !== "false",
        erase: process.env.IMAGE_EDITOR_ERASE !== "false",
        outpaint: process.env.IMAGE_EDITOR_OUTPAINT !== "false",
        outpaintRatios: supportedImageEditorOutpaintRatios(imageOptions),
        currentVersionInput: process.env.IMAGE_EDITOR_CURRENT_VERSION !== "false",
      }),
      edit: (command, source) => requestImageEditorEdit(
        imageProvider, storage, selected.model, imageOptions, command, source,
      ),
    };
  };
  const taskRepository = new PostgresTaskRepository(pool);
  const promptRepository = new PostgresPromptRepository(pool);
  const imageEditorRepository = new PostgresImageEditorRepository(pool);
  const resolveImageSource = async (versionId: string): Promise<ImageSource | null> => {
    const version = await imageEditorRepository.getSourceVersion(versionId);
    if (!version) return null;
    const object = await storage.get(version.objectKey);
    if (!object) return null;
    const { width, height } = await sharp(object.bytes).metadata();
    return { ...version, bytes: object.bytes, width, height };
  };
  const editor = new ImageEditorService(
    imageEditorRepository, resolveImageEditorProvider, storage, resolveImageSource, resolveOcrProvider,
    (sourceCardId, sourceVersionId) => imageEditorRepository.validateSource(sourceCardId, sourceVersionId),
    promptRepository,
    async (versionId) => (await imageEditorRepository.getSourceVersion(versionId))?.productInputs ?? null,
  );
  return {
    editor,
    repository: new PostgresSuiteRepository(pool),
    storage,
    modelSettings,
    promptRepository,
    platformRepository: new PostgresPlatformRepository(pool),
    planRepository: new PostgresPlanRepository(pool),
    categoryPromptRepository: new PostgresCategoryPromptRepository(pool),
    taskRepository,
    listingRepository: new PostgresListingRepository(pool),
    pipelineRepository: new PostgresPipelineRepository(pool),
    productCardRepository: new PostgresProductCardRepository(pool),
    productOnboardingRepository: new PostgresProductOnboardingRepository(pool),
    viralVideoRepository: new PostgresViralVideoRepository(pool),
    replicaRepository: new PostgresReplicaRepository(pool),
    libraryRepository: new PostgresLibraryRepository(pool),
    reverseRepository: new PostgresReverseRepository(pool),
    ragClient: new PostgresRagClient(pool),
  };
}
