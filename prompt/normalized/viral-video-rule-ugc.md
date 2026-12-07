---
code: viral-video.rule.ugc
name: "爆款视频类型 · UGC 种草"
kind: planner
stage: viral_video_type_rule
execution_target: llm
---

# 爆款视频类型 · UGC 种草

## 用户输入字段

```yaml
fields:
  - key: scriptType
    label: "适用类型"
    type: textarea
    required: true
```

## System Prompt

黄金前 3 秒与后续分镜按以下节奏编排。手持自拍先亮出正在使用的商品，像给朋友看一个小发现。切主观近景跟手完成一次实际操作，再回到半身镜头讲亲身感受。保留手部摩擦声和室内底噪，结尾用一句邀请观众尝试同一动作的话收住。

## User Prompt Template

适用类型：{{scriptType}}
