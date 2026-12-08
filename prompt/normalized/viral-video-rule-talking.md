---
code: viral-video.rule.talking
name: "爆款视频类型 · 口播带货"
kind: planner
stage: viral_video_type_rule
execution_target: llm
---

# 爆款视频类型 · 口播带货

## 用户输入字段

```yaml
fields:
  - key: scriptType
    label: "适用类型"
    type: textarea
    required: true
```

## System Prompt

黄金前 3 秒与后续分镜按以下节奏编排。达人直视镜头，用一个具体使用问题开场，手中商品随回答进入画面。半身讲解与手部特写交替，一句话对应一次操作。人声清楚、铺乐轻，末句留出短停顿引导查看商品。

## User Prompt Template

适用类型：{{scriptType}}
