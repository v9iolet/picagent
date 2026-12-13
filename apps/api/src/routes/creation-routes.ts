import type { FastifyInstance } from "fastify";
import type { StudioServices } from "@picagent/core/services/studio-services";
import { installWorkspaceGuard } from "../http/creation.js";
import { registerUploads } from "./upload-routes.js";
import { registerListingRoutes } from "./listing-routes.js";
import { registerHookRoutes } from "./viral-video-hook-routes.js";
import { registerSuiteLibraryReferences } from "./library-routes.js";
import { registerSuiteRoutes, type createSuiteUpload } from "./suite-routes.js";
import { registerReverseRoutes } from "./reverse-routes.js";
import { registerPlanRoutes } from "./plan-routes.js";
import { registerDeliveryRoutes } from "./delivery-routes.js";
import { registerTaskRoutes } from "./task-routes.js";
import { registerReplicaRoutes } from "./replica-routes.js";
import { registerImageEditorRoutes } from "./image-editor-routes.js";
import { registerCreatorRoutes } from "./viral-video-creator-routes.js";
import { registerViralVideoScriptingRoutes } from "./viral-video-scripting-routes.js";
import { registerAplusRoutes } from "./aplus-routes.js";
import { registerViralVideoRoutes } from "./viral-video-routes.js";

export interface CreationOptions {
  services: StudioServices;
  upload: ReturnType<typeof createSuiteUpload>;
}

export async function registerCreationRoutes(app: FastifyInstance, { services, upload }: CreationOptions) {
  installWorkspaceGuard(app, services.deps);
  app.register(registerSuiteLibraryReferences, { libraryRepository: services.deps.libraryRepository });
  for (const register of [
    registerSuiteRoutes, registerPlanRoutes, registerTaskRoutes, registerDeliveryRoutes, registerReverseRoutes,
    registerListingRoutes, registerReplicaRoutes, registerAplusRoutes, registerImageEditorRoutes,
    registerCreatorRoutes, registerViralVideoScriptingRoutes,
  ]) {
    app.register(async scope => register(scope, services));
  }
  app.register(async scope => registerViralVideoRoutes(scope, services));
  app.register(async scope => registerHookRoutes(scope, services.viralVideoRepository, services.deps.storage));
  app.register(async scope => registerUploads(scope, services, upload));
}
