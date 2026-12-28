---
title: Minimal Setup
description: The lightweight setup for TypeScript-heavy LiveStore contributions.
---

Minimal Setup covers most TypeScript changes, stable core unit tests,
representative Vite and local Wrangler builds, docs source checks, formatting,
linting, and generated-file checks. Use the
[Full Setup (Nix + devenv)](./full-setup/) when your work needs browsers,
regenerated sources, a SQLite distribution rebuild, releases, infrastructure, or
final repository-wide validation.

## Install the toolchain

Install [Node.js 24](https://nodejs.org/en/download),
[Bun](https://bun.sh/docs/installation), and the pnpm version declared by
`package.json#packageManager` using the
[official pnpm installation options](https://pnpm.io/installation). Confirm the
tools resolved from your shell:

```bash
node --version
bun --version
pnpm --version
```

Then run the bootstrap from the repository root:

```bash
./scripts/bootstrap-minimal.sh
```

This is the recommended setup step for people and agents. It verifies the
Node.js major version, Bun, and the exact pnpm version, then runs a frozen
install, without installing or upgrading tools globally. If you prefer, run
the equivalent install yourself after checking the same prerequisites:

```bash
pnpm install --frozen-lockfile
```

## Validate your change

Setup only makes dependencies ready. Run the checks that match your work:

| Work              | Command                                                         |
| ----------------- | --------------------------------------------------------------- |
| Core TypeScript   | `pnpm exec tsc -b packages/@livestore/livestore --pretty false` |
| Stable core units | `pnpm --filter @livestore/common exec vitest run`               |
| Vite example      | `pnpm --filter livestore-example-web-todomvc run build`         |
| Cloudflare Worker | `pnpm --filter livestore-example-cloudflare-todomvc run build`  |
| Docs source       | `pnpm --filter @local/docs run check`                           |
| Generated files   | `bun genie/generate.ts --check`                                 |
| Format and lint   | See below                                                       |

Format and lint with the same binaries and flags the full setup uses:

```bash
pnpm exec oxfmt --check packages tests scripts docs .github
pnpm exec oxlint -c .oxlintrc.json --import-plugin --deny-warnings --type-aware --tsconfig tsconfig.dev.json packages tests scripts docs .github
```

Drop `--check` from the `oxfmt` command to apply formatting. The generated-file
check reports stale outputs without writing them. Regenerating after a
`.genie.ts` edit, the circular-import check, and Nix formatting need the full
setup, where `devenv tasks run lint:full` runs the complete lint gate.

Before a maintainer-ready handoff, use the full setup for any required checks
outside this section and rely on the complete CI bar.

## Docker (optional)

Docker provides a familiar, known-good realization and is also the CI
regression oracle for this lane:

```bash
docker compose build
LOCAL_UID="$(id -u)" LOCAL_GID="$(id -g)" docker compose run --rm development
```

The image ships its install under `/app`, while Compose bind-mounts your fresh
checkout at `/workspace`. Prepare the mounted checkout once inside the container
before working in it:

```bash
./scripts/bootstrap-minimal.sh
```

Compose bind-mounts the source tree. Use an exclusive checkout and do not run
host and container installs concurrently. The image includes Git so docs links
resolve from your checkout's branch; in a linked Git worktree, whose repository
metadata lives outside the mount, set `GITHUB_BRANCH_NAME` instead. The image
intentionally omits browsers, Nix, release state, and infrastructure tools.
