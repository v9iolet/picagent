FROM node:22-alpine AS workspace
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/api/patches apps/api/patches
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/

FROM workspace AS builder
RUN --mount=type=cache,id=picagent-tools,target=/root/.cache \
    --mount=type=cache,id=picagent-pnpm,target=/pnpm/store \
    pnpm install --store-dir /pnpm/store --frozen-lockfile
COPY . .
RUN --mount=type=cache,id=picagent-tools,target=/root/.cache pnpm build

FROM nginx:alpine AS web
COPY --from=builder /app/apps/web/dist/ /usr/share/nginx/html/
COPY deploy/nginx/default.conf /etc/nginx/conf.d/default.conf
EXPOSE 80

FROM workspace AS image-runtime
# Sharp uses Pango for the same CJK and Latin typography on API and worker.
RUN apk add --no-cache font-noto-cjk font-noto

FROM image-runtime AS api
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001
# Reuse Corepack and pnpm without shipping their caches in the Node images.
RUN --mount=type=cache,id=picagent-tools,target=/root/.cache \
    --mount=type=cache,id=picagent-pnpm,target=/pnpm/store \
    pnpm --filter @picagent/api... install --store-dir /pnpm/store --prod --frozen-lockfile
COPY --from=builder /app/packages/shared/dist packages/shared/dist
COPY --from=builder /app/packages/core/dist packages/core/dist
COPY --from=builder /app/apps/api/dist apps/api/dist
COPY db/migrations db/migrations
COPY apps/web/public/viral-video/creators apps/web/public/viral-video/creators
USER node
EXPOSE 3001 9464
CMD ["node", "apps/api/dist/index.js"]

FROM image-runtime AS worker
ENV NODE_ENV=production
RUN --mount=type=cache,id=picagent-tools,target=/root/.cache \
    --mount=type=cache,id=picagent-pnpm,target=/pnpm/store \
    pnpm --filter @picagent/worker... install --store-dir /pnpm/store --prod --frozen-lockfile
COPY --from=builder /app/packages/shared/dist packages/shared/dist
COPY --from=builder /app/packages/core/dist packages/core/dist
COPY --from=builder /app/apps/worker/dist apps/worker/dist
USER node
CMD ["node", "apps/worker/dist/index.js"]
