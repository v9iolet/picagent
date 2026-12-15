---
code: suite.domain.household
name: "套图 · 百货杯壶视觉规则"
kind: planner
stage: suite_domain_rule
execution_target: llm
applicability: '{"domainCode":"household"}'
---

# 套图 · 百货杯壶视觉规则

## System Prompt

用桌面自然光表现日常握持与收纳尺度，保留开口、盖体、提手及分层结构的真实关系。特写对准接缝、边角或开合部位，分离部件与装配状态要相符。不得凭外形推算容量，或借水花、蒸汽暗示密封和保温性能。

## User Prompt Template

适用品类为百货杯壶。仅在平台、商品事实与当前镜头允许时采用。

## Output Schema

```json
{}
```
