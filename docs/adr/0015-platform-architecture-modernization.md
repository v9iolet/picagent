---
status: accepted
---

# 基础设施现代化与前后端分离演进架构

工作台最初由同一个 Node 进程提供前端页面、业务接口和内存异步任务。长时间生图与视频轮询会争用 HTTP 服务资源，重启还可能中断任务。我们在现有仓库内分阶段替换技术基础，保留业务领域规则、PostgreSQL 数据与 MinIO 对象。

## 决策

- **按职责划分 pnpm Monorepo。** `@picagent/web`（`apps/web`）提供前端，`@picagent/api`（`apps/api`）提供 HTTP 接口，`@picagent/worker`（`apps/worker`）独立消费队列。两个 Node 应用共用 `@picagent/core`（`packages/core`）的领域服务、仓储、模型渠道、存储、队列与观测能力。浏览器与服务端通过 `@picagent/shared`（`packages/shared`）共享 Zod v4 校验、常量和错误码。
- **前端使用 React 19 与 Vite 8。** Tailwind CSS v4 已通过 `@tailwindcss/vite` 接入，入口 `apps/web/src/styles/tailwind.css` 全量导入 Tailwind，启用 Preflight 基础样式。通用组件使用 shadcn/ui，保留 XYFlow 画布和 Konva 图片编辑器。
  - TanStack Router 负责路径、查询参数校验、访问守卫和历史路由兼容。TanStack Query v5 管理请求、缓存与轮询，TanStack Table 支持表格，React Hook Form 与 Zod v4 处理表单。
  - Zustand v5 管理工作台草稿。按 [ADR 0014](0014-multi-user-workspace-and-guest-preview.md) 在 localStorage 保存文字和参数，在 IndexedDB 保存附件，访客与各账号分区存储。
- **服务端使用 Node.js 22 与 Fastify v5。** 路由使用原生 Fastify 插件，配合 `fastify-type-provider-zod`、`@fastify/multipart`、`@fastify/cookie`、`@fastify/rate-limit` 与 `@fastify/swagger`。生产环境的 `/api/openapi.json` 仅向管理员提供 OpenAPI 3.1 文档。
  - 保留 `pg.Pool` 和 SQL 迁移器，新表可通过 Drizzle ORM 复用连接池。API 启动时读取 `db/migrations/` 下的 65 个 SQL 文件（编号 001–067，缺 062、064）。
  - [多目标 Dockerfile](../../Dockerfile) 构建 `web`、`api`、`worker`。只有 Web 包含前端构建产物。API 保留迁移和内置出镜达人肖像，未匹配的普通页面请求返回 JSON 404。
  - [Nginx](../../deploy/nginx/default.conf) 在 80 端口托管页面，同域转发 `/api/*` 至 `api:3001`，保留 HttpOnly Cookie 会话。入口和深链接使用 `no-cache`，带八位哈希的 JS/CSS 缓存一年，其他静态资产目录文件缓存一小时。允许 200 MiB 请求体，读取请求体和代理收发超时均为 600 秒，关闭响应缓冲以支持 Range 与 ZIP 下载。
- **生产异步生成使用 BullMQ 与 Redis。** Worker 通过 `llm-plan` 消费套图、A+、复刻规划、反推、上架文案与视频编剧，通过 `image-gen` 消费生图和编辑。`video-submit` 提交视频，`video-poll` 每次只查一次进度，未完成时延迟入队。
  - 四个队列分别配置单进程并发。图片生成与视频提交还按队列限制全局并发，图片队列可设置时间窗口限流。
  - 任务携带 `ownerUserId`、`idempotencyKey`、请求 ID 和追踪上下文。Worker 恢复工作区归属并拒绝缺少归属的生产任务。Redis 不存图片或视频二进制内容。
  - Redis 要求开启 AOF、每秒刷盘及 `maxmemory-policy noeviction`。API 重启时按队列状态和任务年龄核对异常记录，Worker 收到 SIGTERM 或 SIGINT 等待在途任务结束后关闭连接。离线开发和测试可使用内存队列。

## 备选方案

- **推倒重开新仓或切换 Python / Java 后端**：需重写约 6.4 万行已验证业务与 133 个测试，且失去前后端共享 Zod Schema 与 TypeScript 契约的优势，周期与回归风险过高。
- **Hono 或 NestJS 替代 Fastify v5**：Hono 轻量且提供 RPC，但在 100–200 MiB 大文件流式上传、Range 媒体输出及 Node 原生插件生态成熟度上不如 Fastify 稳妥；NestJS 装饰器与 IoC 风格与现有工厂注入架构差异大，渐进迁移成本偏高。
- **React Router v7（Library Mode）替代 TanStack Router**：社区熟悉度更高，但缺少对本项目高频 URL Search Params（`suite`、`productCardId`、`selected`、`view` 等）的内置强类型解析与校验。
- **pg-boss 或 BullMQ v6 PostgreSQL 后端替代 BullMQ + Redis**：可减少 Redis 运维，但 pg-boss 缺少原生 Flow 父子任务编排与全局滑动窗口限流，BullMQ PG 后端生产生态案例较新，且无法复用支持分布式限流与实时进度推送。
- **前后端拆分独立域名的 CORS 部署**：会增加 `HttpOnly` Cookie 跨域配置、CORS 预检与鉴权图片预览的复杂度；同域反代路径分发已可实现前后端独立构建与独立扩缩容。

## 影响

- [本地编排](../../deploy/local/compose.yaml) 提供 PostgreSQL、MinIO 和 Redis。开发时 Vite 代理 API 请求。[生产编排](../../deploy/compose.prod.yaml) 连接外部依赖，API 迁移完成并通过探针后再启动 Worker 和 Web。
- [Drone](../../.drone.yml) 按标签校验和构建，依次发布并检查 API、Worker 与 Web。生产反代启用 `AUTH_TRUST_PROXY=true`，仅允许可信代理访问 API，最外层网关须覆盖客户端传入的转发地址和协议头。
- 后续功能在现有包边界内扩展。业务路由使用 Fastify 插件，长任务使用持久化队列。
