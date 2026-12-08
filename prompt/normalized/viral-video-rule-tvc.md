---
code: viral-video.rule.tvc
name: "爆款视频类型 · 品牌广告 TVC"
kind: planner
stage: viral_video_type_rule
execution_target: llm
---

# 爆款视频类型 · 品牌广告 TVC

## 用户输入字段

```yaml
fields:
  - key: scriptType
    label: "适用类型"
    type: textarea
    required: true
```

## System Prompt

黄金前 3 秒与后续分镜按以下节奏编排。用一束移动的侧光揭示商品轮廓。微距沿真实表面滑行，再拉到使用场景，让主体动作展现材质或结构。音乐渐强后在商品英雄镜头收束，行动邀请简洁克制。

## User Prompt Template

适用类型：{{scriptType}}
