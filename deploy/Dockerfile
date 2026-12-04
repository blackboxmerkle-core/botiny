FROM node:24-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
# Build as the runtime user with COPY --chown, so no recursive chown of node_modules is needed
# (the old `chown -R node:node /app` layer stalled for minutes on overlayfs).
RUN mkdir -p /app/api && chown node:node /app /app/api
USER node
WORKDIR /app/api
COPY --chown=node:node api/package.json api/package-lock.json ./
# tsx is in devDependencies and is required at runtime
RUN npm ci --no-audit --no-fund && npm cache clean --force
WORKDIR /app
COPY --chown=node:node api /app/api
COPY --chown=node:node crawler /app/crawler
COPY --chown=node:node click-server /app/click-server
COPY --chown=node:node portal-app /app/portal-app
RUN ln -sfn /app/api/node_modules /app/crawler/node_modules
WORKDIR /app/api
ENV PORTAL_APP_DIR=/app/portal-app
ENV NODE_ENV=production
ENV PORT=8402
EXPOSE 8402
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=8 \
  CMD curl -sf http://127.0.0.1:8402/v1/health || exit 1
CMD ["npm", "start"]
