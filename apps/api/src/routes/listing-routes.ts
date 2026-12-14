import type { FastifyInstance } from "fastify";
import { listingGenerationSchema, listingQuerySchema, listingVersionSchema } from "@picagent/shared/creation-schemas";
import type { StudioServices } from "@picagent/core/services/studio-services";
import { input, respond } from "../http/creation.js";

export function registerListingRoutes(app: FastifyInstance, { listing }: StudioServices) {
  const root = "/api/listing-copies";
  const job = root + "/:jobId";
  const image = job + "/input-images/:imageId";
  const delegate = respond(({ request, body }) => listing.request(request.method, request.url, body));
  const generate = input(listingGenerationSchema.nullish(), "INVALID_LISTING_CONFIG");
  app.get(root, { schema: { querystring: listingQuerySchema } }, delegate);
  app.post(root, generate, delegate);
  app.get(job, delegate);
  app.delete(job, delegate);
  app.put(job, input(listingVersionSchema, "LISTING_INVALID_CONTENT"), delegate);
  app.post(job + "/generate", generate, delegate);
  app.post(job + "/regenerate", generate, delegate);
  app.delete(image, delegate);
  app.get(image + "/preview/:kind", delegate);
}
