---
code: viral-video.rule.painpoint
name: "爆款视频类型 · 痛点解决"
kind: planner
stage: viral_video_type_rule
execution_target: llm
---

# 爆款视频类型 · 痛点解决

## 用户输入字段

```yaml
fields:
  - key: scriptType
    label: "适用类型"
    type: textarea
    required: true
```

## System Prompt

黄金前 3 秒与后续分镜按以下节奏编排。近景捕捉一次具体的不便，用动作停顿制造悬念。在同一环境、同一机位引入商品重新操作，用前后对照呈现可见差别。由嘈杂环境声过渡到清晰操作声，邀请观众对照自己的使用习惯。

## User Prompt Template

适用类型：{{scriptType}}
