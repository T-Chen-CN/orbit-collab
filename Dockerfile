FROM node:22-alpine AS base
ARG NPM_REGISTRY=
RUN apk add --no-cache libc6-compat openssl
RUN if [ -n "$NPM_REGISTRY" ]; then \
      export npm_config_registry="$NPM_REGISTRY" COREPACK_NPM_REGISTRY="$NPM_REGISTRY"; \
    fi \
  && corepack enable && corepack prepare pnpm@12.26.0 --activate
WORKDIR /app

FROM base AS deps
ARG NPM_REGISTRY=
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY prisma ./prisma
RUN if [ -n "$NPM_REGISTRY" ]; then \
      pnpm config set registry "$NPM_REGISTRY"; \
    fi \
  && pnpm install --frozen-lockfile

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
ENV NEXT_OUTPUT_STANDALONE=true
# Build-time placeholder only (runtime DATABASE_URL is injected via docker-compose / env)
RUN DATABASE_URL="postgresql://build:build@localhost:5432/orbit" ./node_modules/.bin/prisma generate
RUN ./node_modules/.bin/next build

FROM node:22-alpine AS migrator
ARG NPM_REGISTRY=
RUN apk add --no-cache libc6-compat openssl
COPY --from=deps /app/node_modules/prisma/package.json /tmp/prisma-pkg.json
RUN PRISMA_VER="$(node -p "require('/tmp/prisma-pkg.json').version")" \
  && if [ -n "$NPM_REGISTRY" ]; then export npm_config_registry="$NPM_REGISTRY"; fi \
  && npm install --prefix /opt/prisma --no-save --no-audit --no-fund "prisma@${PRISMA_VER}" \
  && rm -f /tmp/prisma-pkg.json

FROM node:22-alpine AS runner
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 orbit

ARG APP_VERSION=
ARG APP_COMMIT_SHA=unknown
ARG APP_BUILD_TIME=
ENV ORBIT_APP_VERSION=${APP_VERSION}
ENV ORBIT_COMMIT_SHA=${APP_COMMIT_SHA}
ENV ORBIT_BUILD_TIME=${APP_BUILD_TIME}

COPY --from=builder --chown=orbit:nodejs /app/.next/standalone ./
COPY --from=builder --chown=orbit:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=orbit:nodejs /app/prisma/schema.prisma ./prisma/schema.prisma
COPY --from=builder --chown=orbit:nodejs /app/prisma/migrations ./prisma/migrations
COPY --from=builder --chown=orbit:nodejs /app/prisma/bootstrap.mjs ./prisma/bootstrap.mjs
COPY --from=migrator --chown=orbit:nodejs /opt/prisma /opt/prisma
COPY --from=builder --chown=orbit:nodejs /app/deploy/docker-entrypoint.sh ./deploy/docker-entrypoint.sh

RUN sed -i 's/\r$//' ./deploy/docker-entrypoint.sh && chmod +x ./deploy/docker-entrypoint.sh

USER orbit
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

ENTRYPOINT ["./deploy/docker-entrypoint.sh"]
