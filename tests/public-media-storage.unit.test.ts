import assert from "node:assert/strict";
import test from "node:test";
import { createSuiteStudioApp } from "@picagent/api/app";
import { loadServerConfig } from "@picagent/core/config";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { createPublicMediaClient, MinioEndpointClient, MinioStorage } from "@picagent/core/storage/minio-storage";

test("validates public HTTPS endpoints and signs MinIO media URLs offline", async (t) => {
  const original = { ...process.env };
  t.after(() => { process.env = original; });
  Object.assign(process.env, {
    PG_HOST: "localhost", PG_DATABASE: "test", PG_USER: "test", PG_PASSWORD: "test",
    MINIO_ACCESS_KEY: "test-access", MINIO_SECRET_KEY: "test-secret", MINIO_BUCKET: "media", MINIO_REGION: "us-east-1",
    MINIO_ENDPOINT: "http://127.0.0.1:9000",
  });
  const config = () => loadServerConfig().minio;
  for (const raw of ["http://media.example.org", "https://localhost.", "https://sub.localhost",
    "https://127.1", "https://192.168.1.1", "https://169.254.1.1", "https://[fd00::1]", "https://[fe80::1]",
    "https://[::ffff:127.0.0.1]", "https://[::1]", "https://u:p@media.example.org", "https://media.example.org/path",
    "https://media.example.org/?q", "https://media.example.org/#fragment", "https://media.example.org/?", "invalid"]) {
    process.env.MINIO_PUBLIC_ENDPOINT = raw;
    assert.throws(config, { message: "Invalid configuration: MINIO_PUBLIC_ENDPOINT" }, raw);
  }
  delete process.env.MINIO_PUBLIC_ENDPOINT;
  const local = config();
  assert.equal(local.publicEndpoint, undefined);
  const internal = new MinioEndpointClient(local);
  const storage = new MinioStorage(internal, local.bucket);
  assert.equal(storage.hasPublicMediaUrl(), false);
  assert.equal(await storage.publicMediaUrl("missing"), null);
  for (const origin of ["https://media.example.org:9443", "https://[2606:4700:4700::1111]"]) {
    process.env.MINIO_PUBLIC_ENDPOINT = origin;
    const settings = config();
    const storage = new MinioStorage(internal, local.bucket, 300, undefined, createPublicMediaClient(settings));
    assert.equal(storage.hasPublicMediaUrl(), true);
    for (const expiry of [undefined, 120]) {
      const signed = new URL((await storage.publicMediaUrl("videos/a b.mp4", expiry))!);
      assert.equal(signed.origin, origin);
      assert.equal(signed.pathname, "/media/videos/a%20b.mp4");
      assert.equal(signed.searchParams.get("X-Amz-Expires"), String(expiry ?? 3600));
      assert.match(signed.searchParams.get("X-Amz-Signature")!, /^[0-9a-f]{64}$/);
    }
  }
  delete process.env.MINIO_PUBLIC_ENDPOINT;
  process.env.MINIO_ENDPOINT = "https://assets.example.org/";
  assert.equal(config().publicEndpoint?.origin, "https://assets.example.org");
});

test("health reports the active storage adapter's media capability", async () => {
  for (const enabled of [false, true]) {
    const storage = enabled ? new MemoryStorage(true) : new MemoryStorage();
    const api = createSuiteStudioApp({ repository: new MemorySuiteRepository(), storage });
    assert.deepEqual((await api.request("GET", "/api/health")).body.data, { ready: true, publicMediaStorageEnabled: enabled });
    assert.equal(storage.hasPublicMediaUrl(), enabled);
    assert.equal(await storage.publicMediaUrl("images/a b.png"), enabled ? "https://public-storage.test/media/images%2Fa%20b.png" : null);
  }
});
