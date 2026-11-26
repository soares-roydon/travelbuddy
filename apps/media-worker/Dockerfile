# syntax=docker/dockerfile:1

FROM node:24-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
WORKDIR /app

FROM base AS builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/tsconfig.base.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY apps/media-worker/package.json apps/media-worker/

RUN pnpm install --frozen-lockfile --filter @travelbuddy/media-worker...

COPY packages/contracts/ packages/contracts/
COPY apps/media-worker/ apps/media-worker/

RUN pnpm --filter @travelbuddy/contracts build \
  && pnpm --filter @travelbuddy/media-worker build

FROM base AS runner
ENV NODE_ENV=production
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY apps/media-worker/package.json apps/media-worker/

RUN pnpm install --frozen-lockfile --prod --filter @travelbuddy/media-worker...

COPY --from=builder /app/packages/contracts/dist packages/contracts/dist
COPY --from=builder /app/packages/contracts/media packages/contracts/media
COPY --from=builder /app/apps/media-worker/dist apps/media-worker/dist

USER node
CMD ["node", "apps/media-worker/dist/index.js"]
