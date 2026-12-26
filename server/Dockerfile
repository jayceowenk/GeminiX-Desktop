FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY server ./server
COPY src/config ./src/config
RUN npm run server:build && ./node_modules/.bin/esbuild server/index.ts --bundle --platform=node --format=esm --packages=external --outfile=server/service.mjs && ./node_modules/.bin/esbuild server/setup-prices.ts --bundle --platform=node --format=esm --packages=external --outfile=server/setup-prices.mjs && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production BIND_ADDRESS=0.0.0.0 PORT=8787 DATABASE_URL=file:/data/geminix.sqlite
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server/service.mjs /app/server/setup-prices.mjs /app/server/schema.sql ./server/
COPY --from=build /app/server/public ./server/public
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8787
CMD ["node", "server/service.mjs"]
