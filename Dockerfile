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
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM workspace AS runner
ENV NODE_ENV=production
RUN pnpm --filter @picagent/api... install --prod --frozen-lockfile
COPY --from=builder /app/packages/shared/dist packages/shared/dist
COPY --from=builder /app/packages/core/dist packages/core/dist
COPY --from=builder /app/apps/api/dist apps/api/dist
COPY --from=builder /app/apps/web/dist apps/web/dist
COPY --from=builder /app/db/migrations db/migrations

ENV HOST=0.0.0.0
ENV PORT=3001
EXPOSE 3001
EXPOSE 9464

CMD ["node", "apps/api/dist/index.js"]
