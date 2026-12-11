# syntax=docker/dockerfile:1
FROM node:22-slim AS builder
WORKDIR /app
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
COPY package.json package-lock.json vite.config.mjs tsconfig.json ./
RUN npm ci
COPY renderer ./renderer
RUN npm run build

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3847 \
    SB_DATA_DIR=/data \
    ELECTRON_SKIP_BINARY_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist-renderer ./dist-renderer
COPY electron ./electron
COPY server ./server
COPY scripts/preview-data ./scripts/preview-data
COPY tests/fixtures/bin ./tests/fixtures/bin
RUN mkdir -p /data && chown -R node:node /app /data
USER node
VOLUME ["/data"]
EXPOSE 3847
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3847) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "server/index.cjs"]
