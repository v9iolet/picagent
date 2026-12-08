import assert from "node:assert/strict";
import test from "node:test";
import { createModelChannelNetwork } from "../server/providers/model-channel-network.js";

test("仅小写 true 放行内网，放行仍禁止自动重定向", async () => {
  const old = process.env.MODEL_ALLOW_PRIVATE_BASE_URL;
  const network = createModelChannelNetwork();
  try {
    for (const raw of [undefined, "", "false", "1", "TRUE", " true "]) {
      if (raw === undefined) delete process.env.MODEL_ALLOW_PRIVATE_BASE_URL;
      else process.env.MODEL_ALLOW_PRIVATE_BASE_URL = raw;
      await assert.rejects(network.validate("http://127.0.0.1"), { code: "PRIVATE_MODEL_CHANNEL_URL_FORBIDDEN" });
    }
    process.env.MODEL_ALLOW_PRIVATE_BASE_URL = "true";
    await network.validate("http://127.0.0.1");
    const response = await network.fetch("http://127.0.0.1", { redirect: "follow" }, async (_url, options) => {
      assert.equal(options?.redirect, "error");
      return new Response(null, { status: 204 });
    });
    assert.equal(response.status, 204);
  } finally {
    if (old === undefined) delete process.env.MODEL_ALLOW_PRIVATE_BASE_URL;
    else process.env.MODEL_ALLOW_PRIVATE_BASE_URL = old;
  }
});

test("保存时域名指向公网，连接前重新解析并拒绝已变为私网的 DNS 应答", async () => {
  let reads = 0;
  const network = createModelChannelNetwork({ allowPrivateBaseUrl: false,
    lookup: async () => [{ address: ++reads === 1 ? "1.1.1.1" : "127.0.0.1", family: 4 }] });
  const url = "https://model.test/v1/models";
  await network.validate(url);
  await assert.rejects(network.fetch(url, {}), { code: "PRIVATE_MODEL_CHANNEL_URL_FORBIDDEN" });
  assert.equal(reads, 2);
});
