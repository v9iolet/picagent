import assert from "node:assert/strict";
import test from "node:test";
import { createFastifyApp } from "@picagent/api/app";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const boundary = "image-boundary";
const headers = { "content-type": `multipart/form-data; boundary="${boundary}"`, "idempotency-key": "retry" };

for (const disposition of ['filename="鼠标.png"', "filename*=UTF-8'zh'" + encodeURIComponent("鼠标.png")]) {
  test("Fastify preserves binary image, ordinal and filename " + disposition, async t => {
    const repository = new MemorySuiteRepository();
    const app = createFastifyApp({ repository, storage: new MemoryStorage() });
    t.after(() => app.close());
    const bytes = Buffer.concat([png, Buffer.from([0, 255]), Buffer.from(`--${boundary}X`)]);
    const field = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="ordinal"\r\n\r\n4\r\n`);
    const file = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; ${disposition}\r\nContent-Type: image/png\r\n\r\n`),
      bytes, Buffer.from("\r\n"),
    ]);
    for (const parts of [[file, field], [field, file]]) {
      const suite = await repository.createSuite("test");
      const url = "/api/suites/" + suite.id + "/input-images";
      const payload = Buffer.concat([...parts, Buffer.from(`--${boundary}--\r\n`)]);
      const response = await app.inject({ method: "POST", url, headers, payload });
      assert.equal(response.statusCode, 201, response.payload);
      const { originalFilename, ordinal, originalPreviewUrl, id } = response.json().data;
      assert.equal(originalFilename, "鼠标.png");
      assert.equal(ordinal, 4);
      assert.deepEqual((await app.inject(originalPreviewUrl)).rawPayload, bytes);
      assert.equal((await app.inject({ method: "POST", url, headers, payload })).json().data.id, id);
    }
  });
}

test("Fastify rejects missing files and text hook covers", async t => {
  const app = createFastifyApp({ repository: new MemorySuiteRepository(), storage: new MemoryStorage() });
  t.after(() => app.close());
  const url = "/api/viral-video/hooks/upload";
  for (const [name, code] of [["other", "INVALID_MULTIPART"], ["cover", "HOOK_COVER_INVALID"]]) {
    const payload = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\ntext\r\n--${boundary}--\r\n`);
    const result = await app.inject({ method: "POST", url, headers, payload });
    assert.equal(result.statusCode, 400);
    assert.equal(result.json().error.code, code);
  }
});
