# syntax=docker/dockerfile:1.7
FROM node:22.15-alpine AS base
ARG NPM_REGISTRY=
ARG PNPM_VERSION=12.26.0
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app
RUN if [ -n "$NPM_REGISTRY" ]; then \
      export npm_config_registry="$NPM_REGISTRY"; \
    fi \
  && npm install -g "pnpm@${PNPM_VERSION}" \
  && pnpm --version

FROM base AS deps
ARG NPM_REGISTRY=
# Fetch store strictly from lockfile first so bumping package.json "version" never invalidates downloads
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=orbit-pnpm-store,target=/root/.local/share/pnpm/store \
  if [ -n "$NPM_REGISTRY" ]; then \
    pnpm config set registry "$NPM_REGISTRY"; \
  fi \
  && pnpm config set store-dir /root/.local/share/pnpm/store \
  && pnpm fetch --frozen-lockfile
COPY package.json ./
RUN --mount=type=cache,id=orbit-pnpm-store,target=/root/.local/share/pnpm/store \
  pnpm config set store-dir /root/.local/share/pnpm/store \
  && pnpm install --frozen-lockfile --prefer-offline

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY prisma/schema.prisma ./prisma/schema.prisma

ENV NEXT_TELEMETRY_DISABLED=1
ENV NEXT_OUTPUT_STANDALONE=true
# Generate Prisma Client before copying app source so UI/server edits reuse this layer
RUN DATABASE_URL="postgresql://build:build@localhost:5432/orbit" ./node_modules/.bin/prisma generate
COPY . .
RUN --mount=type=cache,id=orbit-next-cache,target=/app/.next/cache \
  ./node_modules/.bin/next build

# Extract lockfile-verified Prisma CLI and its exact transitive .pnpm closure from deps
# (zero network access; eliminates unpinned/lockfile-free npm install during image build)
FROM node:22.15-alpine AS migrator
RUN apk add --no-cache libc6-compat openssl
COPY --from=deps /app/node_modules /deps/node_modules
RUN set -eu; \
  mkdir -p /opt/prisma/node_modules/.pnpm /opt/prisma/node_modules/.bin; \
  PRISMA_STORE_DIR="$(node -e ' \
    const fs = require("fs"), path = require("path"); \
    const srcNm = "/deps/node_modules", srcPnpm = path.join(srcNm, ".pnpm"); \
    const visited = new Set(); \
    const collect = (dir) => { \
      if (visited.has(dir)) return; \
      visited.add(dir); \
      const nm = path.join(srcPnpm, dir, "node_modules"); \
      if (!fs.existsSync(nm)) return; \
      const scan = (d) => { \
        for (const e of fs.readdirSync(d, { withFileTypes: true })) { \
          const full = path.join(d, e.name); \
          if (e.name.startsWith("@") && e.isDirectory()) { scan(full); continue; } \
          if (fs.lstatSync(full).isSymbolicLink()) { \
            const real = fs.realpathSync(full); \
            if (real.startsWith(srcPnpm + path.sep)) { \
              const dep = real.slice(srcPnpm.length + 1).split(path.sep)[0]; \
              if (!dep.startsWith("typescript@")) collect(dep); \
            } \
          } \
        } \
      }; \
      scan(nm); \
    }; \
    const prismaReal = fs.realpathSync(path.join(srcNm, "prisma")); \
    const root = prismaReal.slice(srcPnpm.length + 1).split(path.sep)[0]; \
    collect(root); \
    fs.writeFileSync("/tmp/prisma-dirs.txt", [...visited].join("\n") + "\n"); \
    process.stdout.write(root); \
  ')"; \
  while IFS= read -r dir; do \
    [ -n "$dir" ] && cp -a "/deps/node_modules/.pnpm/${dir}" "/opt/prisma/node_modules/.pnpm/${dir}"; \
  done < /tmp/prisma-dirs.txt; \
  rm -f /tmp/prisma-dirs.txt "/opt/prisma/node_modules/.pnpm/${PRISMA_STORE_DIR}/node_modules/typescript"; \
  ln -s ".pnpm/${PRISMA_STORE_DIR}/node_modules/prisma" /opt/prisma/node_modules/prisma; \
  ln -s "../prisma/build/index.js" /opt/prisma/node_modules/.bin/prisma; \
  chmod +x /opt/prisma/node_modules/prisma/build/index.js; \
  CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1 /opt/prisma/node_modules/.bin/prisma --version

FROM node:22.15-alpine AS runner
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV CHECKPOINT_DISABLE=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 orbit

# Place rarely changing layers first so GHCR reuses them across releases
COPY --from=migrator /opt/prisma /opt/prisma
COPY --from=builder /app/prisma/schema.prisma ./prisma/schema.prisma
COPY --from=builder /app/prisma/migrations ./prisma/migrations
COPY --from=builder /app/prisma/bootstrap.mjs ./prisma/bootstrap.mjs
COPY --from=builder /app/deploy/docker-entrypoint.sh ./deploy/docker-entrypoint.sh

RUN sed -i 's/\r$//' ./deploy/docker-entrypoint.sh \
  && chmod 755 ./deploy/docker-entrypoint.sh \
  && mkdir -p /app/.next/cache \
  && chown orbit:nodejs /app/.next/cache

# Keep application artifacts owned by root:root (read-only for runtime USER orbit)
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static

# Place per-release metadata ENV last so changing APP_BUILD_TIME never busts file layers
ARG APP_VERSION=
ARG APP_COMMIT_SHA=unknown
ARG APP_BUILD_TIME=
ENV ORBIT_APP_VERSION=${APP_VERSION}
ENV ORBIT_COMMIT_SHA=${APP_COMMIT_SHA}
ENV ORBIT_BUILD_TIME=${APP_BUILD_TIME}

USER orbit
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -T 4 -O /dev/null http://127.0.0.1:3000/api/health || exit 1

ENTRYPOINT ["./deploy/docker-entrypoint.sh"]
