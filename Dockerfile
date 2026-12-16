# Dockerfile builds the production image in stages: it enables Corepack, installs production and full dependencies
# from the frozen lockfile with a cached pnpm store, runs the application build, and copies package.json, production
# dependencies, the build output, and the drizzle-kit configuration with the migrations into the runner, which runs
# `node build` on port 3000 and provides fly.toml's release command. The base image's Node version follows the
# development runtime through src/scripts/sync-node-version.ts.

FROM mirror.gcr.io/library/node:24.22.3-slim AS base
ENV NODE_ENV=production
WORKDIR /app

FROM base AS workspace
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable
COPY . /app
WORKDIR /app

FROM workspace AS prod-deps
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --prod --frozen-lockfile

FROM workspace AS build
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm run build

FROM base AS runner
COPY --from=workspace /app/package.json /app/package.json
COPY --from=prod-deps /app/node_modules /app/node_modules
COPY --from=build /app/build /app/build
COPY --from=workspace /app/drizzle.config.ts /app/drizzle.config.ts
COPY --from=workspace /app/migrations /app/migrations
EXPOSE 3000
CMD [ "node", "build" ]
