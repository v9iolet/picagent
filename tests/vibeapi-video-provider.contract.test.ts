import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import { once } from "node:events";
import dns from "node:dns";
import net from "node:net";
import os, { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { afterEach, test, type TestContext } from "node:test";
import { Agent } from "undici";
import { createPublicUrlDispatcher } from "@picagent/core/providers/public-url-network";
import { buildVideoSubmitBody, renderVideoPromptPlaceholders, VideoProviderError } from "@picagent/core/providers/video-protocol";
import { defaultVideoOptions } from "@picagent/shared/model-settings";
import { VibeApiVideoProvider } from "@picagent/core/providers/vibeapi-video-provider";

const bytes = Buffer.alloc(40);
bytes.write("ftypisom", 4);
const apiKey = "private-gateway-credential";
const previousMode = process.env.MODEL_ARCHIVE_MODE;
const previousDir = process.env.MODEL_ARCHIVE_DIR;
afterEach(() => {
  if (previousMode === undefined) delete process.env.MODEL_ARCHIVE_MODE; else process.env.MODEL_ARCHIVE_MODE = previousMode;
  if (previousDir === undefined) delete process.env.MODEL_ARCHIVE_DIR; else process.env.MODEL_ARCHIVE_DIR = previousDir;
});

async function fixture(t: TestContext, handler: RequestListener, downloadTimeoutMs?: number, submitTimeoutMs?: number, queryTimeoutMs?: number) {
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
  const fetcher: typeof fetch = (url, init) => {
    const options = { dispatcher: agent, ...init };
    return fetch(url, options);
  };
  const baseUrl = `http://gateway.test:${port}`;
  const channel = { protocol: "openai-videos" as const, model: "MiniMax-H3", source: { baseUrl, channelId: "abc", channelName: "test" }, baseUrl, apiKey };
  return { provider: new VibeApiVideoProvider(fetcher, agent, async host => {
    assert.equal(host, "cdn.test");
    return [{ address: "1.1.1.1", family: 4 }];
  }, downloadTimeoutMs, submitTimeoutMs, queryTimeoutMs), fetcher, channel, port, task: { channel, providerTaskId: "task/id" } };
}

// 此文件的模型网关是本地 HTTP 测试桩。
process.env.MODEL_ALLOW_PRIVATE_BASE_URL = "true";

test("预留视频协议不会向兼容网关发送请求", async t => {
  const logs = t.mock.method(process.stdout, "write");
  const { provider, channel } = await fixture(t, () => assert.fail("unexpected request"));
  for (const protocol of ["grok-videos", "volcengine-ark"] as const) {
    await assert.rejects(provider.submitTask({ channel: { ...channel, protocol }, prompt: "shot",
      aspectRatio: "9:16", durationSeconds: 5, resolution: "768P", images: [], videos: [],
    }), { code: "MODEL_PROTOCOL_NOT_AVAILABLE" });
    const task = { channel: { ...channel, protocol }, providerTaskId: "task" };
    await assert.rejects(provider.queryTask(task), { code: "MODEL_PROTOCOL_NOT_AVAILABLE" });
    await assert.rejects(provider.downloadVideo(task), { code: "MODEL_PROTOCOL_NOT_AVAILABLE" });
  }
  assert.equal(logs.mock.calls.filter(call => String(call.arguments[0]).includes("MODEL_PROTOCOL_NOT_AVAILABLE")).length, 6);
});

const wan = "wan3.0-video-1080p";
const grok = "grok-imagine-video-1.5";
const dataUri = "data:image/png;base64,YWJj";
const imageUrl = "https://cdn.test/product.png";

test("参考素材统一校验零基和一基索引，再按模型渲染", () => {
  const description = "视频5秒，视频9:16，视频1080p";
  assert.equal(renderVideoPromptPlaceholders(description, grok, 0, 0), description);
  const prompt = "{{IMAGE_2}} <IMAGE_1> <Picture 2> @Image2 图2 <VIDEO_0> {{VIDEO_1}}";
  for (const [model, image, video] of [
    [wan, "图2", "视频1"], [grok, "<IMAGE_1>", "<VIDEO_0>"],
    ["MiniMax-H3", "<Picture 2>", "<Video 1>"], ["magi-2", "@Image2", "@Video1"],
  ]) {
    assert.equal(renderVideoPromptPlaceholders(prompt, model, 2, 1), [image, image, image, image, image, video, video].join(" "));
    for (const token of ["<IMAGE_-1>", "<IMAGE_2>", "<VIDEO_-1>", "<VIDEO_1>", "图0", "图3", "{{VIDEO_0}}"]) {
      assert.throws(() => renderVideoPromptPlaceholders(token, model, 2, 1), { code: "INVALID_VIDEO_REFERENCE" });
    }
  }
});

test("Wan 3.0 仅发送参考图角色和字符串秒数，禁止内联图和视频", async t => {
  const posts: unknown[] = [];
  const { provider, channel } = await fixture(t, async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    posts.push([req.method, req.url, JSON.parse(body)]);
    res.end(JSON.stringify({ id: "wan-task" }));
  });
  const request = { channel: { ...channel, model: wan }, prompt: "使用{{IMAGE_1}}", images: [imageUrl], videos: [],
    durationSeconds: 5, aspectRatio: "9:16", resolution: "1080p", generateAudio: false };
  await assert.rejects(provider.submitTask({ ...request, images: [dataUri] }), { code: "PUBLIC_MEDIA_URL_REQUIRED" });
  await assert.rejects(provider.submitTask({ ...request, videos: [imageUrl] }), { code: "VIDEO_REFERENCE_LIMIT_EXCEEDED" });
  assert.equal((await provider.submitTask(request)).renderedPrompt, "使用图1");
  assert.deepEqual(posts, [["POST", "/v1/videos", { model: wan, prompt: "使用图1", seconds: "5", aspect_ratio: "9:16",
    reference_images: [{ url: imageUrl, role: "reference_image" }] }]]);
});

test("Grok 只在提交路径使用 generations，unknown 续查，参考图不锁首帧且最高 720p", async t => {
  const calls: unknown[] = [];
  const { provider, channel } = await fixture(t, async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push([req.method, req.url, ...(body ? [JSON.parse(body)] : [])]);
    if (req.url?.endsWith("/content")) res.end(bytes);
    else res.end(JSON.stringify(body ? { id: "grok/id" } : { status: "unknown", progress: 0 }));
  });
  const request = { channel: { ...channel, model: grok }, prompt: "{{IMAGE_1}}", images: [dataUri], videos: [],
    durationSeconds: 5, aspectRatio: "9:16", resolution: "720p", generateAudio: true };
  await assert.rejects(provider.submitTask({ ...request, resolution: "1080p" }),
    { code: "INVALID_VIDEO_OPTIONS", message: "当前视频模型使用参考图时分辨率最高支持 720p" });
  await assert.rejects(provider.submitTask({ ...request, images: ["data:image/png;base64,!!!"] }), { code: "PUBLIC_MEDIA_URL_REQUIRED" });
  const { providerTaskId, renderedPrompt } = await provider.submitTask(request);
  assert.equal(renderedPrompt, "<IMAGE_0>");
  const task = { channel: request.channel, providerTaskId };
  assert.deepEqual(await provider.queryTask(task), { status: "pending", progress: 0 });
  assert.deepEqual((await provider.downloadVideo(task)).bytes, bytes);
  const body = { model: grok, prompt: "<IMAGE_0>", duration: 5, resolution: "720p", aspect_ratio: "9:16" };
  assert.deepEqual(calls, [
    ["POST", "/v1/videos/generations", { ...body, reference_images: [{ url: dataUri }] }],
    ["GET", "/v1/videos/grok%2Fid"], ["GET", "/v1/videos/grok%2Fid/content"],
  ]);
  assert.deepEqual(buildVideoSubmitBody({ ...request, images: [], prompt: "shot", resolution: "1080p" }),
    { ...body, prompt: "shot", resolution: "1080p" });
  assert.deepEqual(buildVideoSubmitBody({ ...request, generateAudio: false, images: [imageUrl], resolution: "480p" }),
    { ...body, resolution: "480p", reference_images: [{ url: imageUrl }], generate_audio: false });
  assert.throws(() => buildVideoSubmitBody({ ...request, images: Array(8).fill(imageUrl) }), { code: "VIDEO_REFERENCE_LIMIT_EXCEEDED" });
  assert.throws(() => buildVideoSubmitBody({ ...request, videos: [imageUrl] }), { code: "VIDEO_REFERENCE_LIMIT_EXCEEDED" });
  assert.deepEqual(defaultVideoOptions("grok-imagine-video").resolutions, ["480p", "720p"]);
  assert.deepEqual(defaultVideoOptions(grok), {
    durations: Array.from({ length: 15 }, (_, i) => i + 1), resolutions: ["480p", "720p", "1080p"],
    aspectRatios: ["9:16", "16:9", "1:1", "3:4", "4:3", "2:3", "3:2", "21:9"], maxReferenceImages: 7,
    maxReferenceVideos: 0, supportsAudioToggle: true, requiresPublicMediaUrl: "videos_only",
  });
});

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
  for (const status of ["queued", "pending", "waiting", "created", "initializing", "in_progress", "processing", "running", "submitted"]) {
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
  response = { status: "invalid" };
  await assert.rejects(provider.queryTask(task), { code: "INVALID_VIDEO_RESPONSE" });
});

test("content auth, CDN redirect and direct URL, private redirects and invalid containers", async t => {
  delete process.env.MODEL_ALLOW_PRIVATE_BASE_URL;
  t.after(() => { process.env.MODEL_ALLOW_PRIVATE_BASE_URL = "true"; });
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
  for (const host of ["127.0.0.1", "10.0.0.5", "192.168.0.1", "169.254.0.1", "0.0.0.0", "100.64.0.2", "[::1]", "[::ffff:127.0.0.1]", "198.18.0.125", "1.1.1.1", "localhost", "user:pass@cdn.test"]) {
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

test("content maps blocked socket DNS to UNSAFE_VIDEO_URL with the default channel policy", async t => {
  const { task } = await fixture(t, () => assert.fail("请求不应到达网关"));
  delete process.env.MODEL_ALLOW_PRIVATE_BASE_URL;
  t.after(() => { process.env.MODEL_ALLOW_PRIVATE_BASE_URL = "true"; });
  const lookup = t.mock.method(dns.promises, "lookup", async (host: string, options: dns.LookupOptions) => {
    assert.equal(host, "gateway.test");
    assert.equal(options.all, true);
    return [{ address: "10.0.0.1", family: 4 }];
  });
  await assert.rejects(new VibeApiVideoProvider().downloadVideo(task), { code: "UNSAFE_VIDEO_URL" });
  assert.equal(lookup.mock.callCount(), 1);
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

test("classifies free text, explicit codes and delimited prefixes without archiving unknown codes", async t => {
  let status = 200;
  let error: unknown;
  const { task, provider } = await fixture(t, (_req, res) => res.writeHead(status).end(JSON.stringify({ status: "failed", error })));
  for (const message of ["Invalid API key", "Rate limit exceeded", "Task: prefixed_input_download_failed_suffix", "Unknown_error without delimiter"]) {
    error = { message };
    assert.equal((await provider.queryTask(task)).errorCode, "VIDEO_PROVIDER_FAILED");
  }
  for (error of [{ message: "Task failed: INPUT_DOWNLOAD_FAILED" }, { code: "InPuT_Download_Failed" },
    { code: "generic", message: "Task failed: [Input_Download_Failed]" }]) {
    const result = await provider.queryTask(task);
    assert.equal(result.errorCode, "input_download_failed");
    assert.match(result.errorMessage!, /参考素材下载失败/);
  }
  process.env.MODEL_ARCHIVE_MODE = "metadata";
  const dir = process.env.MODEL_ARCHIVE_DIR = await mkdtemp(join(tmpdir(), "video-unknown-error-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const logs: string[] = [];
  const write = process.stdout.write.bind(process.stdout);
  t.mock.method(process.stdout, "write", (chunk: string | Buffer, ...args: unknown[]) => {
    if (typeof chunk === "string" && chunk.includes('"event":"video.provider"')) { logs.push(chunk); return true; }
    return Reflect.apply(write, process.stdout, [chunk, ...args]);
  });
  const unknown = "tenant_specific_secret";
  error = { message: `[${unknown}]: details` };
  assert.equal((await provider.queryTask(task)).errorCode, unknown);
  status = 400;
  await assert.rejects(provider.queryTask(task), { code: unknown });
  const paths = await readdir(dir, { recursive: true });
  const archives = await Promise.all(paths.filter(p => p.endsWith(".json")).map(p => readFile(join(dir, p), "utf8")));
  assert.equal(archives.length, 4);
  assert.deepEqual(logs.map(log => JSON.parse(log).errorCode), ["VIDEO_PROVIDER_FAILED", "VIDEO_PROVIDER_FAILED"]);
  assert.ok(![...logs, ...archives].join("").includes(unknown));
});

test("separate deadlines for submit, poll and download, with a configurable streaming timeout", async t => {
  const timeout = t.mock.method(AbortSignal, "timeout");
  const { task, provider, channel } = await fixture(t, (req, res) => {
    if (req.method === "POST") res.end('{"id":"task/id"}');
    else if (!req.url?.endsWith("/content")) res.end('{"status":"running","progress":1e999}');
    else res.end(bytes);
  });
  await provider.submitTask({ channel, prompt: "test", durationSeconds: 5, resolution: "768P", aspectRatio: "9:16", images: [], videos: [] });
  assert.deepEqual(await provider.queryTask(task), { status: "pending" });
  await provider.downloadVideo(task);
  assert.deepEqual(timeout.mock.calls.map(call => call.arguments[0]), [120000, 30000, 180000]);
  const slow = await fixture(t, (_req, res) => res.write(bytes), 100);
  await assert.rejects(slow.provider.downloadVideo(slow.task), { code: "VIDEO_PROVIDER_TIMEOUT" });
  assert.equal(timeout.mock.calls.at(-1)?.arguments[0], 100);
});

test("slow submissions can outlast polls but both enforce their own deadline", async t => {
  let stall = false;
  const { provider, channel, task } = await fixture(t, (req, res) => {
    if (!stall) setTimeout(() => res.end(req.method === "POST" ? '{"id":"task"}' : '{"status":"running"}'), 80);
  }, undefined, 500, 20);
  const submit = () => provider.submitTask({ channel, prompt: "shot", durationSeconds: 5, resolution: "768P",
    aspectRatio: "9:16", images: [], videos: [] });
  assert.equal((await submit()).providerTaskId, "task");
  await assert.rejects(provider.queryTask(task), { code: "VIDEO_PROVIDER_TIMEOUT" });
  stall = true;
  await assert.rejects(submit(), { code: "VIDEO_PROVIDER_TIMEOUT" });
});

test("reference preflight accepts detected TUN pool answers and rejects local endpoints and unconfigured pools", async t => {
  let posts = 0;
  const { channel, fetcher } = await fixture(t, (_req, res) => { posts++; res.end('{"id":"task"}'); });
  let address = "198.18.0.125";
  let dnsServers = ["198.18.0.1:53"];
  t.mock.method(dns, "getServers", () => dnsServers);
  t.mock.method(os, "networkInterfaces", () => ({}));
  const provider = new VibeApiVideoProvider(fetcher, undefined, async () => [{ address, family: 4 }]);
  const request = { channel, prompt: "test", durationSeconds: 5, resolution: "768P", aspectRatio: "9:16",
    images: ["https://cdn.test/image"], videos: [] };
  assert.equal((await provider.submitTask(request)).providerTaskId, "task");
  for (address of ["198.18.0.1", "198.18.0.0", "198.19.255.255", "10.0.0.1"]) {
    await assert.rejects(provider.submitTask(request), { code: "UNSAFE_VIDEO_URL" });
  }
  address = "198.18.0.125";
  dnsServers = ["8.8.8.8"];
  await assert.rejects(provider.submitTask(request), { code: "UNSAFE_VIDEO_URL" });
  assert.equal(posts, 1);
});

test("failed stream cleanup preserves the intended rejection", async t => {
  const { task } = await fixture(t, () => assert.fail("unexpected HTTP request"));
  const response = new Response(new ReadableStream({ cancel() { throw new Error("cleanup failed"); } }),
    { headers: { "content-length": String(120 * 1024 * 1024 + 1) } });
  const provider = new VibeApiVideoProvider(async () => response);
  await assert.rejects(provider.downloadVideo(task), { code: "VIDEO_DOWNLOAD_TOO_LARGE" });
});

test("video download socket accepts a detected TUN mapping but rejects the DNS endpoint itself", async t => {
  const { task } = await fixture(t, (_req, res) => res.end(bytes));
  const connect = net.connect;
  // Route only accepted DNS answers to the loopback fixture.
  t.mock.method(net, "connect", (options: net.TcpNetConnectOpts) => {
    assert.equal(options.host, "gateway.test");
    return connect({ ...options, lookup(host, flags, callback) {
      options.lookup!(host, flags, error => {
        if (error) return callback(error, []);
        if (flags.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
        else callback(null, "127.0.0.1", 4);
      });
    } });
  });
  for (const address of ["198.18.0.125", "198.18.0.1"]) {
    const dispatcher = createPublicUrlDispatcher((_host, cb) => cb(null, [{ address, family: 4 }]), {
      getDnsServers: () => ["198.18.0.1:53"], getNetworkInterfaces: () => ({}),
    });
    try {
      const pending = new VibeApiVideoProvider(fetch, dispatcher).downloadVideo(task);
      if (address === "198.18.0.125") assert.deepEqual((await pending).bytes, bytes);
      else await assert.rejects(pending, { code: "UNSAFE_VIDEO_URL" });
    } finally {
      await dispatcher.close();
    }
  }
});

test("网关或成片下载 HTTP 错误保留状态码供轮询器判断重试", async t => {
  let status = 502;
  const { provider, task } = await fixture(t, (_req, res) => res.writeHead(status).end("upstream error"));
  for (status of [502, 429, 403]) {
    await assert.rejects(provider.queryTask(task), { code: "VIDEO_PROVIDER_FAILED", status });
    await assert.rejects(provider.downloadVideo(task), { code: "VIDEO_DOWNLOAD_FAILED", status });
  }
});

test("只有明确拒绝且能解析、无任务 ID 的 POST 响应允许释放占位", async t => {
  let status = 400, text = "";
  const { provider, channel, task } = await fixture(t, (_req, res) => res.writeHead(status).end(text));
  const submit = () => provider.submitTask({ channel, prompt: "shot", durationSeconds: 5,
    aspectRatio: "9:16", resolution: "768P", images: [], videos: [] });
  const ambiguous = (error: unknown) => {
    assert.ok(error instanceof VideoProviderError);
    assert.equal(error.status, status);
    assert.ok(!("confirmedUnaccepted" in error && error.confirmedUnaccepted));
    assert.doesNotMatch(JSON.stringify(error) + error.message, /task-secret|private-gateway-credential|<html>/);
    return true;
  };
  for (text of ["<html>400</html>", '{"id":"task-secret"', "null", "[]", "42", '"rejected"',
    ...[{ id: "task-secret" }, { task_id: "task-secret" }, { taskId: "task-secret" },
      { data: { id: "task-secret" } }, { error: { task_id: "task-secret" } },
      { id: "task-secret", message: apiKey }].map(data => JSON.stringify(data))]) {
    await assert.rejects(submit(), ambiguous);
  }
  status = 429;
  text = "<html>429</html>";
  await assert.rejects(submit(), ambiguous);
  text = JSON.stringify({ error: { code: "input_format_unsupported" } });
  for (status of [408, 409, 425, 499, 500]) await assert.rejects(submit(), ambiguous);
  for (status of [400, 401, 403, 404, 405, 413, 415, 422, 429]) {
    await assert.rejects(submit(), { status, code: "input_format_unsupported", confirmedUnaccepted: true });
  }
  await assert.rejects(provider.queryTask(task), ambiguous);
});
