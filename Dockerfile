# Keep the tag equal to .bun-version; the build fails below if they differ.
FROM oven/bun:1.4.4 AS bun

FROM node:24-bookworm-slim

# Git (with CA certificates for HTTPS remotes) lets the Compose shell resolve the
# bind-mounted checkout's branch for docs links and run ordinary Git commands. The
# image itself still has no Git metadata (see .dockerignore).
RUN apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates git \
  && rm -rf /var/lib/apt/lists/*

# bunx is a symlink to the same binary; recreate it so `bunx ...` commands work.
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s bun /usr/local/bin/bunx

WORKDIR /app

COPY package.json .bun-version ./
RUN test "$(bun --version)" = "$(cat .bun-version)" \
  && npm install --global "$(node -p "require('./package.json').packageManager")"

COPY . .

# The image build has no Git metadata (see .dockerignore), so docs links during the
# oracle run intentionally target main. `export` scopes the override to this single
# RUN (an env prefix would only cover the first command): interactive Compose users
# keep their real branch, resolved from the bind-mounted checkout's Git.
RUN export GITHUB_BRANCH_NAME=main \
  && ./scripts/bootstrap.sh \
  # Keep this finite oracle representative; browser, docs and release work runs outside the build.
  # Lint runs before any build so it sees only committed sources (CI's lint job runs the same task).
  && pnpm run lint \
  && pnpm exec tsc -b packages/@livestore/livestore --pretty false \
  && pnpm --filter @livestore/common exec vitest run \
  && pnpm --filter livestore-example-web-todomvc run build \
  && pnpm --filter livestore-example-cloudflare-todomvc run build \
  && pnpm --filter @local/docs run check
