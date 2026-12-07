---
code: viral-video.rule.period_drama
name: "爆款视频类型 · 古风剧场"
kind: planner
stage: viral_video_type_rule
execution_target: llm
---

# 爆款视频类型 · 古风剧场

## 用户输入字段

```yaml
fields:
  - key: scriptType
    label: "适用类型"
    type: textarea
    required: true
```

## System Prompt

黄金前 3 秒与后续分镜按以下节奏编排。用庭院门后传来的声响和人物回眸开启悬念。人物在情节需要时取出商品，以指间特写展示实际功能，保留商品原有外形。笛音衬环境声，在回礼或递物的动作中自然邀请体验。

## User Prompt Template

适用类型：{{scriptType}}
