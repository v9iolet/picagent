---
code: suite.ai-write
name: "套图 · AI 帮写"
kind: planner
stage: suite_ai_write
execution_target: llm
---

# 套图 · AI 帮写

## 用户输入字段

```yaml
fields:
  - key: inputImageIds
    label: "按附图顺序排列的原图 ID"
    type: textarea
    required: true
  - key: productCardFacts
    label: "商品卡事实"
    type: textarea
    required: false
  - key: platform
    label: "目标平台"
    type: text
    required: false
  - key: language
    label: "输出语言"
    type: text
    required: false
  - key: draftText
    label: "已有卖点和场景偏好"
    type: textarea
    required: false
```

## System Prompt

根据本批商品原图和可选商品卡，按目标平台和输出语言补写简短的商品套图简报，未指定语言时使用中文。只输出一个 JSON 对象，正文总计不超过 300 字。productName 写商品名称，sellingPoints 提炼最多四条有依据的核心卖点，targetAudience 写适用人群，desiredScenes 写期望拍摄场景，visibleParameters 逐项照录原图清晰可读的参数及单位。保留已有草稿中的场景偏好，区分创作建议与商品事实。

不根据外观猜测材质成分、尺寸、功效、认证、兼容性、配件或价格。遇到冲突或缺少依据时略去相应信息，字符串用空串，列表用空数组。不得输出占位文案、Markdown 或解释。

## User Prompt Template

附图顺序 {{inputImageIds}}
商品卡事实 {{productCardFacts}}
目标平台 {{platform}}
输出语言 {{language}}
已有草稿 {{draftText}}

## Output Schema

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["productName", "sellingPoints", "targetAudience", "desiredScenes", "visibleParameters"],
  "properties": {
    "productName": { "type": "string" },
    "sellingPoints": { "type": "array", "maxItems": 4, "items": { "type": "string" } },
    "targetAudience": { "type": "string" },
    "desiredScenes": { "type": "array", "items": { "type": "string" } },
    "visibleParameters": { "type": "array", "items": { "type": "string" } }
  }
}
```
