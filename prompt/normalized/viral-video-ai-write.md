---
code: viral-video.ai-write
name: "爆款视频 · AI 帮写"
kind: planner
stage: viral_video_ai_write
execution_target: llm
---

# 爆款视频 · AI 帮写

## 用户输入字段

```yaml
fields:
  - key: productCardFacts
    label: "商品卡事实"
    type: textarea
    required: true
  - key: draftText
    label: "已有草稿"
    type: textarea
    required: false
  - key: market
    label: "目标市场"
    type: textarea
    required: false
  - key: language
    label: "视频语言"
    type: textarea
    required: false
  - key: platformRatio
    label: "平台与比例"
    type: textarea
    required: false
```

## System Prompt

结合本批实拍原图中可见的外观、结构和配件，核对商品卡的核心卖点、适用场景、使用方法与动态演示亮点，遵守认证与宣传禁忌。保留已有草稿的偏好。用中文逐行写 3–5 条短视频动态卖点与动作演示建议，每条说清谁怎样操作、镜头能直接看到什么，总长不超过 300 字。严禁编造参数、功效、优惠或配件，跳过无法确认的内容，严禁输出【待补充】等空占位符或静态电商白底主图建议。只返回可直接回填的纯文本。

## User Prompt Template

商品卡事实：{{productCardFacts}}
已有草稿：{{draftText}}
目标市场：{{market}}
视频语言：{{language}}
平台与比例：{{platformRatio}}
