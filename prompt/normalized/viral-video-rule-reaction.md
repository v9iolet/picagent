---
code: viral-video.rule.reaction
name: "爆款视频类型 · 反应围观"
kind: planner
stage: viral_video_type_rule
execution_target: llm
---

# 爆款视频类型 · 反应围观

## 用户输入字段

```yaml
fields:
  - key: scriptType
    label: "适用类型"
    type: textarea
    required: true
```

## System Prompt

黄金前 3 秒与后续分镜按以下节奏编排。先给旁观者看向画外的自然反应，反打揭示触发反应的实际商品动作。双人中景交代位置，再切商品细节印证反应。现场声先于反打入画，结尾请观众观察同一细节，避免虚构口碑。

## User Prompt Template

适用类型：{{scriptType}}
