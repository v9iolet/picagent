---
status: accepted
---

# 新增爆款视频创作功能与 VibeAPI 视频接入

ADR 0010 为后续生视频预留了商品信息卡字段与视频模型偏好位。参考美图设计室「爆款视频」，在创作功能栏新增第五项「爆款视频（`/create/viral-video`）」，支持基于商品原图、商品信息卡、爆款类型或自定义脚本、开头钩子与出镜达人一键批量生成电商短视频，并通过 VibeAPI `/v1/videos` 统一接入 MiniMax-H3 与 Seedance。本决策修订 CONTEXT.md 中创作功能栏只有四项的共识，并兑现 [ADR 0010](0010-product-agent-home-and-library.md) 中的生视频预留。

## 决策

- **页面入口与布局。** 创作功能栏新增「爆款视频」，路由 `/create/viral-video`（及 `/create/viral-video/:suiteId`），沿用三栏骨架。右侧结果区主体顶部提供「当前结果 / 开头钩子库」双 Tab，历史批次经结果区头部通用「生成记录」抽屉按 `origin = "viral_video"` 查看；主导航维持 6 项不变，不新增一级页面。
- **一期聚焦爆款视频生成。** 一期只实现「生成爆款视频（爆款类型多选 8 大类[含带货短剧 6 个子题材] 或 自定义脚本，单批总条数 1–5 条）」，不做参考视频复刻（`replica`）与外部链接爬取。
- **接入商品信息卡与 AI 帮写。** 配置栏支持选填绑定 1 张已发布商品信息卡并在提交时冻结快照，将商品事实与动态演示亮点传给编剧模型；实拍原图（1–5 张）仍由美工在配置栏本地上传；文本框承载本次视频卖点/补充要求并支持基于原图与商品卡的 AI 帮写。支持同步生成社媒发布文案开关（标题、正文、话题标签）。
- **一键直出与同卡多版本重出。** 两段式流水线：先由 `vision` 模型按模板库规则生成各条视频的中文分镜摘要、最终视频提示词与可选社媒发布文案并冻结快照，再直接提交视频模型异步渲染。不满意时在详情弹窗直接编辑最终视频提示词并在同卡生成新版本（`v1 → v2`）；失败任务支持原样重试。
- **开头钩子（Hook）双注入与内嵌管理。** 右侧钩子库支持分类筛选、瀑布流预览、一键选中（每批最多 1 条、整批共享）以及内嵌增删改弹窗和内置种子。选中 Hook 时同时将短视频作为 `video_urls` 视觉参考与开场手法指令注入生成流程。
- **完整出镜达人体系与资产隔离。** 统一术语为「出镜达人」，支持单选 1 名（可不选），提供「达人库（系统达人库按目标市场筛选 + 我的达人本地上传，不做第三方活体人脸检测）」与「AI 生成达人（特征表单 → `vision` 扩写 → `image` 生图并自动存入我的达人）」。达人图与商品原图一同作为参考图送入视频模型；出镜达人独立存库，不进入 `/assets` 图片库。
- **统一 VibeAPI `/v1/videos` 协议层与精简参数。** 视频模型接入统一走 `POST /v1/videos` → `GET /v1/videos/{id}` → `metadata.url` / `/content`，一期同时兼容 `MiniMax-H3` 与 `Seedance`（2.5 / 2.0 / 2.0 Fast / 2.0 Mini）。编剧提示词使用统一内部素材占位符，提交前由协议层按模型渲染为 `<Picture N>`/`<Video N>` 或 `@ImageN`/`@VideoN`。配置栏暴露精简时长（`5s/8s/10s/15s`，默认 `10s`）与分辨率（MiniMax-H3 锁定 `768P`，Seedance 可选 `720p/1080p` 默认 `720p`），按当前视频模型能力自动收敛。
- **公网素材链接与持久化。** 复用现有 MinIO，新增可选 `MINIO_PUBLIC_ENDPOINT` 用于为外传给视频网关的参考素材签发有效期 3600 秒的公网 HTTPS 链接（同时允许 Hook 素材直接填写外部公网 HTTPS 链接）。本地开发未配置 `MINIO_PUBLIC_ENDPOINT` 时，无本地上传 Hook 的 MiniMax-H3 任务自动走图片 base64；涉及必须公网直链的参考视频或 Seedance 任务直接拦截并说明原因，不静默丢弃素材。成片 MP4 及时下载落盘 MinIO，不进入 `/assets` 图片库；上游 `provider_task_id` 落库以支持服务重启后继续轮询（超时按 20 分钟设计）。
- **数据与模板复用。** 复用 `suites`（`origin = "viral_video"`）、`suite_pipeline_runs`（新增 `viral_scripting`、`video_generating` 阶段）与 `prompt_library`（新增爆款视频编剧、类型规则、AI 帮写、社媒文案、达人提示词阶段）；视频任务卡与版本使用独立视频任务表，不复用强绑定图像裁切与编辑语义的 `task_image_versions`。

## Considered Options

- **先出脚本待人工确认再出片（A+ 详情模式）**：多一步审核阻塞，不符合短视频高频试错节奏；改为一键直出并在成片后支持直接改最终提示词单卡重出。
- **Hook 仅作纯脚本模板不传 `video_urls`**：虽省去公网视频直链，但会放弃 MiniMax-H3 / Seedance 的参考视频运镜还原能力；结合公网部署已有 MinIO 的现实条件，采用视觉参考与手法提示词双注入。
- **独立引入阿里云 OSS / 腾讯云 COS**：增加第二套存储 SDK 与运维配置；直接给现有 MinIO 补 `MINIO_PUBLIC_ENDPOINT` 即可覆盖线上与本地测试。
- **达人上传引入活体人脸认证**：仅面向公网大众 SaaS 的强合规需求，内部工作台无此必要。
- **将视频结果复用 `task_image_versions` 或写入 `/assets` 图片库**：图片表耦合交付尺寸裁切与图片编辑器语义，图片库亦明确只沉淀 AI 生成图片；视频独立建任务表并留在生成记录更清晰。

## Consequences

- 迁移需扩展 `suites.origin`、`suite_pipeline_runs.current_phase`、`prompt_templates.stage`、`prompt_template_versions.stage` 的 CHECK 约束，并新增视频任务、视频版本、开头钩子库与出镜达人库表。
- `shared/model-settings.ts` 与 `server/model-settings.ts` 需为 `video` 能力补齐 `videoOptions`（支持型号能力、时长、分辨率、比例配置）。
- 服务端需支持长达 20 分钟的异步视频任务轮询、受控并发与启动恢复机制。
- 本地开发环境若要联调本地上传的 Hook 视频或 Seedance，需将 `MINIO_PUBLIC_ENDPOINT`（或 `MINIO_ENDPOINT`）指向公网可达的 MinIO 地址；仅跑 MiniMax-H3 无本地 Hook 任务时可零额外配置直接走 base64。

## 2026-12-16 修订 · 内置开头钩子库

内置库保留 18 条 Mixkit 外链钩子，每个分类 3 条。视频和封面直接使用 Mixkit 的 HTTPS 链接，选择内置钩子无需配置 MinIO 公网地址。个人上传钩子仍需公网 HTTPS 直链才能作为生成参考。历史批次查看和重试继续读取提交时冻结的 `hookSnapshot`。

保留离线生成、质检和发布脚本。自产钩子待后续重新生成并审核后再决定是否发布。

## 2026-12-18 修订 · 内置钩子改用 MinIO 自托管

迁移 `070` 用 18 条 4–6 秒的 9:16 有声竖屏短片替换 Mixkit 外链库，6 类各 3 条。H01 和 H07 采用 Seedance 2.5 自产成片，另外 16 条采用已筛除平台水印的美图过渡精选。全部使用 8-bit H.264 和 AAC，其中 4 条无口播、4 条画外音、10 条出镜口播。H01 沿用已审核的第一版成片，12 条自研提示词清单独立保留，后续重做使用清单中的版本。

发布前设置 `FFMPEG_PATH` 和 `FFPROBE_PATH`，或将两个工具加入 PATH。在仓库根目录运行 `pnpm exec tsx --conditions=development scripts/publish-hybrid-hook-library-v2.ts`，默认在临时目录质检。加 `--execute` 后归档到 `var/viral-hook-seeds/<hookId>/<sourceSlug>/`，将视频与封面写入本机 MinIO 的 `picagent-suite-workbench/viral-hooks/<mediaId>/`，逐个回读核对 SHA-256，再生成内存种子和迁移 SQL。部署到其他环境需先同步这 36 个对象再应用迁移。

内置钩子采用 `upload`，预览通过本地视频和封面接口读取，提交给视频模型时与个人上传共用公网 HTTPS 直链检查。迁移只清理指定的无归属旧公共内置项，重放保留新库的管理员编辑和软删除。历史批次仍按提交时的 `hookSnapshot` 展示和重试。
