# Developer Environment — Spec

This document specifies Minimal Setup and Full Setup (Nix + devenv), shell
readiness, and setup diagnostics. It builds on
[requirements.md](./requirements.md).

## Status

Draft.

## Scope

Defines: the two development setups, automatic full-shell setup, explicit
source-validation gates, and setup profiling. Does not
define: individual example ports or production observability.

## Development Setups

```text
exclusive checkout
  |
  +-- Minimal Setup -- bootstrap -- host-native default
  |                  `- Docker ---- finite oracle + optional Compose shell
  |
  `-- Full Setup (Nix + devenv) -- dependencies + generated sources
                                  `- browsers, WASM, release, infrastructure
```

Minimal Setup targets the TypeScript-heavy majority of
contributions. This is a design target informed by contributor experience, not
a measured coverage percentage. Full Setup (Nix + devenv) remains the holistic authority
for runtime, build and development dependencies, and the final CI bar. The two
setups share the committed pnpm lockfile and source tree; they do not claim
identical tool closures
([decision 0003](./.decisions/0003-two-development-lanes.md)).

| Capability                                         | Minimal Setup | Full Setup (Nix + devenv) |
| -------------------------------------------------- | ------------- | ------------------------- |
| Frozen workspace install                           | Required      | Required                  |
| Reference-aware TypeScript build                   | Required      | Required                  |
| Stable core unit tests                             | Required      | Required                  |
| Vite application build                             | Required      | Required                  |
| Local Wrangler build                               | Required      | Required                  |
| Docs source check                                  | Required      | Required                  |
| Format and type-aware lint (oxfmt, oxlint)         | Required      | Required                  |
| Generated-file freshness check                     | Required      | Required                  |
| Use committed SQLite distribution                  | Required      | Required                  |
| Browser and Playwright tests                       | Not provided  | Required                  |
| Full docs build, including diagrams                | Not provided  | Required                  |
| Genie regeneration                                 | Not provided  | Required                  |
| Circular-import and Nix lint (rest of `lint:full`) | Not provided  | Required                  |
| wa-sqlite rebuild                                  | Not provided  | Required                  |
| Release and infrastructure operations              | Not provided  | Required                  |

## Minimal Setup

The recommended host-native setup step is `scripts/bootstrap-minimal.sh`. It
verifies Node.js major 24, Bun, and the exact pnpm version declared by
`package.json#packageManager`, then runs a frozen workspace install. It never
installs or upgrades tools globally. Bun 1.3.13 is the known-good version in
the Docker oracle; the host admission contract requires Bun to be present but
does not impose that exact version.

The bootstrap stays optional (LS.DEL.COMP.DEV-R07): developers may run the
equivalent install directly after checking the same prerequisites. The
bootstrap establishes dependency readiness only; it does not claim that
TypeScript, tests, docs, or the full CI bar have passed.

The format, lint, and generated-file rows use the same repository-pinned
binaries and flags as the corresponding Full Setup tasks (`lint:check:format`,
`lint:check:oxlint`, `lint:check:genie`); only their invocation differs.
`bun genie/generate.ts --check` reports stale outputs without writing them.
Regenerating after a `.genie.ts` edit, the circular-import check, and Nix
formatting remain Full Setup work, so `devenv tasks run lint:full` stays the
complete lint gate.

Committed SQLite distribution artifacts make ordinary use and TypeScript
changes possible. Rebuilding those artifacts crosses into Full Setup (Nix + devenv)
because Nix/Emscripten owns that build closure.

The optional root `Dockerfile` is the executable cold-start contract and a
familiar alternative when host tooling is undesirable. It starts from the
official Node 24 image, copies the Bun binary from the pinned official Bun
image, installs the pnpm version declared by `package.json#packageManager`
directly, installs the Git CLI with CA certificates, invokes the shared
bootstrap, and runs every Minimal Setup check in the table above. It does not
install Nix, a browser, Git history, release credentials, or infrastructure
tools.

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
be exclusively owned by that developer or agent.

```bash
docker compose build
LOCAL_UID="$(id -u)" LOCAL_GID="$(id -g)" docker compose run --rm dev
./scripts/bootstrap-minimal.sh
```

The generated pull-request workflow contains an independent `minimal-dev` job
on a stock hosted Ubuntu runner. Its only preparation is checkout; `docker
build .` performs the gate. CI builds with `--output type=cacheonly`: every
Dockerfile step still runs from the same cold start, but the unused image is
not exported, because exporting the dependency layer cost more wall time than
the gate itself. The generated repository ruleset requires the
stable `minimal-dev` context. The Dockerfile, workflow generator, generated
workflow, and generated ruleset are reviewed together when the contract
changes (LS.DEL.COMP.DEV-R03, R05, R06).

The boundary is intentionally finite. Requests to add another tool or special
case first become clean-environment experiments; recurring contributor friction
is evidence for revising the boundary rather than triggering ad hoc expansion
(LS.DEL.COMP.DEV-R08). The format, lint, generated-file check, and Compose Git
admissions rest on
[experiment 0004](./.experiments/0004-minimal-lint-and-compose-git.md).

## Full Setup (Nix + devenv)

Full Setup (Nix + devenv) begins with `devenv shell`. It owns browser installation, full
docs rendering, Genie and other generated sources, wa-sqlite's Nix/Emscripten
build, release workflows, infrastructure checks, and repository-wide parity.
Failing a portable command because one of these capabilities is absent is an
escalation signal, not permission to skip or approximate the check
(LS.DEL.COMP.DEV-R04).

## Full Setup (Nix + devenv) Shell Readiness

Shell entry establishes dependency readiness through `pnpm:install` (the
`setup:run` task, which warns instead of failing). Generated sources are
committed, so they are ready on checkout; `dt genie:run` regenerates them after
a `.genie.ts` edit and `lint:check:genie` catches stale outputs. Shell entry
does not run the full TypeScript build.
TypeScript validation remains an explicit `ts:build` / `ts:check` gate in
developer and CI workflows, so source errors cannot delay or block access to
the diagnostic environment
([decision 0001](./.decisions/0001-separate-readiness-from-validation.md)).

## Setup Observability

Dedicated setup tracing (`otel:profile:setup`, `otel:verify:setup`) came from
effect-utils' observability module and was removed with it
([composition decision 0002](../.decisions/0002-self-owned-tooling.md)).
For ad hoc profiling, devenv's native `--trace-to` instrumentation still
records evaluation, scheduling, and task spans; keep such captures under the
ignored `tmp/` tree.
