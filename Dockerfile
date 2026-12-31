# The base image's Node version follows the development runtime through src/scripts/sync-node-version.ts.
# `build/migrate.js` provides fly.toml's release command without `node_modules`.

FROM mirror.gcr.io/library/node:26.15.1-slim AS base
ENV NODE_ENV=production
WORKDIR /app

FROM base AS workspace
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable
COPY . /app
WORKDIR /app

FROM workspace AS build
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm run build

FROM base AS runner
COPY --from=workspace /app/package.json /app/package.json
COPY --from=build /app/build /app/build
COPY --from=workspace /app/migrations /app/migrations
EXPOSE 3000
CMD [ "node", "build" ]
