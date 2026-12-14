import assert from "node:assert/strict";
import test from "node:test";
import { createFastifyApp } from "@picagent/api/app";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryLibraryRepository } from "@picagent/core/repositories/memory-library-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";

test("OpenAPI documents every native business route exactly once", async t => {
  const app = createFastifyApp({ repository: new MemorySuiteRepository(), storage: new MemoryStorage() });
  t.after(() => app.close());
  const routes: string[] = [];
  app.addHook("onRoute", ({ method, url }) => {
    if (url === "/api/openapi.json") return;
    assert.ok(!url.includes("*"), url);
    routes.push(String(method).toLowerCase() + " " + url.replace(/:(\w+)/g, "{$1}"));
  });
  const { paths } = (await app.inject("/api/openapi.json")).json();
  const spec = Object.entries(paths).flatMap(([path, operations]) =>
    Object.keys(operations as object).map(method => method + " " + path));
  assert.ok(routes.length >= 118);
  assert.deepEqual(routes.sort(), spec.sort());
  t.diagnostic(`${routes.length} methods across ${Object.keys(paths).length} paths`);
});

test("suite reference validation preserves the idempotency and workspace error envelopes", async t => {
  const repository = new MemorySuiteRepository();
  const app = createFastifyApp({ repository, storage: new MemoryStorage(), libraryRepository: new MemoryLibraryRepository() });
  t.after(() => app.close());
  const suite = await repository.createSuite("test");
  const url = "/api/suites/" + suite.id + "/library/references";
  for (const headers of [{}, { "Idempotency-Key": "  " }]) {
    const result = await app.inject({ method: "POST", url, headers, payload: {} });
    assert.equal(result.statusCode, 400);
    assert.equal(result.json().error.code, "MISSING_IDEMPOTENCY_KEY");
  }
  assert.equal((await app.inject("/api/unknown")).statusCode, 404);
  assert.equal((await app.inject(url.replace(suite.id, "missing"))).statusCode, 404);
});
