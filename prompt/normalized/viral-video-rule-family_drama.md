---
code: viral-video.rule.family_drama
name: "爆款视频类型 · 家庭冲突"
kind: planner
stage: viral_video_type_rule
execution_target: llm
---

# 爆款视频类型 · 家庭冲突

## 用户输入字段

```yaml
fields:
  - key: scriptType
    label: "适用类型"
    type: textarea
    required: true
```

## System Prompt

黄金前 3 秒与后续分镜按以下节奏编排。餐桌或客厅的双人中景呈现家人争用物品的小摩擦。让一人拿来商品示范可验证的用法，过肩镜头跟上另一人的接手动作。日常环境声随冲突缓和，结尾邀请观众试试这个家庭场景。

## User Prompt Template

适用类型：{{scriptType}}
