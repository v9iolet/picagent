/** Read-only by default. Pass --execute to submit one text-to-video task. */
import { runWithRequestActor } from "@picagent/core/auth/request-actor";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";
import { Pool } from "pg";
import { defaultVideoOptions } from "@picagent/shared/model-settings";
import { loadServerConfig } from "@picagent/core/config";
import { ModelSettings, PostgresModelSettingsRepository } from "@picagent/core/model-settings";
import { VibeApiVideoProvider } from "@picagent/core/providers/vibeapi-video-provider";

async function probe() {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean" }, execute: { type: "boolean" } } });
  if (values.execute && values["dry-run"]) throw new Error("请选择一种探针模式");
  const config = loadServerConfig();
  const pool = new Pool({
    ...config.postgres,
    max: 1,
    connectionTimeoutMillis: 5000,
    options: "-c default_transaction_read_only=on",
  });
  try {
    const channel = await runWithRequestActor({ kind: "offline_test" }, () => new ModelSettings(new PostgresModelSettingsRepository(pool)).resolve("video"));
    const videoOptions = channel ? (channel.videoOptions ?? defaultVideoOptions(channel.model)) : null;
    const summary = JSON.stringify({
      mode: values.execute ? "execute" : "dry-run",
      channelName: channel?.source.channelName ?? null,
      model: channel?.model ?? null,
      videoOptions,
      publicMediaStorageEnabled: Boolean(config.minio.publicEndpoint),
    });
    console.log(channel?.apiKey ? summary.replaceAll(channel.apiKey, "[redacted]") : summary);
    if (!values.execute) return;
    if (!channel || !videoOptions) throw new Error("请先配置默认视频模型");
    const provider = new VibeApiVideoProvider();
    const durations = videoOptions.durations.filter((n) => !/^minimax-h3/i.test(channel.model) || n <= 15);
    if (!durations.length) throw new Error("当前视频模型未配置可用时长");
    const task = await provider.submitTask({
      channel,
      prompt: "A blue paper circle turning on a plain white background.",
      durationSeconds: Math.min(...durations),
      aspectRatio: videoOptions.aspectRatios[0],
      resolution: videoOptions.resolutions[0],
      images: [],
      videos: [],
    });
    const signal = AbortSignal.timeout(20 * 60_000);
    while (true) {
      await wait(12_000, undefined, { signal });
      const result = await provider.queryTask({ channel, providerTaskId: task.providerTaskId, signal });
      console.log(result.status);
      if (result.status === "completed") return;
      if (result.status === "failed") throw new Error("渲染失败");
    }
  } finally {
    await pool.end();
  }
}

probe().catch(() => {
  console.error("探针失败，请检查参数、模型设置和本地服务连接。");
  process.exitCode = 1;
});
