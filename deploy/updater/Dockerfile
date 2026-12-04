FROM node:22.15-alpine

WORKDIR /app

COPY docker-client.mjs updater-core.mjs server.mjs ./

ENV NODE_ENV=production
ENV UPDATER_HOST=0.0.0.0
ENV UPDATER_PORT=9090

EXPOSE 9090

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -T 4 -O /dev/null http://127.0.0.1:9090/health || exit 1

CMD ["node", "/app/server.mjs"]
