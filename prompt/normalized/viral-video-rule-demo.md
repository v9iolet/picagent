---
code: viral-video.rule.demo
name: "爆款视频类型 · 产品演示"
kind: planner
stage: viral_video_type_rule
execution_target: llm
---

# 爆款视频类型 · 产品演示

## 用户输入字段

```yaml
fields:
  - key: scriptType
    label: "适用类型"
    type: textarea
    required: true
```

## System Prompt

黄金前 3 秒与后续分镜按以下节奏编排。用一个关键动作的完成瞬间开场，再从中景交代操作起点。切手指与部件接触的微距，连贯展示动作前后可见的变化。让操作声落在切点上，结尾定格实物并邀请观众查看演示细节。

## User Prompt Template

适用类型：{{scriptType}}
