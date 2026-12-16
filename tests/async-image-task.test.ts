import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import test, { type TestContext } from "node:test";
import { Agent } from "undici";
import { errorMessages } from "@picagent/core/api-errors";
import { createImageUrlDispatcher, downloadImageUrl } from "@picagent/core/providers/download-image-url";
import { GptImageProvider, ImageUrlDownloadError } from "@picagent/core/providers/gpt-image-provider";
import { retryImageRequest } from "@picagent/core/queue/studio-jobs";
import type { ImageEditRequest } from "@picagent/core/types";

const credential = randomUUID();
const token = randomUUID();
const png = Buffer.from("89504e470d0a1a0a", "hex");
const request: ImageEditRequest = {
  endpoint: "/v1/images/edits", image: png, imageMimeType: "image/png", imageFilename: "ref.png",
  model: "gemini-3.1-flash-image", prompt: "保留杯子", size: "2048x3072", quality: "high", n: 1, responseFormat: "b64_json",
};

async function fixture(context: TestContext, handler: RequestListener) {
  const archive = await mkdtemp(join(tmpdir(), "image-task-"));
  const previous = process.env.MODEL_ARCHIVE_DIR;
  const previousMode = process.env.MODEL_ARCHIVE_MODE;
  process.env.MODEL_ARCHIVE_DIR = archive;
  process.env.MODEL_ARCHIVE_MODE = "full";
  const server = createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as { port: number }).port;
  const agent = new Agent({ connect: { lookup(host, options, callback) {
    assert.ok(["gateway.test", "cdn.test"].includes(host));
    if (options.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
    else callback(null, "127.0.0.1", 4);
  } } });
  const fetcher = globalThis.fetch;
  context.mock.method(globalThis, "fetch", (url: URL, init: RequestInit) => {
    assert.ok(["gateway.test", "cdn.test"].includes(url.hostname));
    assert.equal(url.port, String(port));
    return fetcher(url, { ...init, dispatcher: agent });
  });
  context.after(async () => {
    await agent.destroy();
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (previous === undefined) delete process.env.MODEL_ARCHIVE_DIR; else process.env.MODEL_ARCHIVE_DIR = previous;
    if (previousMode === undefined) delete process.env.MODEL_ARCHIVE_MODE; else process.env.MODEL_ARCHIVE_MODE = previousMode;
    await rm(archive, { recursive: true, force: true });
  });
  const base = `http://gateway.test:${port}`;
  return { base, cdn: `http://cdn.test:${port}`, archive, provider: new GptImageProvider(base, credential, "async-image-task") };
}

test("异步改图提交 data URI，按三秒间隔轮询，部分完成后匿名跟随一次公网跳转并归档图片", async context => {
  const logs = context.mock.method(process.stdout, "write");
  const calls: string[] = [];
  const times: number[] = [];
  const { provider, base, cdn, archive } = await fixture(context, async (req, res) => {
    const url = new URL(req.url!, base);
    calls.push(req.method + " " + url.pathname);
    if (calls.length <= 3) {
      times.push(Date.now());
      assert.ok(req.headers.authorization === `Bearer ${credential}`);
      assert.ok(!req.headers["x-goog-api-key"]);
      if (calls.length === 1) {
        assert.equal(req.headers["content-type"], "application/json");
        assert.deepEqual(await json(req), { model: request.model, input: {
          prompt: request.prompt, images: ["data:image/png;base64," + png.toString("base64"), "data:image/jpeg;base64,Yg=="],
          mask: "data:image/png;base64,Yw==", size: request.size, quality: "high", aspect_ratio: "2:3", image_size: "2K", n: 1,
        } });
      }
      const status = ["queued", "in_progress", "partial_completed"][calls.length - 1];
      res.end(JSON.stringify({ id: "task/id", status, ...(calls.length === 3 && {
        outputs: [`${base}/output?access=${token}`], error: { message: credential },
      }) }));
    } else {
      assert.ok(!req.headers.authorization && !req.headers["x-goog-api-key"]);
      assert.ok(url.searchParams.get("access") === token);
      if (calls.length === 4) res.writeHead(302, { location: `${cdn}/result?access=${token}` }).end();
      else res.writeHead(200, { "content-type": "image/png" }).end(png);
    }
  });
  const result = await provider.edit({ ...request, mask: Buffer.from("c"), images: [
    { bytes: png, mimeType: "image/png", filename: "a.png" }, { bytes: Buffer.from("b"), mimeType: "image/jpeg", filename: "b.jpg" },
  ] });
  assert.deepEqual(result, { bytes: png, mimeType: "image/png" });
  assert.deepEqual(calls, ["POST /v1/task/submit", "GET /v1/task/task%2Fid", "GET /v1/task/task%2Fid", "GET /output", "GET /result"]);
  assert.ok(times[1] - times[0] >= 2950 && times[2] - times[1] >= 2950);
  const files = (await readdir(archive, { recursive: true })).filter(path => path.endsWith(".json"));
  const records = (await Promise.all(files.map(file => readFile(join(archive, file), "utf8")))).join("");
  assert.ok(records.includes("async-image-task"));
  const output = records + logs.mock.calls.map(call => String(call.arguments[0])).join("");
  assert.ok(!output.includes(token) && !output.includes(credential));
});

test("异步文生图不携带旧参考图，完成、失败、限流、非法结果和下载限制均不重复提交", async context => {
  let submitted = 0;
  let downloaded = 0;
  let status = 200;
  let task: object;
  const { base, cdn } = await fixture(context, async (req, res) => {
    if (req.method === "POST") {
      submitted++;
      assert.equal(req.url, "/proxy/v1/task/submit");
      assert.deepEqual(await json(req), { model: "gpt-image-2", input: {
        prompt: request.prompt, size: "1024x1824", quality: "high", aspect_ratio: "9:16", image_size: "1K", n: 1,
      } });
      res.writeHead(status).end(JSON.stringify({ id: "task", ...task }));
    } else {
      downloaded++;
      assert.ok(!req.headers.authorization);
      if (req.url === "/private") res.writeHead(302, { location: "http://127.0.0.1/blocked" }).end();
      else if (req.url === "/large") res.writeHead(200, { "content-length": String(33 * 1024 * 1024) }).end();
      else res.end(png);
    }
  });
  const provider = new GptImageProvider(base + "/proxy/v1/", credential, "async-image-task");
  const edit = () => provider.edit({ ...request, endpoint: "/v1/images/generations", model: "gpt-image-2", size: "1K", aspectRatio: "9:16" });
  task = { status: "completed", outputs: [cdn + "/image"] };
  assert.deepEqual((await edit()).bytes, png);
  for (const path of ["/private", "/large"]) {
    task = { status: "completed", outputs: [cdn + path] };
    await assert.rejects(edit(), error => error instanceof ImageUrlDownloadError && error.message === "INVALID_PROVIDER_RESPONSE");
  }
  for (const invalid of [{ id: "..", status: "queued" }, { status: "partial_completed", outputs: [] }, { status: "unknown" }]) {
    task = invalid;
    await assert.rejects(edit(), { message: "INVALID_PROVIDER_RESPONSE" });
  }
  task = { status: "failed", error: { message: credential } };
  await assert.rejects(edit(), { message: "IMAGE_PROVIDER_FAILED" });
  status = 429;
  task = { error: { code: "too_many_pending_tasks", message: credential } };
  await assert.rejects(edit(), error => {
    assert.ok(error instanceof Error && error.message === "IMAGE_TOO_MANY_PENDING_TASKS");
    assert.match(errorMessages[error.message], /任务已满/);
    assert.equal(retryImageRequest(error, false), false);
    return true;
  });
  status = 503;
  await assert.rejects(edit(), { message: "IMAGE_PROVIDER_FAILED", httpStatus: 503 });
  assert.equal(submitted, 9);
  assert.equal(downloaded, 3);
});

test("异步提交只读取 2 KiB 错误响应，归档脱敏并保留状态码、尺寸和限流提示", async context => {
  const logs = context.mock.method(process.stdout, "write");
  let status = 400;
  const { base, archive } = await fixture(context, (req, res) => {
    req.resume();
    const code = status === 429 ? "too_many_pending_tasks" : "invalid_request";
    const message = `unsupported resolution ${credential} https://cdn.test/image?access=${token}`;
    res.writeHead(status, { "content-type": "application/json" });
    res.write(JSON.stringify({ error: { code, message, padding: "x".repeat(4096) } }));
  });
  const provider = new GptImageProvider(base, credential, "async-image-task", 1500);
  for (const [httpStatus, message] of [[400, "IMAGE_SIZE_UNSUPPORTED"], [429, "IMAGE_TOO_MANY_PENDING_TASKS"], [503, "IMAGE_PROVIDER_FAILED"]] as const) {
    status = httpStatus;
    const requestId = randomUUID();
    await assert.rejects(provider.edit({ ...request, requestId }), { message, httpStatus });
    const file = (await readdir(archive, { recursive: true })).find(name => name.includes(requestId) && name.endsWith("_response.json"));
    assert.ok(file);
    const record = await readFile(join(archive, file), "utf8");
    assert.ok(!record.includes(credential) && !record.includes(token));
    const { response } = JSON.parse(record);
    assert.equal(response.httpStatus, httpStatus);
    assert.ok(Buffer.byteLength(response.errorBody) <= 2048);
    assert.match(response.errorBody, /unsupported resolution/);
  }
  const output = logs.mock.calls.map(call => String(call.arguments[0])).join("");
  assert.ok(!output.includes(credential) && !output.includes(token));
});

test("异步下载在连接时拦截跳转域名的私网解析，且拒绝第二次 302", async context => {
  const paths: string[] = [];
  const hosts: string[] = [];
  const server = createServer((req, res) => {
    paths.push(req.url!);
    const target = req.url === "/private" ? "private.test" : req.url === "/chain" ? "cdn.test" : "third.test";
    res.writeHead(302, { location: `http://${target}:${port}/result` }).end();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as net.AddressInfo;
  const dispatcher = createImageUrlDispatcher({
    dnsLookup(host, callback) {
      hosts.push(host);
      callback(null, [{ address: host === "private.test" ? "10.0.0.1" : "8.8.8.8", family: 4 }]);
    },
  });
  context.after(async () => {
    await dispatcher.destroy();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  const connect = net.connect;
  context.mock.method(net, "connect", options => connect({
    ...options,
    lookup(host, flags, callback) {
      options.lookup(host, flags, (error: Error | null) => {
        if (error) return callback(error);
        if (flags.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
        else callback(null, "127.0.0.1", 4);
      });
    },
  }));
  const download = (path: string) => downloadImageUrl(`http://gateway.test:${port}${path}`, AbortSignal.timeout(3000), dispatcher, true);
  await assert.rejects(download("/private"), { message: "INVALID_PROVIDER_RESPONSE" });
  assert.ok(hosts.includes("private.test"));
  assert.deepEqual(paths, ["/private"]);
  await assert.rejects(download("/chain"), TypeError);
  assert.ok(hosts.includes("cdn.test") && !hosts.includes("third.test"));
  assert.deepEqual(paths, ["/private", "/chain", "/result"]);
});

test("已受理任务轮询失败或返回失败终态时，不回传上游原文或触发队列重复提交", async context => {
  const { provider } = await fixture(context, async (req, res) => {
    if (req.method === "POST") {
      const body = await json(req) as { model: string };
      res.end(JSON.stringify({ id: body.model, status: "queued" }));
      return;
    }
    if (req.url === "/v1/task/unavailable") res.writeHead(503);
    res.end(JSON.stringify({ status: "failed", error: { message: credential } }));
  });
  await Promise.all(["unavailable", "rejected"].map(model => assert.rejects(provider.edit({ ...request, model }), error => {
    assert.ok(error instanceof Error && error.message === "IMAGE_PROVIDER_FAILED");
    assert.equal(retryImageRequest(error, false), false);
    return true;
  })));
});

test("异步任务在轮询等待和结果下载中使用同一总超时", async context => {
  let submitted = 0;
  let downloads = 0;
  const { base, cdn } = await fixture(context, (req, res) => {
    if (req.method !== "POST") { downloads++; return; }
    submitted++;
    res.end(JSON.stringify({ id: "task", status: submitted === 1 ? "queued" : "completed", outputs: [cdn + "/pending"] }));
  });
  const provider = new GptImageProvider(base, credential, "async-image-task", 250);
  await assert.rejects(provider.edit(request), { message: "IMAGE_PROVIDER_TIMEOUT" });
  await assert.rejects(provider.edit(request), { message: "IMAGE_PROVIDER_TIMEOUT" });
  assert.equal(submitted, 2);
  assert.equal(downloads, 1);
});

test("相同模型 ID 按指定同步协议走 OpenAI、DashScope 或 Gemini", async context => {
  const calls: string[] = [];
  const { base } = await fixture(context, async (req, res) => {
    calls.push(req.url!);
    assert.ok(req.headers.authorization === `Bearer ${credential}`);
    if (req.url === "/v1/images/edits") {
      assert.match(req.headers["content-type"]!, /^multipart\/form-data/);
      req.resume();
    } else if (req.url === "/v1/images/generations") {
      assert.ok((await json(req) as { image: string[] }).image[0].startsWith("data:image/png"));
    } else {
      assert.ok(req.headers["x-goog-api-key"] === credential);
      assert.ok(Array.isArray((await json(req) as { contents: unknown[] }).contents));
    }
    const data = png.toString("base64");
    res.end(JSON.stringify({ data: [{ b64_json: data }], candidates: [{ content: { parts: [{ inlineData: { data } }] } }] }));
  });
  for (const protocol of ["openai-images", "dashscope-images", "gemini-generate-content"] as const) {
    assert.deepEqual((await new GptImageProvider(base, credential, protocol).edit(request)).bytes, png);
  }
  assert.deepEqual(calls, ["/v1/images/edits", "/v1/images/generations", `/v1beta/models/${request.model}:generateContent`]);
});
