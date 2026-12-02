FROM node:24-bookworm-slim AS build

WORKDIR /workspace
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
ARG NEXT_PUBLIC_LUMATL_API_URL=https://api.lumatl.ru
ENV NEXT_PUBLIC_LUMATL_API_URL=${NEXT_PUBLIC_LUMATL_API_URL}
RUN pnpm --filter @lumatl/admin-panel build

FROM node:24-bookworm-slim

WORKDIR /workspace/apps/admin-panel
ENV NODE_ENV=production
RUN corepack enable
COPY --from=build /workspace/node_modules /workspace/node_modules
COPY --from=build /workspace/apps/admin-panel/node_modules /workspace/apps/admin-panel/node_modules
COPY --from=build /workspace/apps/admin-panel/package.json ./
COPY --from=build /workspace/apps/admin-panel/.next ./.next

EXPOSE 3000
CMD ["pnpm", "exec", "next", "start", "-p", "3000", "-H", "0.0.0.0"]
