FROM node:22.15-alpine

WORKDIR /app

ARG APP_VERSION=
ARG APP_COMMIT_SHA=unknown
ARG APP_BUILD_TIME=

ENV NODE_ENV=production
ENV UPDATER_HOST=0.0.0.0
ENV UPDATER_PORT=9090
ENV ORBIT_UPDATER_VERSION=${APP_VERSION}
ENV ORBIT_UPDATER_COMMIT_SHA=${APP_COMMIT_SHA}
ENV ORBIT_UPDATER_BUILD_TIME=${APP_BUILD_TIME}

COPY docker-client.mjs updater-core.mjs self-replace.mjs server.mjs ./

EXPOSE 9090

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -T 4 -O /dev/null http://127.0.0.1:9090/health || exit 1

CMD ["node", "/app/server.mjs"]
