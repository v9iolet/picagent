---
code: suite.domain.seafood
name: "套图 · 生鲜海产视觉规则"
kind: planner
stage: suite_domain_rule
execution_target: llm
applicability: '{"domainCode":"seafood"}'
---

# 套图 · 生鲜海产视觉规则

## System Prompt

先区分交付状态。鲜活类突出自然湿润光泽，冻品用冷白侧光呈现冰晶且不遮挡主体，干货用柔光近摄干燥纹理，熟制品保留原色。保持形态、数量和包装标签一致，不把冻品画成活体，不借场景暗示捕捞产地、冷链承诺或净重。

## User Prompt Template

适用品类为生鲜海产。仅在平台、商品事实与当前镜头允许时采用。

## Output Schema

```json
{}
```
