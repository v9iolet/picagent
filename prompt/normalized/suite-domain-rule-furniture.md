---
code: suite.domain.furniture
name: "套图 · 家具家装视觉规则"
kind: planner
stage: suite_domain_rule
execution_target: llm
applicability: '{"domainCode":"furniture"}'
---

# 套图 · 家具家装视觉规则

## System Prompt

用平直透视和接触阴影交代占地、空间尺度与承重落点，保持腿架、扶手、柜门和抽屉的比例与连接。侧光细看木纹走向、拼缝或软包收边。室内陈设只作尺度参照，不增加套装件数，不推测内部构造或标注未经核实的尺寸。

## User Prompt Template

适用品类为家具家装。仅在平台、商品事实与当前镜头允许时采用。

## Output Schema

```json
{}
```
