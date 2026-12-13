---
status: accepted
---

# 基础设施现代化与前后端分离演进架构

当前工作台已经形成完整的电商生图、画布、A+ 详情、爆品复刻、爆款视频、商品信息卡与多用户隔离业务闭环，但底层基础设施大量采用手写实现（前端手写 `pushState` 正则路由、原生 CSS、手写轮询与内存草稿容器；后端裸 `node:http`、自研路由、自写 multipart 解析、手写字段校验及进程内内存异步任务）。为降低后续维护成本并支撑多用户并发与外部集成，决定保留既有业务领域与数据库资产，在现仓内渐进替换为标准前后端分离架构与持久化任务队列。

## 决策

- **在现有仓库渐进演进为 pnpm Monorepo，不推倒重写。** 拆分为 `apps/web`（前端）、`apps/api`（Fastify HTTP API 宿主）、`apps/worker`（BullMQ 队列消费宿主）、`packages/core`（服务端共用的领域服务、仓储、Provider、存储、可观测性与队列抽象）和 `packages/shared`（前后端同构、纯浏览器安全的 Zod Schema、领域常量与错误码契约）。保留既有业务 Service、Repository、64 个 PostgreSQL 迁移文件、MinIO 存储逻辑及 133 个测试，按阶段替换基础设施层。
- **前端统一采用 React 19 + Vite 8 + Tailwind CSS v4 + shadcn/ui + TanStack 生态。**
  - 样式与组件：接入 `@tailwindcss/vite`（≥ 4.2.2）与 shadcn/ui，保留 `@xyflow/react` 和 `konva`。过渡期关闭 Tailwind Preflight（改为模块化导入 `theme.css` 与 `utilities.css`），并以 CSS `@layer` 隔离既有 31 份原生 CSS；旧页面替换完成后再开启 Preflight。
  - 路由：采用 TanStack Router 替代 `src/app/App.tsx` 的手写正则路由，统一承接路径参数、强类型 URL Search Params 校验、角色访问控制及历史路由重定向。
  - 状态与校验：服务端请求、缓存与轮询收口至 TanStack Query v5；客户端工作台草稿与跨组件 UI 状态使用 Zustand v5（含本地附件的访客草稿继续按 [ADR 0014](0014-multi-user-workspace-and-guest-preview.md) 保存在 IndexedDB 并按账号分区认领）；表单与数据校验统一使用 React Hook Form + Zod v4。
- **后端采用 Node.js 22 + Fastify v5，并与前端静态资源部署解耦。**
  - HTTP 层采用 Fastify v5 配合 `fastify-type-provider-zod`、`@fastify/multipart`、`@fastify/cookie`、`@fastify/rate-limit` 与 `@fastify/swagger`，替换裸 `node:http`、自研路由、自写 multipart 解析及散落的手写字段校验。迁移期通过兼容适配器挂载未迁移的老路由，保证既有契约测试持续通过。
  - 数据访问层保留现有 `pg` 连接池与 SQL 迁移文件，新模块和新表按需引入 Drizzle ORM，不强行重写存量表结构与历史迁移。
  - 生产部署采用同域反向代理路径分发（`/api/*` 转发至 `apps/api`，前端静态产物由网关/Nginx 直接托管），剥离 Node 进程的静态资源托管职责，同时保持 `HttpOnly` Cookie 会话的同源免跨域特性。
- **异步长任务迁移至 BullMQ + Redis，由独立 `apps/worker` 进程消费。**
  - 按耗时与资源特征拆分独立队列（至少区分 `llm-plan`、`image-gen`、`video-submit`、`video-poll`），按队列和模型渠道维度控制全局并发与限流，避免长耗时任务阻塞轻量任务或多用户并发打爆上游限流。
  - 视频等超长外部轮询任务拆分为「短提交 + 延迟重入队单次查询」，禁止单个 Job 在 Worker 内长时间循环等待，确保不触发锁超时且支持发版重启无缝续跑。
  - 所有任务载荷显式携带 `ownerUserId` 与 `idempotencyKey`，Worker 执行入口统一恢复工作区归属上下文（遵循 [ADR 0014](0014-multi-user-workspace-and-guest-preview.md)），确保多用户隔离与幂等语义不退化。
  - 生产 Redis 实例必须开启 AOF 持久化并配置 `maxmemory-policy noeviction`，防止队列元数据被内存淘汰；后续可复用该 Redis 承接 Fastify 分布式限流及基于 SSE + Pub/Sub 的实时任务进度推送。

## 备选方案

- **推倒重开新仓或切换 Python / Java 后端**：需重写约 6.4 万行已验证业务与 133 个测试，且失去前后端共享 Zod Schema 与 TypeScript 契约的优势，周期与回归风险过高。
- **Hono 或 NestJS 替代 Fastify v5**：Hono 轻量且提供 RPC，但在 100–200 MiB 大文件流式上传、Range 媒体输出及 Node 原生插件生态成熟度上不如 Fastify 稳妥；NestJS 装饰器与 IoC 风格与现有工厂注入架构差异大，渐进迁移成本偏高。
- **React Router v7（Library Mode）替代 TanStack Router**：社区熟悉度更高，但缺少对本项目高频 URL Search Params（`suite`、`productCardId`、`selected`、`view` 等）的内置强类型解析与校验。
- **pg-boss 或 BullMQ v6 PostgreSQL 后端替代 BullMQ + Redis**：可减少 Redis 运维，但 pg-boss 缺少原生 Flow 父子任务编排与全局滑动窗口限流，BullMQ PG 后端生产生态案例较新，且无法复用支持分布式限流与实时进度推送。
- **前后端拆分独立域名的 CORS 部署**：会增加 `HttpOnly` Cookie 跨域配置、CORS 预检与鉴权图片预览的复杂度；同域反代路径分发已可实现前后端独立构建与独立扩缩容。

## 影响

- 本地开发环境（`compose.yaml`）、CI/部署流水线（`.drone.yml`）与 `.env.example` 需补充 Redis 服务配置（开启 AOF 与 `noeviction`）及独立 Worker 进程运行配置。
- 过渡期内新旧路由、新旧样式层与新旧异步执行路径将阶段性共存，需按规划分批迁移并清理旧基础设施，避免长期维持双轨。
- 后续新增功能（含外部数据源接入）统一基于新基础设施层开发，不再向旧手写路由、旧校验函数或进程内异步模式追加新代码。
