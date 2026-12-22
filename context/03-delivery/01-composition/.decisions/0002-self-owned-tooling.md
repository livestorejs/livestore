# 0002 — Own the tooling in the repository; contrib pins core as a submodule

Status: accepted (2026-12-21, decided with the maintainer after
`overengineeringstudio/effect-utils` became private). Supersedes
[0001](./0001-shared-tooling-consumption-channel.md).

## Context

Core consumed its tooling from `overengineeringstudio/effect-utils`: Nix-built
binaries (`genie`, `effect-tsgo`, `megarepo`, `ci-tools`, a custom oxlint),
devenv task modules, Genie helpers resolved through `#mr/effect-utils/...`, and
megarepo materialization of `repos/`. When effect-utils became private on
2026-12-06, every Nix CI job failed while fetching it, fork CI and external
contributors could not build the dev shell, and releases stopped.

## Decision

Core depends only on public inputs and on code it owns:

| Concern                 | Now                                                                   |
| ----------------------- | --------------------------------------------------------------------- |
| Dev shell               | devenv with nixpkgs and git-hooks only                                |
| Tasks                   | local modules under `nix/devenv-modules/tasks/local/`, same task names |
| pnpm                    | `nix/pnpm.nix`, the exact `packageManager` version                    |
| oxlint, oxfmt, tsgo     | root `devDependencies`, pinned by `pnpm-lock.yaml`                    |
| Custom lint rule        | vendored in `scripts/oxlint/`                                         |
| Playwright browsers     | nixpkgs `playwright-driver.browsers`                                  |
| Generated config        | `.genie.ts` sources plus LiveStore's small generator in `genie/`      |
| Release version stamp   | `scripts/src/shared/release-version-stamp.ts`                         |
| Test quarantine         | in-repo announce and ledger check (no `ci-tools`)                     |
| Megarepo                | removed; core records no other repository                             |

Contrib composes with core through a git submodule at `repos/livestore`,
pinned to a core commit, and reuses core's task modules and generator helpers
from it.

The source-policy CI check (which guarded first-party default refs in
`megarepo.lock` and Nix locks) has nothing left to guard and is removed along
with its required-check entry. The effect-utils Cachix publish job and the
dev-shell setup tracing are removed with their tooling.

## Alternatives considered

- **Make effect-utils public again.** Restores CI with no code change, but
  keeps every contributor's environment coupled to a repository LiveStore does
  not control.
- **Vendor effect-utils wholesale.** Tens of thousands of lines, most of it
  validation, megarepo, observability, and Buck support that LiveStore does not
  use.
- **Drop the generator and hand-maintain the outputs.** Loses the shared
  package/tsconfig/workflow consistency that the `.genie.ts` sources encode.
- **Contrib via a published core snapshot instead of a submodule.** Would
  break the live workspace links contrib development relies on
  (LS.DEL.COMP-R07).

## Consequences

- A fresh public clone installs, typechecks, regenerates, and tests
  (LS.DEL.COMP-R19); fork CI uses the same setup as maintainer CI.
- LiveStore owns the generator (`genie/lib/`) and must maintain it; it stays
  small because it only renders the files this repository generates.
- Generation-time validation from effect-utils (catalog duplicate and peer
  dependency checks) is gone; `pnpm install`, the type check, and CI remain the
  gates.
- Tool upgrades are ordinary dependency bumps: nixpkgs in `devenv.lock`, npm
  tools in `pnpm-lock.yaml`, pnpm in `nix/pnpm.nix` with `packageManager`.
