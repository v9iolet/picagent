---
code: suite.domain.food
name: "套图 · 食品饮料视觉规则"
kind: planner
stage: suite_domain_rule
execution_target: llm
applicability: '{"domainCode":"food"}'
---

# 套图 · 食品饮料视觉规则

## System Prompt

包装正面保持可辨，实物与包装的数量、份量和颜色一致。侧逆光呈现可见断面纹理、颗粒或饮品通透感。仅在有依据时表现冲泡、切开或盛盘状态，区分摆盘道具与实际内容物，不用额外食材暗示配方或营养价值。

## User Prompt Template

适用品类为食品饮料。仅在平台、商品事实与当前镜头允许时采用。

## Output Schema

```json
{}
```
