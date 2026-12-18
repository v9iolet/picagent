import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultVideoOptions } from "@picagent/shared/model-settings";
import { buildVideoSubmitBody, renderVideoPromptPlaceholders } from "@picagent/core/providers/video-protocol";

function request(model: string) {
  const baseUrl = "https://gateway.example";
  return { channel: { protocol: "openai-videos" as const, model, baseUrl, apiKey: "secret", videoOptions: defaultVideoOptions(model),
    source: { channelId: "1", channelName: "channel", baseUrl } }, prompt: "{{IMAGE_1}} {{VIDEO_1}}",
    durationSeconds: 5, aspectRatio: "9:16", resolution: "720p", images: ["https://cdn.example/i"], videos: ["https://cdn.example/v"] };
}
for (const model of ["MiniMax-H3-preview", "doubao-seedance-2-5", "doubao-seedance-2-0", "doubao-seedance-2-0-fast", "doubao-seedance-2-0-mini"]) {
  test(model + " renders references and sends only supported fields", () => {
    const req = request(model);
    const h3 = model.startsWith("MiniMax");
    if (h3) req.images = ["data:image/png;base64,YWJj"];
    const native = h3 ? "<Picture 1> <Video 1>" : "@Image1 @Video1";
    assert.equal(renderVideoPromptPlaceholders(native, model, 1, 1), native);
    assert.deepEqual(buildVideoSubmitBody(req), { model, prompt: native, aspect_ratio: "9:16",
      image_urls: req.images, video_urls: req.videos,
      ...(h3 ? { seconds: "5" } : { duration: 5, generate_audio: true, watermark: false, resolution: "720p" }) });
    if (!h3) {
      const muted = buildVideoSubmitBody({ ...req, generateAudio: false });
      assert.ok("generate_audio" in muted);
      assert.equal(muted.generate_audio, false);
    }
  });
}

test("MAGI-2 固定 1080p，默认带声音，支持 4 至 30 秒", () => {
  const magi = request("magi-2");
  assert.throws(() => buildVideoSubmitBody(magi), { code: "INVALID_VIDEO_OPTIONS" });
  for (const durationSeconds of [4, 30]) {
    const body = buildVideoSubmitBody({ ...magi, durationSeconds, resolution: "1080p" });
    assert.ok("generate_audio" in body && "duration" in body);
    assert.equal(body.generate_audio, true);
    assert.equal(body.duration, durationSeconds);
  }
});

test("reference bounds, public URLs, prompt length and integer duration checked before submit", () => {
  const req = request("minimax-h3");
  const reject = (overrides: Partial<typeof req>, code: string) => assert.throws(() => buildVideoSubmitBody({ ...req, ...overrides }), { code });
  reject({ images: Array(10).fill(req.images[0]) }, "VIDEO_REFERENCE_LIMIT_EXCEEDED");
  reject({ videos: Array(4).fill(req.videos[0]) }, "VIDEO_REFERENCE_LIMIT_EXCEEDED");
  req.channel.videoOptions.maxReferenceImages = 12;
  reject({ images: Array(12).fill(req.images[0]) }, "VIDEO_REFERENCE_LIMIT_EXCEEDED");
  for (const prompt of ["{{IMAGE_2}}", "{{VIDEO_0}}", "<Picture 2>", "@Video2"]) reject({ prompt }, "INVALID_VIDEO_REFERENCE");
  reject({ prompt: "字".repeat(7001) }, "VIDEO_PROMPT_TOO_LONG");
  reject({ durationSeconds: 5.5 }, "INVALID_VIDEO_OPTIONS");
  reject({ videos: ["data:video/mp4;base64,YWJj"] }, "PUBLIC_MEDIA_URL_REQUIRED");
  reject({ images: ["https://127.0.0.1/img"] }, "UNSAFE_VIDEO_URL");
  reject({ channel: request("doubao-seedance-2-5").channel, images: ["data:image/png;base64,YWJj"] }, "PUBLIC_MEDIA_URL_REQUIRED");
  assert.deepEqual(buildVideoSubmitBody({ ...req, prompt: "ok", images: [], videos: [] }),
    { model: req.channel.model, prompt: "ok", aspect_ratio: "9:16", seconds: "5" });
});

test("two-digit placeholders and mixed native references leave email addresses intact", () => {
  const prompt = "{{IMAGE_10}}/{{IMAGE_1}}/<Picture 2>/@Video1 mail+tag@Image42.test";
  assert.equal(renderVideoPromptPlaceholders(prompt, "minimax-h3", 10, 1),
    "<Picture 10>/<Picture 1>/<Picture 2>/<Video 1> mail+tag@Image42.test");
  assert.equal(renderVideoPromptPlaceholders(prompt, "doubao-seedance-2-5", 10, 1),
    "@Image10/@Image1/@Image2/@Video1 mail+tag@Image42.test");
});

test("reject blank prompts, unsupported Seedance resolution and channel-disallowed H3 base64", () => {
  const seedance = request("doubao-seedance-2-0-fast");
  for (const prompt of ["", " \t\n"]) {
    assert.throws(() => buildVideoSubmitBody({ ...seedance, prompt }), { code: "INVALID_VIDEO_PROMPT" });
  }
  assert.throws(() => buildVideoSubmitBody({ ...seedance, resolution: "1080p" }), { code: "INVALID_VIDEO_OPTIONS" });
  const h3 = request("MiniMax-H3");
  h3.channel.videoOptions.requiresPublicMediaUrl = "all_media";
  assert.throws(() => buildVideoSubmitBody({ ...h3, images: ["data:image/png;base64,YWJj"] }), { code: "PUBLIC_MEDIA_URL_REQUIRED" });
});
