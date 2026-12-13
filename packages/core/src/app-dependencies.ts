import type { ViralVideoRepository } from "./repositories/viral-video-repository.js";
import type { AuthService } from "./auth/auth-service.js";
import type { RequestHeaders, TrustProxy } from "./auth/request-meta.js";
import type { ListingRepository } from "./listing-copy.js";
import type { ModelSettings } from "./model-settings.js";
import type { ProductOnboardingRepository } from "./product-onboarding/index.js";
import type { AppResponse } from "./api-response.js";
import type { ImageEditorService, ImageEditVersion, ImageEditVersionCompletedListener } from "./image-editor.js";
import type {
  CategoryPromptRepository,
  ImageProvider,
  VideoProvider,
  LlmClient,
  PlanRepository,
  PlatformRepository,
  PromptRepository,
  RagClient,
  StorageAdapter,
  SuiteRepository,
  TaskRepository,
  LibraryRepository,
  ReverseRepository,
  PipelineRepository,
  ProductCardRepository,
  ReplicaRepository,
} from "./types.js";
import type { QueueRuntime } from "./queue/runtime.js";

export interface StudioDependencies {
  queue?: QueueRuntime;
  authService?: AuthService;
  trustProxy?: TrustProxy;
  listingRepository?: ListingRepository;
  repository: SuiteRepository;
  storage: StorageAdapter;
  modelSettings?: ModelSettings;
  provider?: ImageProvider;
  videoProvider?: VideoProvider;
  promptRepository?: PromptRepository;
  platformRepository?: PlatformRepository;
  planRepository?: PlanRepository;
  categoryPromptRepository?: CategoryPromptRepository;
  taskRepository?: TaskRepository;
  pipelineRepository?: PipelineRepository;
  productCardRepository?: ProductCardRepository;
  productOnboardingRepository?: ProductOnboardingRepository;
  viralVideoRepository?: ViralVideoRepository;
  replicaRepository?: ReplicaRepository;
  ragClient?: RagClient;
  llmClient?: LlmClient;
  libraryRepository?: LibraryRepository;
  reverseRepository?: ReverseRepository;
  editor?: ImageEditorService;
  imageEditorApi?: {
    request(method: string, path: string, options?: { headers?: RequestHeaders; body?: unknown }): Promise<AppResponse>;
    bindQueue?(queue: QueueRuntime, consume: boolean): void;
    setRootAccess?(check: (cardId: string, versionId?: string) => Promise<boolean>): void;
    clearFinalVersions?(childTaskIds: string[]): Promise<void>;
    setOnVersionCompleted?(listener: ImageEditVersionCompletedListener): void;
    getVersion?(taskId: string, versionId: string): Promise<ImageEditVersion | null>;
  };
  videoGenerationConcurrency?: number;
  videoPollIntervalMs?: number;
  videoTaskTimeoutMs?: number;
  imageGenerationConcurrency?: number;
  imageRetryDelayMs?: number;
}
