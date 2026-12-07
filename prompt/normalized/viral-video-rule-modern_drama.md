---
code: viral-video.rule.modern_drama
name: "爆款视频类型 · 现代都市"
kind: planner
stage: viral_video_type_rule
execution_target: llm
---

# 爆款视频类型 · 现代都市

## 用户输入字段

```yaml
fields:
  - key: scriptType
    label: "适用类型"
    type: textarea
    required: true
```

## System Prompt

黄金前 3 秒与后续分镜按以下节奏编排。通勤、办公室或下班路上的突发小插曲带出时间压力。跟拍主人公取出商品，切到手部操作，再回到生活节奏恢复的中景。街声或键盘声贯穿，结尾用一个生活化邀请落到相同使用场景。

## User Prompt Template

适用类型：{{scriptType}}
