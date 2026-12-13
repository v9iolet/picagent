import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { DETAIL_CATEGORIES } from "@picagent/shared/suite-categories";
import { PRODUCT_ONBOARDING_SCHEMA_VERSION } from "@picagent/core/product-onboarding/index";
import { emptyProductCardFields } from "@picagent/shared/product-card";

export const productName = "随行杯 A";

function modelReply(text) {
  if (text.includes("suite-structure-plan-v2")) {
    const sourceImageIds = JSON.parse(text.match(/输入原图：\s*(\[[^\n]+\])/)[1]);
    const input = JSON.parse(text.match(/用户结构配置与商品事实：\s*(\{[^\n]+\})/)[1]);
    const counts = { feature_benefit: 3, lifestyle_use: 2, comparison: 1 };
    const allocation = { reason: "展示商品", sourceImageIds, factRefs: [], missingFacts: [] };
    return { schemaVersion: "suite-structure-plan-v2", status: "READY_FOR_REVIEW",
      mainAllocation: { ...allocation, category: "main", count: input.main_image_count },
      detailImageCount: Object.values(counts).reduce((sum, count) => sum + count, 0),
      categoryAllocations: DETAIL_CATEGORIES.map(([category]) => ({ ...allocation, category, count: counts[category] ?? 0, requirement: "optional" })),
      globalStyleCard: { promptPrefix: "棚拍" } };
  }
  if (text.includes("suite-category-prompt-v1")) {
    const { category_code: category, requested_count: count, reference_image_ids: ids } =
      JSON.parse(text.match(/当前类别配置与已确认事实：\s*(\{[^\n]+\})/)[1]);
    return { schemaVersion: "suite-category-prompt-v1", category, items: Array.from({ length: count }, (_, i) => ({
      category, stableId: category + i, title: productName, purpose: "展示商品", prompt: "棚拍展示随行杯",
      referenceImageIds: ids, factRefs: [], allowsTextOverlay: "no", textContent: [], aspectRatio: "1:1", suggestedParams: {},
    })) };
  }
  assert.match(text, /随行杯/);
  return { schemaVersion: PRODUCT_ONBOARDING_SCHEMA_VERSION, reply: "请核对商品信息",
    draftCard: { ...emptyProductCardFields(), name: productName, sellingPoints: ["保温"], specifications: "500ml",
      materialsCraft: "不锈钢", audienceScenarios: "通勤", packageContents: "杯子一只" }, missingRequiredFields: [] };
}

export async function startGateway(t) {
  const previous = process.env.MODEL_ALLOW_PRIVATE_BASE_URL;
  process.env.MODEL_ALLOW_PRIVATE_BASE_URL = "true";
  t.after(() => {
    if (previous === undefined) delete process.env.MODEL_ALLOW_PRIVATE_BASE_URL;
    else process.env.MODEL_ALLOW_PRIVATE_BASE_URL = previous;
  });
  const image = await readFile("apps/web/public/assets/gan65-product.jpg");
  const calls = [];
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.headers.authorization, "Bearer user-a-test-key");
      calls.push(req.url);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      let body;
      if (req.url === "/v1/chat/completions") {
        const { messages } = JSON.parse(Buffer.concat(chunks));
        body = { choices: [{ message: { content: JSON.stringify(modelReply(messages[1].content[0].text)) } }] };
      } else {
        assert.equal(req.url, "/v1/images/edits");
        body = { data: [{ b64_json: image.toString("base64") }] };
      }
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    } catch (error) {
      t.diagnostic(String(error));
      res.writeHead(500).end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { calls, url: "http://127.0.0.1:" + server.address().port + "/v1" };
}
