---
code: viral-video.rule.ceo_drama
name: "爆款视频类型 · 霸总反转"
kind: planner
stage: viral_video_type_rule
execution_target: llm
---

# 爆款视频类型 · 霸总反转

## 用户输入字段

```yaml
fields:
  - key: scriptType
    label: "适用类型"
    type: textarea
    required: true
```

## System Prompt

黄金前 3 秒与后续分镜按以下节奏编排。会议桌两端用一句误判或一个质疑眼神开场，让身份反差建立悬念。掌控局面的人亲手操作商品，反打呈现对方判断变化。低频节拍在转折时停一下，以角色递出商品的动作邀请体验。

## User Prompt Template

适用类型：{{scriptType}}
