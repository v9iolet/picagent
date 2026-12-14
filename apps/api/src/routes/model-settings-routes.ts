import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import { SettingsError } from "@picagent/core/model-settings";
import { PrivateModelUrlError } from "@picagent/core/providers/model-channel-network";
import {
  modelChannelSchema, modelChannelParamsSchema as params, modelPreferencesSchema, modelDiscoverySchema,
} from "@picagent/shared/model-settings-schemas";
import { notFound } from "../http/http-errors.js";

export const registerModelSettingsRoutes: FastifyPluginAsyncZod<Pick<StudioDependencies, "modelSettings">> =
async (app, { modelSettings: settings }) => {
  const base = "/api/model-settings";
  const channels = base + "/channels";
  app.addHook("onRequest", async (req, reply) => {
    reply.header("cache-control", "no-store");
    if (["POST", "PUT", "PATCH"].includes(req.method) &&
        req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return reply.code(415).send({
        error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "配置请求必须使用 application/json" }, requestId: req.id,
      });
    }
    if (!settings) return notFound(req, reply);
  });
  app.setErrorHandler((error, req, reply) => {
    if (!(error instanceof SettingsError || error instanceof PrivateModelUrlError)) throw error;
    return reply.code(error.status).send({ error: { code: error.code, message: error.message }, requestId: req.id });
  });
  app.get(base, async req => ({ data: await settings!.read(), requestId: req.id }));
  app.post(channels, { schema: { body: modelChannelSchema } }, async (req, reply) =>
    reply.code(201).send({ data: await settings!.saveChannel(req.body), requestId: req.id }));
  app.put(channels + "/:channelId", { schema: { params, body: modelChannelSchema } }, async req =>
    ({ data: await settings!.saveChannel(req.body, req.params.channelId), requestId: req.id }));
  app.delete(channels + "/:channelId", { schema: { params } }, async req =>
    ({ data: await settings!.deleteChannel(req.params.channelId), requestId: req.id }));
  app.post(base + "/models", { schema: { body: modelDiscoverySchema } }, async req =>
    ({ data: await settings!.discoverModels(req.body), requestId: req.id }));
  app.patch(base + "/preferences", { schema: { body: modelPreferencesSchema } }, async req =>
    ({ data: await settings!.updatePreferences(req.body), requestId: req.id }));
};
