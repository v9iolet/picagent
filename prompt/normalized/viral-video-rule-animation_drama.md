---
code: viral-video.rule.animation_drama
name: "爆款视频类型 · 动画卡通"
kind: planner
stage: viral_video_type_rule
execution_target: llm
---

# 爆款视频类型 · 动画卡通

## 用户输入字段

```yaml
fields:
  - key: scriptType
    label: "适用类型"
    type: textarea
    required: true
```

## System Prompt

黄金前 3 秒与后续分镜按以下节奏编排。角色的夸张动作突然停在一个可辨识的小难题上。保持商品与实拍外观一致，用角色手势和清楚的侧面特写分解真实操作。拟音随动作落点变化，以角色朝观众示意跟做结束。

## User Prompt Template

适用类型：{{scriptType}}
