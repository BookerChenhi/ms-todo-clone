# Stage 1: Build web PWA + Node server bundle
FROM node:22-slim AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@12.21.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
COPY apps/server/package.json apps/server/

RUN pnpm install --frozen-lockfile --filter @todo/shared --filter @todo/web --filter @todo/server

COPY packages/shared packages/shared
COPY apps/web apps/web
COPY apps/server apps/server

RUN pnpm --filter @todo/web build && pnpm --filter @todo/server build

# Stage 2: Minimal production runtime (Node 22 built-in SQLite, zero native builds)
FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATA_DIR=/app/data
ENV WEB_DIST_DIR=/app/apps/web/dist
ENV MAX_ATTACHMENT_MB=25
ENV ENABLE_ICLOUD_SYNC=false

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=builder /app/apps/server/dist ./apps/server/dist
COPY --from=builder /app/apps/web/dist ./apps/web/dist

RUN mkdir -p /app/data
VOLUME ["/app/data"]
EXPOSE 3000

CMD ["node", "--no-warnings=ExperimentalWarning", "apps/server/dist/server.mjs"]
