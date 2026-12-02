FROM node:24-bookworm-slim AS build

WORKDIR /workspace
RUN corepack enable

COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @lumatl/shared-types build
RUN pnpm --filter @lumatl/api-server build

FROM node:24-bookworm-slim

WORKDIR /workspace
ENV NODE_ENV=production
ENV LUMATL_MIGRATIONS_DIR=/workspace/apps/api-server/migrations

COPY --from=build /workspace/node_modules ./node_modules
COPY --from=build /workspace/apps/api-server/node_modules ./apps/api-server/node_modules
COPY --from=build /workspace/package.json ./package.json
COPY --from=build /workspace/apps/api-server/package.json ./apps/api-server/package.json
COPY --from=build /workspace/apps/api-server/dist ./apps/api-server/dist
COPY --from=build /workspace/apps/api-server/migrations ./apps/api-server/migrations
COPY --from=build /workspace/apps/web-site/release.json ./apps/web-site/release.json
COPY --from=build /workspace/packages/shared-types ./packages/shared-types

EXPOSE 4317
CMD ["node", "apps/api-server/dist/apps/api-server/src/server.js"]
