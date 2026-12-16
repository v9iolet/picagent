import { requireAuthenticatedActor } from "./auth/request-actor.js";
import { modelChannelNetwork, PrivateModelUrlError } from "./providers/model-channel-network.js";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import {
  capabilityLabels, inferModelProtocol, isModelProtocolFor, MODEL_CAPABILITIES, modelProtocols, resolveModelSpec,
  type ChannelModel, type ModelCapability, type ModelChannelInput, type ModelChannelSnapshot, type ModelPreferences, type ModelSettingsView,
} from "@picagent/shared/model-settings";
import { modelChannelSchema, type ModelDiscovery } from "@picagent/shared/model-settings-schemas";
import { resourceErrorMessages } from "@picagent/shared/resource-errors";
import { validationError } from "@picagent/shared/validation";
import { parseProviderJson } from "./providers/provider-json.js";

interface StoredChannel extends ModelChannelInput { id: string }

export interface ModelSettingsState {
  channels: StoredChannel[];
  preferences: ModelPreferences;
}

type StoredModel = (ChannelModel | { id: string; capabilities: readonly ModelCapability[] }) & {
  imageOptions?: unknown;
  videoOptions?: unknown;
};

/** 仅用于仓储读取；旧版渠道固定的 openai-compatible 字段不参与请求分派。 */
export interface PersistedModelSettingsState {
  channels: (Omit<StoredChannel, "models"> & { protocol?: string; models: StoredModel[] })[];
  preferences: Partial<ModelPreferences>;
}

/** 只在读取 JSON 和进入写事务时转换；不回写、不复制旧规格或渠道级协议。 */
export function normalizeModelSettingsState(state: PersistedModelSettingsState): ModelSettingsState {
  const channels = state.channels.map(({ id, name, apiKey, baseUrl, models }) => {
    const rows: ChannelModel[] = [];
    for (const model of models) {
      if ("capabilities" in model) {
        for (const capability of new Set(model.capabilities)) {
          const protocol = capability === "vision" ? "openai-chat" : inferModelProtocol(model.id, capability, baseUrl);
          rows.push({ id: model.id, capability, protocol });
        }
      } else {
        rows.push({ id: model.id, capability: model.capability, protocol: model.protocol });
      }
    }
    return { id, name, apiKey, baseUrl, models: rows };
  });
  return { channels, preferences: { ...emptySettings().preferences, ...state.preferences } };
}

interface SettingsRepository {
  read(): Promise<ModelSettingsState>;
  update(change: (state: ModelSettingsState) => ModelSettingsState): Promise<ModelSettingsState>;
}

export class SettingsError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

export function providerBaseUrl(baseUrl: string) {
  const url = new URL(baseUrl);
  if (url.pathname === "/") url.pathname = "/v1";
  return url.href;
}

function resolveApiKey(input: unknown, baseUrl: string, previous?: StoredChannel) {
  const submitted = typeof input === "string" ? input.trim() : "";
  if (submitted && !/^[!-~]+$/.test(submitted)) throw new SettingsError("INVALID_MODEL_CHANNEL_KEY", "API Key 格式无效");
  const apiKey = submitted || (previous?.baseUrl === baseUrl ? previous.apiKey : "");
  if (!apiKey) throw new SettingsError("MODEL_CHANNEL_KEY_REQUIRED", "新增渠道或变更接口地址时，请填写 API Key");
  return apiKey;
}

function assertReferences(state: ModelSettingsState, status: 400 | 409) {
  for (const capability of MODEL_CAPABILITIES) {
    const ref = state.preferences[capability];
    if (!ref) continue;
    const channel = state.channels.find((item) => item.id === ref.channelId);
    if (!channel?.models.some((model) => model.id === ref.modelId && model.capability === capability)) {
      const label = capabilityLabels[capability];
      throw new SettingsError("INVALID_DEFAULT_MODEL", status === 409
        ? `请先在偏好设置中切换或清除默认${label}模型`
        : `请选择支持${label}能力的渠道模型`, status);
    }
  }
}

function view(state: ModelSettingsState): ModelSettingsView {
  return {
    channels: state.channels.map(({ apiKey, ...channel }) => ({ ...channel, hasApiKey: Boolean(apiKey) })),
    preferences: { ...state.preferences, video: state.preferences.video ?? null },
  };
}

async function readModelList(response: Response) {
  const limit = 4 * 1024 * 1024;
  const tooLarge = () => new SettingsError("MODEL_LIST_TOO_LARGE", "上游模型列表超过 4 MiB，请手动添加模型", 502);
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > limit) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, bytes).toString("utf8");
}

export class ModelSettings {
  constructor(private readonly repository: SettingsRepository, private readonly network = modelChannelNetwork) {}

  /** 按 ID 和能力定位唯一一行；适配器应直接使用返回的协议和规格。 */
  async resolve<Capability extends ModelCapability>(capability: Capability, reference?: { channelId: string; modelId: string }) {
    const state = await this.repository.read();
    const ref = reference ?? state.preferences[capability];
    const channel = state.channels.find((item) => item.id === ref?.channelId);
    if (!ref || !channel?.apiKey) return null;
    const model = channel.models.find(item => item.id === ref.modelId && item.capability === capability);
    if (!model) return null;
    const { protocol } = model;
    if (!isModelProtocolFor(protocol, capability) || modelProtocols[protocol].reserved) {
      throw new SettingsError("MODEL_PROTOCOL_NOT_AVAILABLE", resourceErrorMessages.MODEL_PROTOCOL_NOT_AVAILABLE);
    }
    const source: ModelChannelSnapshot = { channelId: channel.id, channelName: channel.name, baseUrl: channel.baseUrl };
    return { model: model.id, protocol, apiKey: channel.apiKey, baseUrl: providerBaseUrl(channel.baseUrl), source,
      ...resolveModelSpec(model.id, capability, protocol),
    };
  }

  async read() {
    return view(await this.repository.read());
  }

  async discoverModels(body: ModelDiscovery) {
    const { baseUrl } = body;
    const previous = typeof body.channelId === "string"
      ? (await this.repository.read()).channels.find(({ id }) => id === body.channelId)
      : undefined;
    if (body.channelId !== undefined && !previous) throw new SettingsError("MODEL_CHANNEL_NOT_FOUND", "渠道不存在", 404);
    const apiKey = resolveApiKey(body.apiKey, baseUrl, previous);
    const signal = AbortSignal.timeout(15_000);
    const unavailable = new SettingsError("MODEL_LIST_UNAVAILABLE", "无法拉取模型列表，请检查接口地址或手动添加模型", 502);
    const invalid = new SettingsError("INVALID_MODEL_LIST", "上游返回的模型列表格式无效，请手动添加模型", 502);
    try {
      const response = await this.network.fetch(`${providerBaseUrl(baseUrl).replace(/\/+$/, "")}/models`, {
        headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" },
        redirect: "error",
        signal,
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        if (response.status === 401 || response.status === 403) {
          throw new SettingsError("MODEL_LIST_AUTH_FAILED", "上游拒绝访问模型列表，请检查 API Key 或手动添加模型", 502);
        }
        if (response.status === 404 || response.status === 405) {
          throw new SettingsError("MODEL_LIST_UNSUPPORTED", "上游未提供模型列表，请检查接口地址或手动添加模型", 502);
        }
        throw unavailable;
      }
      const text = await readModelList(response);
      let payload: { data?: unknown } | null;
      try { payload = parseProviderJson(text, apiKey, invalid.code) as typeof payload; }
      catch { throw invalid; }
      if (!Array.isArray(payload?.data)) throw invalid;
      const ids = new Set<string>();
      for (const model of payload.data) {
        if (typeof model?.id === "string" && model.id.trim()) ids.add(model.id.trim());
      }
      if (payload.data.length && !ids.size) throw invalid;
      return { modelIds: [...ids] };
    } catch (error) {
      if (error instanceof SettingsError || error instanceof PrivateModelUrlError) throw error;
      if (signal.aborted) throw new SettingsError("MODEL_LIST_TIMEOUT", "拉取模型列表超时，请重试或手动添加模型", 504);
      throw unavailable;
    }
  }

  async updatePreferences(patch: Partial<ModelPreferences>) {
    return view(await this.repository.update(state => {
      state.preferences.video ??= null;
      for (const capability of MODEL_CAPABILITIES) {
        const value = patch[capability];
        if (value !== undefined) state.preferences[capability] = value;
      }
      assertReferences(state, 400);
      return state;
    }));
  }

  async saveChannel(submitted: ModelChannelInput, channelId?: string) {
    const result = modelChannelSchema.safeParse(submitted);
    if (!result.success) {
      const { code, message } = validationError(result.error, "INVALID_MODEL_SETTINGS");
      throw new SettingsError(code, message);
    }
    return this.changeChannel(result.data, channelId);
  }

  async deleteChannel(channelId: string) {
    return this.changeChannel(null, channelId);
  }

  private async changeChannel(submitted: ModelChannelInput | null, channelId?: string) {
    if (submitted) {
      try { await this.network.validate(submitted.baseUrl); }
      catch (error) {
        if (error instanceof PrivateModelUrlError) throw error;
        throw new SettingsError("MODEL_CHANNEL_DNS_UNAVAILABLE", "模型渠道域名解析失败，请检查接口地址", 502);
      }
    }
    return view(await this.repository.update((state) => {
      const index = state.channels.findIndex((channel) => channel.id === channelId);
      const previous = state.channels[index];
      if (channelId !== undefined && !previous) throw new SettingsError("MODEL_CHANNEL_NOT_FOUND", "渠道不存在", 404);
      if (submitted) {
        const apiKey = resolveApiKey(submitted.apiKey, submitted.baseUrl, previous);
        const channel = { ...submitted, id: previous?.id ?? randomUUID(), apiKey };
        if (!previous) state.channels.push(channel);
        else state.channels[index] = channel;
      } else state.channels.splice(index, 1);
      assertReferences(state, 409);
      return state;
    }));
  }
}

function settingsOwner() {
  const actor = requireAuthenticatedActor();
  return actor.kind === "user" ? actor.userId : null;
}

function emptySettings(): ModelSettingsState {
  return { channels: [], preferences: { image: null, vision: null, video: null } };
}

export class MemoryModelSettingsRepository implements SettingsRepository {
  private readonly states = new Map<string | null, PersistedModelSettingsState>();
  constructor(offlineState?: PersistedModelSettingsState) {
    if (offlineState) this.states.set(null, structuredClone(offlineState));
  }
  async read() { return normalizeModelSettingsState(structuredClone(this.states.get(settingsOwner()) ?? emptySettings())); }
  async update(change: (state: ModelSettingsState) => ModelSettingsState) {
    const owner = settingsOwner();
    const state = change(normalizeModelSettingsState(structuredClone(this.states.get(owner) ?? emptySettings())));
    this.states.set(owner, structuredClone(state));
    return state;
  }
}

export class PostgresModelSettingsRepository implements SettingsRepository {
  constructor(private readonly pool: Pool) {}

  async read() {
    const owner = settingsOwner();
    const result = owner
      ? await this.pool.query<{ state: PersistedModelSettingsState }>("SELECT state FROM suite_workbench.user_model_settings WHERE user_id=$1", [owner])
      : await this.pool.query<{ state: PersistedModelSettingsState }>("SELECT state FROM suite_workbench.model_settings WHERE singleton");
    return normalizeModelSettingsState(result.rows[0]?.state ?? emptySettings());
  }

  async update(change: (state: ModelSettingsState) => ModelSettingsState) {
    const owner = settingsOwner();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // RETURNING reads the current state while holding the inserted or conflicting row's lock.
      const result = owner
        ? await client.query<{ state: PersistedModelSettingsState }>(
          `INSERT INTO suite_workbench.user_model_settings (user_id,state) VALUES ($1,$2)
           ON CONFLICT (user_id) DO UPDATE SET user_id=excluded.user_id RETURNING state`, [owner, emptySettings()])
        : await client.query<{ state: PersistedModelSettingsState }>("SELECT state FROM suite_workbench.model_settings WHERE singleton FOR UPDATE");
      const state = change(normalizeModelSettingsState(result.rows[0].state));
      if (owner) await client.query("UPDATE suite_workbench.user_model_settings SET state=$2, updated_at=now() WHERE user_id=$1", [owner,state]);
      else await client.query("UPDATE suite_workbench.model_settings SET state=$1 WHERE singleton", [JSON.stringify(state)]);
      await client.query("COMMIT");
      return state;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
