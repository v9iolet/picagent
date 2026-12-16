import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import test, { type TestContext } from "node:test";
import { createModelChannelNetwork } from "@picagent/core/providers/model-channel-network";
import type { LocalNetwork } from "@picagent/core/providers/public-url-network";

const tunDns = () => ["198.18.0.2:53"];
const publicDns = () => ["8.8.8.8"];
const tunInterfaces = () => ({ utun6: [{
  address: "198.18.0.1", family: "IPv4" as const, internal: false, cidr: "198.18.0.1/15", mac: "", netmask: "255.254.0.0",
}] });
const tunNetwork = { getDnsServers: tunDns, getNetworkInterfaces: tunInterfaces };
const forbidden = { code: "PRIVATE_MODEL_CHANNEL_URL_FORBIDDEN", status: 400 };

async function modelServer(context: TestContext) {
  const server = http.createServer((_request, response) => response.writeHead(204, { connection: "close" }).end());
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const { port } = server.address() as net.AddressInfo;
  const accepted: string[] = [];
  const connect = net.connect;
  context.mock.method(net, "connect", (options: net.TcpNetConnectOpts) => {
    const lookup = options.lookup;
    assert.ok(lookup);
    return connect({ ...options, lookup(host, flags, callback) {
      lookup(host, flags, (error, result) => {
        if (error) return callback(error, []);
        accepted.push(...(Array.isArray(result) ? result.map(row => row.address) : [result]));
        if (flags.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
        else callback(null, "127.0.0.1", 4);
      });
    } });
  });
  return { url: `http://model.test:${port}/v1`, accepted };
}

test("本机有 TUN DNS 或网卡时，保存渠道和实际连接均允许公网域名的 Fake-IP", async context => {
  const { url, accepted } = await modelServer(context);
  for (const [address, network] of [
    ["198.18.0.18", { getDnsServers: tunDns, getNetworkInterfaces: () => ({}) }],
    ["198.19.0.18", { getDnsServers: publicDns, getNetworkInterfaces: tunInterfaces }],
  ] as const) {
    const channel = createModelChannelNetwork({ allowPrivateBaseUrl: false, network,
      lookup: async () => [{ address, family: 4 }] });
    await channel.validate(url);
    assert.equal((await channel.fetch(url, {})).status, 204);
    assert.equal(accepted.pop(), address);
  }
});

test("TUN 同时返回 IPv4 与 IPv4-translated IPv6 形式的 Fake-IP 时允许，嵌入本机或边界地址时拒绝", async () => {
  const lookupOf = (rows: { address: string; family: number }[]) =>
    createModelChannelNetwork({ allowPrivateBaseUrl: false, network: tunNetwork, lookup: async () => rows });
  await lookupOf([{ address: "198.18.0.48", family: 4 }, { address: "::ffff:0:c612:30", family: 6 }]).validate("https://www.vibeapi.cn/v1");
  for (const embedded of ["::ffff:0:c612:1", "::ffff:0:c612:0", "::ffff:0:a00:1", "::1:ffff:0:c612:30"]) {
    await assert.rejects(lookupOf([{ address: "198.18.0.48", family: 4 }, { address: embedded, family: 6 }]).validate("https://www.vibeapi.cn/v1"), forbidden, embedded);
  }
});

test("TUN 环境下拒绝 Fake-IP 字面量和本地域名，连接时也复检本地域名", async context => {
  const { url } = await modelServer(context);
  const channel = createModelChannelNetwork({ allowPrivateBaseUrl: false, network: tunNetwork,
    lookup: async () => assert.fail("不应解析 DNS") });
  for (const host of ["198.18.0.18", "localhost", "gateway.local", "GATEWAY.INTERNAL.."]) {
    const target = `https://${host}/v1`;
    await assert.rejects(channel.validate(target), forbidden, target);
    await assert.rejects(channel.fetch(target, {}, async () => assert.fail("不应发出请求")), forbidden, target);
  }
  await assert.rejects(channel.fetch(url, {}, async (_url, init) =>
    fetch(url.replace("model.test", "GATEWAY.INTERNAL.."), init)), forbidden);
});

test("保存渠道和实际连接均拒绝未确认的 Fake-IP、本机地址、私网及混合应答", async context => {
  const { url, accepted } = await modelServer(context);
  async function rejectAnswers(network: LocalNetwork, addresses: string[]) {
    const channel = createModelChannelNetwork({ allowPrivateBaseUrl: false, network,
      lookup: async () => addresses.map(address => ({ address, family: net.isIP(address) })) });
    await assert.rejects(channel.validate(url), forbidden, addresses.join(", "));
    await assert.rejects(channel.fetch(url, {}), forbidden, addresses.join(", "));
  }
  await rejectAnswers({ getDnsServers: publicDns, getNetworkInterfaces: () => ({}) }, ["198.18.0.18"]);
  for (const address of ["198.18.0.1", "198.18.0.2", "198.18.0.0", "198.19.255.255", "127.0.0.1", "10.0.0.1",
    "172.16.0.1", "192.168.0.1", "169.254.169.254", "100.64.0.1", "::1", "::ffff:127.0.0.1", "fe80::1", "fc00::1"]) {
    await rejectAnswers(tunNetwork, [address]);
  }
  await rejectAnswers(tunNetwork, ["198.18.0.18", "127.0.0.1"]);
  await rejectAnswers(tunNetwork, []);
  await rejectAnswers({ getDnsServers: tunDns, getNetworkInterfaces: () => { throw new Error("网卡读取失败"); } }, ["198.18.0.18"]);
  assert.deepEqual(accepted, []);
});

test("保存时允许的 Fake-IP 在连接时变成环回或本机 TUN 地址，拒绝请求", async context => {
  const { url, accepted } = await modelServer(context);
  for (const rebound of ["127.0.0.1", "198.18.0.1"]) {
    let reads = 0;
    const channel = createModelChannelNetwork({ allowPrivateBaseUrl: false, network: tunNetwork,
      lookup: async () => [{ address: ++reads === 1 ? "198.18.0.18" : rebound, family: 4 }] });
    await channel.validate(url);
    await assert.rejects(channel.fetch(url, {}), forbidden, rebound);
    assert.equal(reads, 2);
  }
  assert.deepEqual(accepted, []);
});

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

test("非 HTTP(S) 地址始终被拒绝，多余末尾点不影响本地主机识别", async () => {
  for (const allowPrivateBaseUrl of [false, true]) {
    const network = createModelChannelNetwork({ allowPrivateBaseUrl, lookup: async () => assert.fail("不应解析 DNS") });
    await assert.rejects(network.validate("file:///tmp/test"), /HTTP/);
    await assert.rejects(network.fetch("ftp://gateway.test", {}, async () => assert.fail("不应发出请求")), /HTTP/);
    if (!allowPrivateBaseUrl) {
      await assert.rejects(network.validate("http://LOCALHOST.."), { code: "PRIVATE_MODEL_CHANNEL_URL_FORBIDDEN", status: 400 });
    }
  }
});
