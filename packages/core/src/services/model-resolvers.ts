import { getCurrentActor } from "../auth/request-actor.js";
import { defaultImageOptions, type ModelCapability } from "@picagent/shared/model-settings";
import { GptImageProvider } from "../providers/gpt-image-provider.js";
import { DashScopeLlmClient } from "../providers/dashscope-llm-client.js";
import type { StudioDependencies } from "../app-dependencies.js";

export function createModelResolvers(deps: Pick<StudioDependencies, "modelSettings" | "provider" | "llmClient">) {
  type Selection = { channelId: string; modelId: string };
  const resolveModel = <Capability extends ModelCapability>(capability: Capability, selection?: Selection) => deps.modelSettings?.resolve(capability, selection);
  const useInjectedProvider = () => !deps.modelSettings || getCurrentActor().kind === "offline_test";
  const resolveImage = async (selection?: Selection) => {
    const selected = await resolveModel("image", selection);
    return {
      provider: selected ? new GptImageProvider(selected.baseUrl, selected.apiKey, selected.protocol) : useInjectedProvider() ? deps.provider : undefined,
      model: selected?.model ?? "gpt-image-2",
      channel: selected?.source,
      imageOptions: selected?.imageOptions ?? defaultImageOptions(selected?.model ?? "gpt-image-2"),
    };
  };
  const resolveVision = async (selection?: Selection) => {
    const selected = await resolveModel("vision", selection);
    return selected ? new DashScopeLlmClient(selected.baseUrl, selected.apiKey, selected.model, 300_000, selected.source, selected.protocol) : useInjectedProvider() ? deps.llmClient : undefined;
  };
  return { resolveImage, resolveVision };
}
