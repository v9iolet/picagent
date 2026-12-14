import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { StudioServices } from "@picagent/core/services/studio-services";
import {
  productCardCreateSchema, productCardListSchema, productCardUpdateSchema, productCardStatusSchema,
  productParamsSchema as params, productPreviewSchema,
} from "@picagent/shared/product-schemas";
import { PRODUCT_CARD_WRITE_BODY_MAX_BYTES as bodyLimit } from "../request-body-limit.js";
import { checkInvalidEdit, sendResource } from "../http/resource-response.js";

export const registerProductCardRoutes: FastifyPluginAsyncZod<Pick<StudioServices, "productCards">> =
async (app, { productCards: cards }) => {
  const base = "/api/product-cards";
  const edit = checkInvalidEdit(cards.get);
  const item = base + "/:id";
  app.get(base, { schema: { querystring: productCardListSchema } },
    async (req, reply) => sendResource(reply, await cards.list(req.query)));
  app.post(base, { bodyLimit, schema: { body: productCardCreateSchema } },
    async (req, reply) => sendResource(reply, await cards.create(req.body)));
  app.get(item, { schema: { params } },
    async (req, reply) => sendResource(reply, await cards.get(req.params.id)));
  app.patch(item, { ...edit, bodyLimit, schema: { params, body: productCardUpdateSchema } },
    async (req, reply) => sendResource(reply, await cards.update(req.params.id, req.body)));
  app.delete(item, { schema: { params } },
    async (req, reply) => sendResource(reply, await cards.delete(req.params.id)));
  for (const [action, value] of [["archive", "archived"], ["restore", "published"]] as const) {
    const status = productCardStatusSchema.parse(value);
    app.post(item + "/" + action, { schema: { params } },
      async (req, reply) => sendResource(reply, await cards.setStatus(req.params.id, status)));
  }
  app.get(item + "/images/:imageId/preview/:variant", { schema: { params: productPreviewSchema } },
    async ({ params: { id, imageId, variant } }, reply) => sendResource(reply, await cards.preview(id, imageId, variant)));
};
