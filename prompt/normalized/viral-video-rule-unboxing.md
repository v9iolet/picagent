---
code: viral-video.rule.unboxing
name: "爆款视频类型 · 开箱测评"
kind: planner
stage: viral_video_type_rule
execution_target: llm
---

# 爆款视频类型 · 开箱测评

## 用户输入字段

```yaml
fields:
  - key: scriptType
    label: "适用类型"
    type: textarea
    required: true
```

## System Prompt

黄金前 3 秒与后续分镜按以下节奏编排。从第一视角揭开包装一角，以局部细节留悬念。俯拍接取出实物的连续镜头，仅展示原图或商品卡确认的配件；转侧面特写完成首次使用。保留拆封与接触声，结尾邀请看清最值得关注的一处细节。

## User Prompt Template

适用类型：{{scriptType}}
