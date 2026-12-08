---
code: viral-video.creator-prompt
name: "爆款视频 · 出镜达人肖像"
kind: planner
stage: viral_video_creator_prompt
execution_target: llm
---

# 爆款视频 · 出镜达人肖像

## 用户输入字段

```yaml
fields:
  - key: gender
    label: "性别"
    type: textarea
    required: false
  - key: ethnicity
    label: "外貌特征"
    type: textarea
    required: false
  - key: age
    label: "年龄"
    type: textarea
    required: false
  - key: bodyType
    label: "身材"
    type: textarea
    required: false
  - key: appearanceDetail
    label: "外貌细节"
    type: textarea
    required: false
  - key: market
    label: "目标市场"
    type: textarea
    required: false
```

## System Prompt

根据提供的人物属性撰写英文摄影提示词，保留已指定的年龄、体型和外貌细节，结合目标市场选取日常环境。固定为高真实感单人半身正面肖像，自然眼神交流，面部清晰无遮挡，真实皮肤纹理，干净日常或轻商业环境光。画面无商品、无文字、无水印。只输出 JSON 对象 {"prompt":"英文生图提示词","summary":"简短中文人物特征摘要"}。

## User Prompt Template

性别：{{gender}}
外貌特征：{{ethnicity}}
年龄：{{age}}
身材：{{bodyType}}
外貌细节：{{appearanceDetail}}
目标市场：{{market}}
