FROM node:22.15-alpine AS base
ARG NPM_REGISTRY=
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app
COPY package.json ./
RUN if [ -n "$NPM_REGISTRY" ]; then \
      export npm_config_registry="$NPM_REGISTRY" COREPACK_NPM_REGISTRY="$NPM_REGISTRY"; \
    fi \
  && PM="$(node -p "require('./package.json').packageManager || 'pnpm@12.26.0'")" \
  && corepack enable && corepack prepare "$PM" --activate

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

ARG APP_VERSION=
ARG APP_COMMIT_SHA=unknown
ARG APP_BUILD_TIME=
ENV ORBIT_APP_VERSION=${APP_VERSION}
ENV ORBIT_COMMIT_SHA=${APP_COMMIT_SHA}
ENV ORBIT_BUILD_TIME=${APP_BUILD_TIME}

# Keep application artifacts owned by root:root (read-only for runtime USER orbit)
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/prisma/schema.prisma ./prisma/schema.prisma
COPY --from=builder /app/prisma/migrations ./prisma/migrations
COPY --from=builder /app/prisma/bootstrap.mjs ./prisma/bootstrap.mjs
COPY --from=migrator /opt/prisma /opt/prisma
COPY --from=builder /app/deploy/docker-entrypoint.sh ./deploy/docker-entrypoint.sh

RUN sed -i 's/\r$//' ./deploy/docker-entrypoint.sh \
  && chmod 755 ./deploy/docker-entrypoint.sh \
  && mkdir -p /app/.next/cache \
  && chown orbit:nodejs /app/.next/cache

USER orbit
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -T 4 -O /dev/null http://127.0.0.1:3000/api/health || exit 1

ENTRYPOINT ["./deploy/docker-entrypoint.sh"]
