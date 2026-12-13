import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import { platformQuerySchema } from "@picagent/shared/resource-schemas";

export const registerPlatformRoutes: FastifyPluginAsyncZod<Pick<StudioDependencies, "platformRepository">> =
async (app, { platformRepository }) => {
  app.get("/api/platforms", { schema: { querystring: platformQuerySchema } }, async req =>
    ({ data: await platformRepository?.listEnabled() ?? [], requestId: req.id }));
};
