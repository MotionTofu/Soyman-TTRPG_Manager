# Собранные JS и клиент. Нативные модули устанавливаются заново для Linux.
FROM node:24-bookworm AS deps
WORKDIR /opt/soyman
COPY shared/package.json shared/
COPY shared/dist shared/dist
COPY client/vendor/*.tgz client/vendor/
COPY server/package*.json server/
RUN npm --prefix server ci --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim
WORKDIR /opt/soyman
COPY --from=deps /opt/soyman/shared shared
COPY --from=deps /opt/soyman/server server
COPY server/dist server/dist
COPY server/copies.cjs server/protect.cjs server/
COPY client/dist client/dist
ENV NODE_ENV=production CONFIG_DIR=/data PORT=3001 SOYMAN_CONTAINER_LISTEN=1
RUN mkdir /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3001
CMD ["node","server/dist/index.js"]
