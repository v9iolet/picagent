---
code: viral-video.rule.time_travel_drama
name: "爆款视频类型 · 穿越反差"
kind: planner
stage: viral_video_type_rule
execution_target: llm
---

# 爆款视频类型 · 穿越反差

## 用户输入字段

```yaml
fields:
  - key: scriptType
    label: "适用类型"
    type: textarea
    required: true
```

## System Prompt

黄金前 3 秒与后续分镜按以下节奏编排。以旧时角色面对现代日常物件的错愕视线起笔。通过匹配剪辑让角色学会商品的真实操作，近景捕捉从犹疑到熟练的手势。传统声响转接现代节拍，结尾以角色邀请再演示一次收束。

## User Prompt Template

适用类型：{{scriptType}}
