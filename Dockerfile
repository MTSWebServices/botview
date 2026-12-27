FROM mcr.microsoft.com/playwright:v1.66.1-noble AS base

WORKDIR /app
COPY package*.json ./

FROM base AS dependencies
# The matching browser is already installed in the Playwright image.
RUN npm ci --ignore-scripts --no-audit --no-fund

FROM dependencies AS development
COPY tsconfig*.json nest-cli.json vitest.config*.ts ./
COPY ./src ./src
COPY ./test ./test

RUN npm run test:cov:all && npm run build

FROM dependencies AS runtime-dependencies
RUN npm prune --omit=dev --offline --ignore-scripts --no-audit --no-fund

FROM base AS production

ENV NODE_ENV=production BOTVIEW_CHROMIUM_SANDBOX=true

COPY --from=runtime-dependencies /app/node_modules ./node_modules
COPY --from=development /app/dist ./dist

USER pwuser
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "dist/main.js"]
