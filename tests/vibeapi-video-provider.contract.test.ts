import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { afterEach, test, type TestContext } from "node:test";
import { Agent } from "undici";
import { createPublicUrlDispatcher } from "../server/providers/public-url-network.js";
import { VibeApiVideoProvider } from "../server/providers/vibeapi-video-provider.js";

const bytes = Buffer.alloc(40);
bytes.write("ftypisom", 4);
const apiKey = "private-gateway-credential";
const previousMode = process.env.MODEL_ARCHIVE_MODE;
const previousDir = process.env.MODEL_ARCHIVE_DIR;
afterEach(() => {
  if (previousMode === undefined) delete process.env.MODEL_ARCHIVE_MODE; else process.env.MODEL_ARCHIVE_MODE = previousMode;
  if (previousDir === undefined) delete process.env.MODEL_ARCHIVE_DIR; else process.env.MODEL_ARCHIVE_DIR = previousDir;
});

async function fixture(t: TestContext, handler: RequestListener) {
  process.env.MODEL_ARCHIVE_MODE = "off";
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as { port: number }).port;
  // Only these two test hosts can reach the loopback mock. No external DNS or network access.
  const agent = new Agent({ connect: { lookup(host, options, cb) {
    assert.ok(["gateway.test", "cdn.test"].includes(host));
    if (options.all) cb(null, [{ address: "127.0.0.1", family: 4 }]); else cb(null, "127.0.0.1", 4);
  } } });
  t.after(async () => { await agent.destroy(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const fetcher: typeof fetch = (url, init) => fetch(url, { dispatcher: agent, ...init });
  const baseUrl = `http://gateway.test:${port}`;
  const channel = { model: "MiniMax-H3", source: { baseUrl, channelId: "abc", channelName: "test" }, baseUrl, apiKey };
  return { provider: new VibeApiVideoProvider(fetcher, agent, async host => {
    assert.equal(host, "cdn.test");
    return [{ address: "1.1.1.1", family: 4 }];
  }), channel, port, task: { channel, providerTaskId: "task/id" } };
}

test("submit and poll using the gateway wire protocol, normalize all states and failures", async t => {
  let response: unknown = { id: "task/id", status: "queued" };
  let count = 0;
  const { provider, channel, task } = await fixture(t, async (req, res) => {
    assert.equal(req.headers.authorization, "Bearer " + apiKey);
    if (!count++) {
      assert.equal(req.method, "POST");
      assert.equal(req.url, "/v1/videos");
      let body = "";
      for await (const chunk of req) body += chunk;
      assert.deepEqual(JSON.parse(body), { model: "MiniMax-H3", prompt: "shot", aspect_ratio: "9:16", seconds: "5" });
    } else {
      assert.equal(req.method, "GET");
      assert.equal(req.url, "/v1/videos/task%2Fid");
    }
    res.end(JSON.stringify(response));
  });
  assert.deepEqual(await provider.submitTask({ channel, prompt: "shot", durationSeconds: 5, aspectRatio: "9:16", resolution: "768P", images: [], videos: [] }),
    { providerTaskId: "task/id", renderedPrompt: "shot", rawStatus: "queued" });
  for (const status of ["queued", "in_progress", "processing", "running", "submitted"]) {
    response = { status, progress: 33 };
    assert.deepEqual(await provider.queryTask(task), { status: "pending", progress: 33 });
  }
  const url = "https://cdn.test/movie?signature=private";
  for (const fields of [{ metadata: { url } }, { url }, { data: [{ url }] }]) {
    response = { status: "completed", ...fields };
    assert.deepEqual(await provider.queryTask(task), { status: "completed", downloadUrl: url });
  }
  response = { status: "succeeded" };
  assert.deepEqual(await provider.queryTask(task), { status: "completed" });
  const failures = {
    input_download_failed: "下载失败", input_security_violation: "不安全地址", input_too_large: "文件体积",
    input_format_unsupported: "格式不受支持", input_duration_out_of_range: "时长超出范围",
    input_dimensions_out_of_range: "尺寸或宽高比", input_aspect_ratio_mismatch: "尺寸或宽高比",
    content_policy_violation: "内容安全审核", content_review_required: "人工复核", fail_to_fetch_task: "服务繁忙",
  };
  for (const [code, fragment] of Object.entries(failures)) {
    for (const fields of [{ error: { code } }, { error: { message: code + ": details" } }, { failure_reason: code + ": details" }]) {
      response = { status: "failed", ...fields };
      const result = await provider.queryTask(task);
      assert.equal(result.status, "failed");
      assert.equal(result.errorCode, code);
      assert.ok(result.errorMessage?.includes(fragment));
    }
  }
  for (const status of ["cancelled", "canceled"]) {
    response = { status };
    assert.equal((await provider.queryTask(task)).status, "failed");
  }
  response = { status: "unknown" };
  await assert.rejects(provider.queryTask(task), { code: "INVALID_VIDEO_RESPONSE" });
});

test("content auth, CDN redirect and direct URL, private redirects and invalid containers", async t => {
  let location = "";
  let payload = bytes;
  const { provider, task, port } = await fixture(t, (req, res) => {
    if (req.url?.split("?")[0] === "/v1/videos/task%2Fid/content") {
      assert.equal(req.headers.authorization, "Bearer " + apiKey);
      if (location) { res.writeHead(302, { location }).end(); return; }
    } else assert.equal(req.headers.authorization, undefined);
    res.end(payload);
  });
  assert.deepEqual(await provider.downloadVideo(task), { bytes, mimeType: "video/mp4" });
  const content = task.channel.baseUrl + "/v1/videos/task%2Fid/content?token=private";
  location = `http://cdn.test:${port}/signed?token=private`;
  assert.deepEqual((await provider.downloadVideo({ ...task, downloadUrl: content })).bytes, bytes);
  payload = Buffer.from(bytes);
  payload.write("qt  ", 8);
  assert.equal((await provider.downloadVideo({ ...task, downloadUrl: location })).mimeType, "video/quicktime");
  location = content;
  await assert.rejects(provider.downloadVideo(task), { code: "VIDEO_REDIRECT_LIMIT_EXCEEDED" });
  for (const host of ["127.0.0.1", "10.0.0.5", "192.168.0.1", "169.254.0.1", "0.0.0.0", "100.64.0.2", "[::1]", "localhost", "user:pass@cdn.test"]) {
    location = `http://${host}/video`;
    await assert.rejects(provider.downloadVideo(task), { code: "UNSAFE_VIDEO_URL" });
  }
  location = "";
  for (const invalid of [Buffer.from("<html>".repeat(10)), Buffer.from(JSON.stringify({ error: "x".repeat(40) })), bytes.subarray(0, 32)]) {
    payload = invalid;
    await assert.rejects(provider.downloadVideo(task), { code: "INVALID_VIDEO_RESPONSE" });
  }
});

test("production socket DNS policy rejects mixed public and private answers", async t => {
  const dispatcher = createPublicUrlDispatcher((_host, cb) => cb(null, [
    { address: "8.8.8.8", family: 4 }, { address: "10.0.0.1", family: 4 },
  ]));
  t.after(() => dispatcher.destroy());
  const { task } = await fixture(t, () => assert.fail("private DNS answer reached socket"));
  await assert.rejects(new VibeApiVideoProvider(fetch, dispatcher).downloadVideo(task), { code: "UNSAFE_VIDEO_URL" });
});

test("chunked download aborts the connection after crossing 120 MiB", { timeout: 15000 }, async t => {
  let closed!: () => void;
  const disconnected = new Promise<void>(resolve => { closed = resolve; });
  const chunk = Buffer.alloc(1024 * 1024);
  const { provider, task } = await fixture(t, (_req, res) => {
    let sent = 0;
    function write() {
      while (sent++ < 125) if (!res.write(chunk)) { res.once("drain", write); return; }
      // Keep the stream open so only client cancellation can finish the test.
    }
    res.on("close", closed);
    write();
  });
  await assert.rejects(provider.downloadVideo(task), { code: "VIDEO_DOWNLOAD_TOO_LARGE" });
  await disconnected;
});

test("metadata and full archives and logs redact credentials, signatures and base64", async t => {
  const signature = "signed-secret-query";
  const encoded = Buffer.alloc(3000, 65).toString("base64");
  const { provider, task, channel } = await fixture(t, (req, res) => {
    if (req.method === "POST") res.end(JSON.stringify({ id: "task/id", status: "submitted" }));
    else if (req.url?.endsWith("task%2Fid")) res.end(JSON.stringify({ status: "completed", url: "/movie?token=" + signature }));
    else res.end(bytes);
  });
  const logs: string[] = [];
  const write = process.stdout.write.bind(process.stdout);
  t.mock.method(process.stdout, "write", (chunk: string | Buffer, ...args: unknown[]) => {
    if (typeof chunk === "string" && chunk.includes('"event":"video.provider"')) { logs.push(chunk); return true; }
    return Reflect.apply(write, process.stdout, [chunk, ...args]);
  });
  const temp = await mkdtemp(join(tmpdir(), "video-provider-test-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  for (const mode of ["metadata", "full"]) {
    process.env.MODEL_ARCHIVE_MODE = mode;
    const dir = process.env.MODEL_ARCHIVE_DIR = join(temp, mode);
    await provider.submitTask({ channel, prompt: `Bearer ${apiKey} {{IMAGE_1}}`, durationSeconds: 5, resolution: "768P",
      aspectRatio: "9:16", images: ["data:image/png;base64," + encoded], videos: ["https://cdn.test/v?token=" + signature] });
    const { downloadUrl } = await provider.queryTask(task);
    await provider.downloadVideo({ ...task, downloadUrl });
    const paths = await readdir(dir, { recursive: true });
    const jsons = await Promise.all(paths.filter(p => p.endsWith(".json")).map(p => readFile(join(dir, p), "utf8")));
    assert.equal(jsons.length, 6);
    const submit = jsons.map(s => JSON.parse(s)).find(doc => doc.flow === "submit");
    assert.equal(submit.request.imageCount, 1);
    assert.deepEqual(submit.request.imageByteLengths, [3000]);
    const captured = [...jsons, ...logs].join("");
    for (const secret of [apiKey, signature, encoded]) assert.ok(!captured.includes(secret));
    const media = paths.filter(p => p.endsWith(".mp4"));
    assert.equal(media.length, mode === "full" ? 1 : 0);
    if (media.length) assert.deepEqual(await readFile(join(dir, media[0])), bytes);
  }
  assert.deepEqual(logs.map(s => JSON.parse(s).flow), ["submit", "query", "download", "submit", "query", "download"]);
  for (const record of logs.map(s => JSON.parse(s))) {
    assert.ok(record.durationMs >= 0 && record.status && record.channelId && record.model);
  }
});

test("private reference DNS is rejected before POST and HTTP failures keep their business code", async t => {
  let submissions = 0;
  const { task, channel, provider } = await fixture(t, (_req, res) => {
    submissions++;
    res.writeHead(400).end(JSON.stringify({ error: { code: "input_format_unsupported" } }));
  });
  const withPrivateDns = new VibeApiVideoProvider(() => assert.fail("unexpected POST"), undefined,
    async () => [{ address: "192.168.1.1", family: 4 }]);
  await assert.rejects(withPrivateDns.submitTask({ channel, prompt: "test", durationSeconds: 5, resolution: "768P",
    aspectRatio: "9:16", images: ["https://cdn.test/image"], videos: [] }), { code: "UNSAFE_VIDEO_URL" });
  await assert.rejects(provider.queryTask(task), { code: "input_format_unsupported", message: /格式不受支持/ });
  assert.equal(submissions, 1);
});
