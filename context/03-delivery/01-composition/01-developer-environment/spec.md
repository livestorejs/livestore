# Developer Environment — Spec

This document specifies the development setup, the task registry, setup
readiness, and the cold-start gate. It builds on
[requirements.md](./requirements.md).

## Status

Draft.

## Scope

Defines: the toolchain and its pins, the bootstrap, the task registry, the
extra prerequisites of individual capabilities, the optional container
realization, the pre-commit hook, and the cold-start CI gate. Does not define:
individual example ports or production observability.

## Development Setup

There is one setup (LS.DEL.COMP.DEV-R09,
[decision 0004](./.decisions/0004-single-development-setup.md)):

| Tool    | Version                                        | Pinned by                        |
| ------- | ---------------------------------------------- | -------------------------------- |
| Node.js | major 24                                       | bootstrap check, CI `setup-node` |
| Bun     | exact version in `.bun-version` (`1.4.4`)      | `.bun-version`                   |
| pnpm    | exact version in `package.json#packageManager` | `package.json#packageManager`    |

JavaScript tools such as oxlint, oxfmt and tsgo are root `devDependencies`,
pinned by `pnpm-lock.yaml`. Nix is not part of the setup; it is needed only to
rebuild wa-sqlite.

`.bun-version` is the single Bun pin. CI reads it (`bun-version-file`), the
Dockerfile fails its build when the image's Bun differs from it, and the
bootstrap warns, without failing, when the local Bun differs.

## Bootstrap

`./scripts/bootstrap.sh` prepares a checkout:

1. It checks Node.js major 24, Bun, and the exact pnpm version, and fails
   before touching dependency state when one is missing or pnpm differs.
2. It runs `pnpm install --frozen-lockfile`.
3. When no Git hooks path is configured (or the hooks path is the retired
   `.git-hooks`), it sets `core.hooksPath` to `.githooks`, which enables the
   pre-commit hook. A contributor's own hooks path is left alone.

It never installs or upgrades tools globally. The bootstrap stays optional
(LS.DEL.COMP.DEV-R07): developers may run the equivalent install directly after
checking the same prerequisites. It establishes dependency readiness only; it
does not claim that TypeScript, tests, docs, or the full CI bar have passed.
Generated sources are committed, so they are ready on checkout; `pnpm run genie`
regenerates them after a `.genie.ts` edit and `pnpm run lint` catches stale
outputs. Setup does not run the TypeScript build; `pnpm run ts:check` stays an
explicit developer and CI gate, so source errors cannot block access to the
checkout ([decision 0001](./.decisions/0001-separate-readiness-from-validation.md),
LS.DEL.COMP.DEV-R01).

`.envrc` is optional direnv integration: it puts `scripts/bin` (with `mono`)
and the workspace binaries on `PATH` and loads git-ignored `.envrc.local`
overrides. Nothing requires direnv.

## Task Registry

The root `package.json` scripts, generated from `package.json.genie.ts`, are
the task registry. Contributors and CI run the same `pnpm run <task>`. Task
logic longer than one line lives in `scripts/tasks/*.sh`; TypeScript workflows
live in the `mono` CLI. `scripts/bin/mono` derives `WORKSPACE_ROOT` from its
own location and sets development defaults (for example `LS_DEV`, the local
OTEL endpoints, and the Playwright dev-server port) only where the caller has
not set them, so `mono` behaves the same from any shell, from CI, and from
`package.json` scripts. Run it as `pnpm mono …` or `scripts/bin/mono …`.

| Capability                            | Command                                                        | Extra prerequisite                                            |
| ------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------- |
| Install and enable the hook           | `./scripts/bootstrap.sh`                                       | —                                                             |
| Type check and lint (pre-commit gate) | `pnpm run check`                                               | —                                                             |
| Type check                            | `pnpm run ts:check`                                            | —                                                             |
| Lint, or fix and regenerate           | `pnpm run lint`, `pnpm run lint:fix`                           | —                                                             |
| Regenerate generated files            | `pnpm run genie`                                               | —                                                             |
| Unit tests                            | `pnpm run test:unit`                                           | —                                                             |
| Sync-provider tests                   | `pnpm run test:sync-provider <provider>`                       | —                                                             |
| Integration tests                     | `pnpm run test:integration <suite>`                            | Playwright Chromium for browser suites                        |
| Performance tests                     | `pnpm run test:perf`                                           | Playwright Chromium                                           |
| Docs                                  | `pnpm run docs:dev`, `docs:build`, `docs:deploy`               | Playwright Chromium for diagrams                              |
| Examples                              | `pnpm run examples:install`, `examples:build`, `examples:test` | Playwright Chromium for `examples:test`                       |
| wa-sqlite rebuild                     | `pnpm run wa-sqlite:build`                                     | Nix with flakes                                               |
| Releases                              | `pnpm run changeset:version`, `release:stable:dryrun`, …       | release credentials for publishing                            |
| Netlify infrastructure                | `pnpm run infra:netlify plan`                                  | `tofu` on `PATH`; Netlify login and `op-proxy`, or `TF_VAR_*` |
| Cold-start gate                       | `docker build .`                                               | Docker                                                        |

`pnpm run setup:browsers` installs Playwright's Chromium once. On Linux hosts
without the browser's system libraries, run
`pnpm --dir docs exec playwright install --with-deps chromium` instead, as CI
does. A command that lacks its extra prerequisite fails; it is not skipped or
approximated (LS.DEL.COMP.DEV-R04). There is no single task that runs every
test suite: run `pnpm run test:unit` plus the integration suites relevant to a
change.

`pnpm run lint` (`scripts/tasks/lint.sh`) is CI's `lint` job: formatting,
type-aware oxlint, generated-file freshness, circular imports, and Markdown
imports. `pnpm run lint:fix` formats, applies lint fixes and regenerates first,
then runs the remaining checks.

Committed SQLite distribution artifacts make ordinary use and TypeScript
changes possible without Nix. Rebuilding them runs `nix run .#build` in
`packages/@livestore/wa-sqlite`, whose flake owns the Emscripten build closure.

## Pre-commit Hook

`.githooks/pre-commit` runs `pnpm run check` (`ts:check` then `lint`), the
same gates as CI's type-check and lint jobs. The bootstrap enables it;
`git commit --no-verify` bypasses it once, and
`git config --unset core.hooksPath` disables it.

## Container Realization

The optional root `Dockerfile` is the executable cold-start contract and a
familiar alternative when host tooling is undesirable. It starts from the
official Node 24 image, copies the Bun binary from the official Bun image whose
tag must equal `.bun-version` (the build fails otherwise), installs the pnpm
version declared by `package.json#packageManager`, installs the Git CLI with CA
certificates, runs the bootstrap, and then runs a fixed set of checks:
`pnpm run lint`, the `@livestore/livestore` TypeScript build, the
`@livestore/common` unit tests, the web and Cloudflare TodoMVC example builds,
and the docs source check. It does not install Nix, a browser, Git history,
release credentials, or infrastructure tools.

Documentation source links resolve branch authority in this order:
`GITHUB_BRANCH_NAME`, `GITHUB_HEAD_REF`, `GITHUB_REF_NAME`, then the current
Git branch. Resolution fails with an actionable error when none is available.
Because the Docker context intentionally excludes Git metadata, the Dockerfile
explicitly sets `GITHUB_BRANCH_NAME=main` for its build; it does not hide that
authority in a source-code default. The image's Git CLI lets the Compose shell
resolve the bind-mounted checkout's branch instead. A linked Git worktree whose
common directory lies outside the bind mount cannot be resolved inside the
container; set `GITHUB_BRANCH_NAME` there.

The optional root `compose.yaml` makes the same image interactive. The `dev`
service bind-mounts the current checkout at `/workspace`, uses the caller's
`LOCAL_UID` and `LOCAL_GID` when supplied (with repository defaults for the
standard development host), and keeps package-manager state in a writable
temporary home. It intentionally declares no application ports. Because tools
write dependencies and build outputs through the bind mount, the checkout must
be exclusively owned by that developer or agent (LS.DEL.COMP.DEV-R06).

```bash
docker compose build
LOCAL_UID="$(id -u)" LOCAL_GID="$(id -g)" docker compose run --rm dev
./scripts/bootstrap.sh
```

## Cold-start CI Gate

The generated pull-request workflow contains an independent `minimal-dev` job
on a stock hosted Ubuntu runner. Its only preparation is checkout; `docker
build .` performs the gate. CI builds with `--output type=cacheonly`: every
Dockerfile step still runs from the same cold start, but the unused image is
not exported, because exporting the dependency layer cost more wall time than
the gate itself. The generated repository ruleset requires the stable
`minimal-dev` context. The Dockerfile, workflow generator, generated workflow,
and generated ruleset are reviewed together when the contract changes
(LS.DEL.COMP.DEV-R03, R05). The other CI jobs set up Node.js, Bun from
`.bun-version`, and pnpm directly, run `pnpm install --frozen-lockfile`, and
then call the same `pnpm run` tasks.

The format, lint, generated-file check, and Compose Git admissions of the gate
rest on [experiment 0004](./.experiments/0004-minimal-lint-and-compose-git.md).

## Setup Observability

Dedicated setup tracing (`otel:profile:setup`, `otel:verify:setup`) came from
effect-utils' observability module and was removed with it
([composition decision 0002](../.decisions/0002-self-owned-tooling.md)). There
is no setup tracing; the bootstrap prints the resolved toolchain versions.
