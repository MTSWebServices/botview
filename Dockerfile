FROM mcr.microsoft.com/playwright:v1.66.1-noble AS base

WORKDIR /app
COPY package*.json ./

FROM base AS development
RUN npm ci

COPY tsconfig*.json nest-cli.json vitest.config*.ts ./
COPY ./src ./src
COPY ./test ./test

RUN npm run test
RUN npm run test:e2e
RUN npm run build


FROM base AS production

ARG NODE_ENV=production
ENV NODE_ENV=${NODE_ENV}

RUN npm ci --omit=dev

COPY --from=development /app/dist ./dist

CMD ["node", "dist/main.js"]
