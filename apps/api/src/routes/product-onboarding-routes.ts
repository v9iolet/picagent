import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { StudioServices } from "@picagent/core/services/studio-services";
import {
  onboardingDraftSchema, onboardingListSchema, onboardingTurnSchema,
  productParamsSchema as params, productPreviewSchema,
} from "@picagent/shared/product-schemas";
import { PRODUCT_CARD_WRITE_BODY_MAX_BYTES as bodyLimit } from "../request-body-limit.js";
import { checkInvalidEdit, sendResource } from "../http/resource-response.js";

export const registerProductOnboardingRoutes: FastifyPluginAsyncZod<Pick<StudioServices, "productOnboarding">> =
async (app, { productOnboarding: sessions }) => {
  const base = "/api/product-onboarding/sessions";
  const edit = checkInvalidEdit(sessions.get, true);
  const item = base + "/:id";
  app.get(base, { schema: { querystring: onboardingListSchema } },
    async (req, reply) => sendResource(reply, await sessions.list(req.query)));
  app.post(base, { bodyLimit, schema: { body: onboardingTurnSchema } },
    async (req, reply) => sendResource(reply, await sessions.create(req.body)));
  app.get(item, { schema: { params } },
    async (req, reply) => sendResource(reply, await sessions.get(req.params.id)));
  app.delete(item, { schema: { params } },
    async (req, reply) => sendResource(reply, await sessions.delete(req.params.id)));
  app.post(item + "/messages", { ...edit, bodyLimit, schema: { params, body: onboardingTurnSchema } },
    async (req, reply) => sendResource(reply, await sessions.postMessage(req.params.id, req.body)));
  app.patch(item + "/draft", { ...edit, bodyLimit, schema: { params, body: onboardingDraftSchema } },
    async (req, reply) => sendResource(reply, await sessions.patchDraft(req.params.id, req.body)));
  app.post(item + "/publish", { schema: { params } },
    async (req, reply) => sendResource(reply, await sessions.publish(req.params.id)));
  app.get(item + "/images/:imageId/preview/:variant", { schema: { params: productPreviewSchema } },
    async ({ params: { id, imageId, variant } }, reply) => sendResource(reply, await sessions.preview(id, imageId, variant)));
};
