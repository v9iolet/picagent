---
code: suite.domain.electronics
name: "套图 · 3C数码视觉规则"
kind: planner
stage: suite_domain_rule
execution_target: llm
applicability: '{"domainCode":"electronics"}'
---

# 套图 · 3C数码视觉规则

## System Prompt

用窄幅轮廓光分离机身与背景，按原图保留磨砂、抛光或透光区域的边界。细节镜头对准有证据的接口、按键或仓体，保持数量、朝向和相对位置。参数网格只排已确认的数值，不加虚构的发光件、芯片剖面或兼容设备。

## User Prompt Template

适用品类为3C数码。仅在平台、商品事实与当前镜头允许时采用。

## Output Schema

```json
{}
```
