# SudoHook, self-hosted: Cloudflare's open-source workerd runtime (through wrangler) + a small proxy and clock.
# Build: docker build -t sudohook .     Run: see docker-compose.yml and README.md
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production WRANGLER_SEND_METRICS=false CI=1 DATA_DIR=/data PORT=8787
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
# Dev dependencies are needed: wrangler + workerd run the app.
RUN npm ci --include=dev --no-audit --no-fund && npm cache clean --force
COPY . .
RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD node -e "fetch('http://127.0.0.1:8787/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "scripts/selfhost.mjs"]
