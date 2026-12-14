# PicAgent Studio · 电商智能生图工作台

面向跨境与国内电商的桌面端商品视觉与上架内容工作台。支持上传商品实拍原图一键生成合规主图、卖点图、生活场景图及 16 平台差异化商品上架文案，并提供共享 XYFlow 生图画布、AI 局部图片编辑器、A+详情、爆品图复刻、爆款视频与图片/模板资产库。

## 工程结构

pnpm Monorepo 包含五个工作区包。跨包导入使用 `@picagent/shared/model-settings` 等子路径，开发和离线测试加载源码，生产运行编译产物。

| 包 | 目录 | 职责 |
| --- | --- | --- |
| `@picagent/shared` | `packages/shared` | 浏览器与服务端共用的 Zod v4 校验、领域常量、类型与错误码 |
| `@picagent/core` | `packages/core` | 领域服务、模型渠道、MinIO、Drizzle ORM 与 `pg`、队列处理器 |
| `@picagent/api` | `apps/api` | Node.js 22、Fastify v5、Zod v4、OpenAPI 3.1、会话鉴权与任务提交 |
| `@picagent/worker` | `apps/worker` | 独立进程，消费 BullMQ / Redis 队列 |
| `@picagent/web` | `apps/web` | React 19、Vite 8、Tailwind CSS v4（已开启 Preflight）、shadcn/ui、TanStack Router / Query / Table、Zustand v5、React Hook Form（RHF）与 Zod v4、XYFlow、Konva |

Web 与 Core 只依赖 Shared 这一个工作区包。API 和 Worker 共用 Core 与 Shared。

## 本地运行

使用 Node.js 22.18+ 或 24，在仓库根目录复制 `.env.example` 为 `.env`，配置 PostgreSQL、MinIO 和 Redis 连接。本地编排使用 `PG_HOST=127.0.0.1`，请先填好数据库名、用户、密码和 MinIO 的访问密钥与密钥口令。Corepack 会读取 `package.json` 中锁定的 pnpm 版本。

```bash
corepack enable
pnpm install --frozen-lockfile
docker compose --env-file .env -f deploy/local/compose.yaml up -d --wait
pnpm dev:api
# 等 API 首次迁移完成，在另一个终端启动消费者
pnpm dev:worker
# 在另一个终端启动前端开发服务
pnpm dev:web --host 127.0.0.1 --port 5173
```

打开 [本地工作台](http://127.0.0.1:5173)。Vite 默认将 `/api` 转发到 `http://127.0.0.1:3001`。如需修改，在启动命令前设置 `VITE_API_PROXY_TARGET`。

设置 `REDIS_URL` 或在生产环境时默认使用 BullMQ。API 与 Worker 须使用相同的 PostgreSQL、MinIO、Redis 和 `QUEUE_PREFIX`。所有异步生成任务都由独立 Worker 消费。

| 队列 | 工作内容 | 默认并发 |
| --- | --- | --- |
| `llm-plan` | 套图、A+、复刻规划、历史反推、上架文案、爆款视频编剧 | 每个 Worker 4 |
| `image-gen` | 单图生成、白底精修、画布与图片编辑 | 全局 3 |
| `video-submit` | 提交上游视频任务并记录任务 ID | 全局 2 |
| `video-poll` | 单次查询进度，未完成时延迟入队，成片下载入库 | 每个 Worker 4 |

本地和生产 Redis 均需持久卷、AOF 每秒刷盘及 `maxmemory-policy noeviction`。队列并发、图片队列限流和可选的 `WORKER_METRICS_PORT` 见 [环境变量示例](.env.example)。管理员可通过 `GET /api/admin/queues/metrics` 查看四个队列的等待、执行、延迟、失败和完成数。Worker 收到 SIGTERM 或 SIGINT 后等待在途任务结束，再关闭连接。离线开发可显式设置 `QUEUE_MODE=inline`，只启动 API 与前端，重启后内存队列会丢失。

启动后，在左侧导航「配置 → 渠道」添加 OpenAI 兼容协议渠道、API Key 与模型 ID（勾选生图 / 多模态能力并按账号分组调整支持的分辨率与比例），随后在「偏好设置」选择默认生图模型与默认多模态视觉模型。

## 管理员登录与鉴权

服务启动时会在 PostgreSQL 中初始化单个管理员账号，默认用户名为 `admin`，初始密码为 `woshisheng_666`。生产环境请设置强密码 `AUTH_ADMIN_PASSWORD`。显式配置后，服务会在启动时同步该账号的密码。

登录需要一次性图形验证码，验证码记录保存在 PostgreSQL，默认 3 分钟有效。登录成功后，服务签发默认有效期为 7 天的 HttpOnly 会话 Cookie。退出登录会立即撤销该会话。访客可预览常规页面，公开业务数据仅包括平台规则、系统达人列表与其肖像和缩略图。私有数据按账号隔离。生产环境下仅管理员可访问 `GET /api/openapi.json`。

`AUTH_COOKIE_SECURE=auto` 会根据 HTTPS 状态决定是否给 Cookie 加上 `Secure`，也可设为 `true` 或 `false` 固定开启或关闭。默认仅信任来自本机回环地址的反向代理，通过 `X-Forwarded-For` 首个地址识别客户端，通过 `X-Forwarded-Proto` 识别 HTTPS。`AUTH_TRUST_PROXY=false` 始终使用直连地址与 TLS 状态。仅当服务只能经可信代理访问，且代理会覆盖客户端传入的这两个头时，才设置 `AUTH_TRUST_PROXY=true`。

Compose 和 Drone 已为 API 设置 `AUTH_TRUST_PROXY=true`。生产只允许可信网关访问 Web，API 仅在可信内网开放。最外层网关须覆盖客户端的 `X-Forwarded-For` 和 `X-Forwarded-Proto`。内层 Nginx 追加代理地址，并保留外层协议，未提供协议时使用当前连接的协议。

## 核心入口与路由

- `/create/suite`（及 `/create/suite/:suiteId`）：AI 商品套图一键生成、多阶段进度追踪、原地图片精修与批次历史
- `/create/canvas`（及 `/create/canvas/:suiteId`）：三泳道生图画布、全局风格覆盖、AI 局部图片编辑与多平台成品交付视图（`?view=gallery`，支持打包导出图片、`listing-copy.md` 与 `manifest.json`）
- `/create/aplus`（及 `/create/aplus?suite=<suiteId>`）：A+详情策划、按模块出图、详情长图与 ZIP 导出
- `/create/replica`（及 `/create/replica?suite=<suiteId>`）：爆品图复刻、结果精修与批次历史
- `/create/viral-video`（及 `/create/viral-video/:suiteId`）：爆款视频编剧、批量生成、钩子和达人库
- `/reverse/:planId`：旧版爆品图反推记录。`/reverse` 跳转到 `/create/replica`
- `/products`：商品信息卡管理与创作入口
- `/assets`、`/templates`：图片资产库与提示词模板库（支持草稿编辑、版本发布与在线回溯）
- `/admin/users`：管理员管理用户和会话
- `/settings`、`/settings/preferences`：个人模型渠道与默认模型偏好设置

## 校验与构建

```bash
pnpm check:boundaries
pnpm typecheck
pnpm build
pnpm test
# 预先创建独立测试库，再运行迁移、平台及认证契约
PG_DATABASE=picagent_test pnpm test:pg
# 使用随机前缀测试并清理真实 Redis 队列
REDIS_CONTRACT_TEST=1 REDIS_URL=redis://127.0.0.1:6379 pnpm test:redis
# 首次运行浏览器测试前安装 Chromium
pnpm exec playwright install chromium
pnpm test:e2e
```

新增数据表可以在 `packages/core/src/db/schema/` 内使用 `workbench.table` 声明，用 `createDrizzle(pool)` 接入已有连接池。`pnpm --filter @picagent/core exec drizzle-kit generate` 仅生成草案，需人工检查 `suite_workbench.` 前缀及重复执行的幂等性，再按现有 `db/migrations/` 约定新增 SQL。

单独跑源码测试时可执行 `pnpm exec tsx --conditions=development --test tests/auth-service.unit.test.ts`。

`pnpm test:e2e` 先构建，再用 Vite 或独立静态服务运行全部 23 个 Playwright 脚本。`pnpm test` 执行全部 Node 测试文件，真实 PostgreSQL 和 Redis 用例默认跳过，按上面的命令分别启用。单票测试仍可使用 `pnpm test:ticket02` 和 `pnpm test:ticket05`。

提示词与数据脚本的相对路径以仓库根目录为准。`pnpm import-prompts --dry-run` 可预览导入结果。`pnpm seed:validation-rag` 写入验证资料。`pnpm seed:demo` 会向配置的 PostgreSQL 和 MinIO 写入演示数据，优先复用已有的模板版本，缺少的模板以草稿导入，重复执行会复用已有演示套图。

## 生产部署

在根目录创建 `.env`，设置强密码 `AUTH_ADMIN_PASSWORD`，填入容器可访问的 PostgreSQL、MinIO 和 Redis 地址。Docker Desktop 访问宿主机可使用 `host.docker.internal`，容器内的 `127.0.0.1` 指向容器自身。生产编排只启动三个应用服务，数据库、对象存储与 Redis 需单独提供。

```bash
# 从仓库根目录分别构建三个镜像
docker build --target web -t pic-agent-web:latest .
docker build --target api -t pic-agent-api:latest .
docker build --target worker -t pic-agent-worker:latest .

# 也可直接使用 Compose 构建并启动
docker compose --env-file .env -f deploy/compose.prod.yaml up -d --build --wait
docker compose --env-file .env -f deploy/compose.prod.yaml logs worker
curl -fsS http://127.0.0.1:3001/api/auth/session
curl -fsS http://127.0.0.1:3001/create/suite
```

[生产编排](deploy/compose.prod.yaml) 先启动 API，执行 `db/migrations/` 下的 65 份 SQL。匿名探针 `GET /api/auth/session` 成功后启动 Worker 和 Web。Worker 日志出现 `PicAgent worker ready` 和四个队列名代表就绪。`GET /api/health` 需要登录。只有 Web 对宿主机映射 `127.0.0.1:3001:80`。Drone 按标签发布三个镜像，依次检查 API、Worker 和 Web，再更新外层网关。

`pnpm build` 按 TypeScript 项目引用顺序编译各包，再由 Vite 输出 `apps/web/dist/`。单独编译服务端用 `pnpm build:server`。`pnpm start` 只启动 `node apps/api/dist/index.js`，Worker 单独运行 `node apps/worker/dist/index.js`。两个 Node 镜像都不含 Web 构建产物。API 额外保留 `apps/web/public/viral-video/creators` 供系统达人肖像接口和视频提交读取。

### 模型归档

| 环境变量 | 作用 |
| --- | --- |
| `MODEL_ARCHIVE_MODE` | `off` 关闭本地归档。`metadata` 保存请求与响应 JSON，包括文件类型、大小等元数据。`full` 另外保存输入与输出图片文件。默认在生产环境使用 `off`，其他环境使用 `full`。 |
| `MODEL_ARCHIVE_DIR` | 归档根目录，默认为相对工作目录的 `var/model-archives`。在容器中启用归档并需要保留文件时，把可写持久卷挂载到这个目录。 |

### 反向代理

[Web 的 Nginx 配置](deploy/nginx/default.conf) 在同一域名下把 `/api/*` 转发至 `api:3001`，保留 HttpOnly Cookie 会话，关闭响应缓冲，支持视频 Range 206 与 ZIP 流式下载。Nginx 开启 gzip，入口与前端深链接返回 `index.html` 并要求重新验证（`no-cache`）。带八位哈希的 JS/CSS 缓存一年，其他 `/assets/` 和 `/viral-video/` 文件缓存一小时，缺失文件返回 404。`/assets` 是图片库页面。

各级网关都应允许 200 MiB 请求体。Web 的请求体读取和代理收发超时为 600 秒，外层网关还应预留传输时间。Fastify 按路由执行各自上限，例如复刻 200 MiB、商品信息卡创建和更新 100 MiB。

## 文档索引

- [领域词汇与当前共识](CONTEXT.md)
- [架构决策记录 (ADR 0001–0015)](docs/adr/)
- [Agent 协作规范](AGENTS.md)
- [生图模型渠道与能力实测记录](docs/image-models.md)
- [平台规范维护参考](docs/平台维护表-海外优先.md)
