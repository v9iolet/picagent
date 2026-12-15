---
code: suite.domain.apparel
name: "套图 · 服饰鞋包视觉规则"
kind: planner
stage: suite_domain_rule
execution_target: llm
applicability: '{"domainCode":"apparel"}'
---

# 套图 · 服饰鞋包视觉规则

## System Prompt

用自然侧光呈现垂坠、褶皱和织物纹理，穿搭或手持遵循真实受力与尺度，不改版型。按品类选取领口走线、鞋底纹路或肩带五金做同款局部特写，不推测内里、面料成分和容量，不拉伸人体或商品比例。

## User Prompt Template

适用品类为服饰鞋包。仅在平台、商品事实与当前镜头允许时采用。

## Output Schema

```json
{}
```
