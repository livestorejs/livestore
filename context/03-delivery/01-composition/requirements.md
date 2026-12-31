# Delivery Composition — Requirements

Role: owns how the two repositories compose into one workspace — package
ownership, pinning semantics, dev-time dependency resolution, shared
tooling and CI composition, docs-site composition, routing, and history
preservation.

## Context

Builds on the parent [requirements.md](../requirements.md). IDs re-homed
2026-07-16 from the former flat `LS.DEL-*` set: A02→A01, A03→A02, A04→A03,
A05→A04; T01→T01, T03→T02, T04→T03; R04→R01, R05→R02, R06→R03, R07→R04,
R08→R05, R09→R06, R10→R07, R12→R08, R16→R09, R17→R10, R18→R11, R19→R12,
R20→R13, R21→R14, R22→R15, R23→R16, R24→R17; DQ1→DQ1, DQ3→DQ2.

## Assumptions

- **LS.DEL.COMP-A01 Self-owned tooling source:** Core owns its tooling: the
  toolchain is Node.js, Bun, and pnpm at versions pinned in the repository, JS
  tools are lockfile-pinned `devDependencies`, the wa-sqlite build uses public
  Nix inputs only, and generated config comes from LiveStore's own generator
  under `genie/`. Contrib reuses core's tooling through its core checkout.
- **LS.DEL.COMP-A02 Core checkout in contrib:** Contrib checks out core as a
  git submodule at `repos/livestore`, a real directory that Bun, pnpm, the
  generator, Astro/Starlight, and TypeDoc read directly.
- **LS.DEL.COMP-A03 Relative generator imports:** `.genie.ts` sources import
  generator helpers by relative path. Contrib's sources reach core's helpers
  through `repos/livestore/genie/...`.
- **LS.DEL.COMP-A04 Single docs site:** `docs.livestore.dev` is the canonical
  documentation entry point for every published `@livestore/*` package.

## Acceptable Tradeoffs

- **LS.DEL.COMP-T01 One-way composition:** Only contrib records the other
  repository. Core CI therefore cannot see a contrib breakage caused by a core
  change until contrib bumps its core pin.
- **LS.DEL.COMP-T02 Writable core checkout:** Contrib development and CI use
  a writable core checkout because pnpm writes `node_modules` into workspace
  package directories.
- **LS.DEL.COMP-T03 Docs source can lag package ownership:** Contrib package
  docs may remain sourced from the core docs tree while TypeDoc/code entry
  points read contrib package source from a contrib checkout. Full
  docs-source ownership can move later.

## Requirements

### Must Define Package Ownership

- **LS.DEL.COMP-R01 Core package set:** Core owns the engine, shared
  foundations, primary framework integration, primary browser/Cloudflare
  adapters, Cloudflare sync, and shared framework primitives.
- **LS.DEL.COMP-R02 Contrib package set:** Contrib owns selected framework
  integrations, additional platform adapters, additional sync providers,
  devtools surfaces, GraphQL integration, CLI, and their examples.
- **LS.DEL.COMP-R03 Routing by owner:** Package-scoped issues, pull requests,
  tests, and release responsibility route to the repository that owns the
  package.

### Must Compose Without Lock Ratchet

- **LS.DEL.COMP-R04 Pinned core in contrib:** Contrib's `repos/livestore`
  submodule pins core to a deterministic commit for development and CI.
- **LS.DEL.COMP-R05 No contrib pin in core:** Core records no contrib revision,
  so the repositories never need coordinated pin bumps. Anything in core that
  reads contrib fetches contrib's default branch when it runs.
- **LS.DEL.COMP-R06 No implicit cross-repo lock mutation:** CI in one
  repository does not mutate the other repository's lockfile.

### Must Resolve Dependencies Consistently In Development

- **LS.DEL.COMP-R07 Workspace links during development:** Contrib packages
  resolve core package dependencies through `repos/livestore` workspace
  links, not npm.
- **LS.DEL.COMP-R08 No duplicate LiveStore identities:** Live development
  workspaces avoid pnpm settings that make TypeScript see duplicated
  `@livestore/*` package identities through injected and source workspace
  views.

### Must Share Tooling

- **LS.DEL.COMP-R09 Same toolchain and tasks:** Contrib uses core's toolchain
  pins and task definitions from its core checkout rather than keeping
  copies.
- **LS.DEL.COMP-R10 Shared genie helpers, local ownership manifests:**
  Contrib's generated workspace, package, TypeScript, lint/format, CI,
  labels, and repo settings files are composed from core's generator helpers
  rather than handwritten copies. Final contrib package and example
  membership is owned by contrib, not by core's package topology.
- **LS.DEL.COMP-R11 Contrib-specific CI identifiers:** Contrib CI uses
  contrib-scoped cache, Cachix, and pnpm state identifiers even when it
  reuses core's setup atoms.
- **LS.DEL.COMP-R12 Same lint and format policy:** Contrib derives oxlint and
  oxfmt configuration from the same base policy as core.

### Must Preserve Unified Documentation

Interacts with `../../04-docs/`.

- **LS.DEL.COMP-R13 Single docs URL:** `docs.livestore.dev` remains the only
  public docs URL for LiveStore packages. `refines: LS-R16`
- **LS.DEL.COMP-R14 Unified docs navigation and search:** Core and contrib
  package docs render in one sidebar and one search index.
  `refines: LS-R16`
- **LS.DEL.COMP-R15 Docs build fetches contrib:** Core's docs build fetches
  contrib before reading contrib TypeDoc entry points or docs content.

### Must Preserve History

- **LS.DEL.COMP-R16 Package history retained:** Contrib package directories
  preserve relevant pre-move commit history through filtered history import.
- **LS.DEL.COMP-R17 Source commit traceability:** The history import records
  the source core commit used to establish contrib ownership.

### Must Keep The Development Setup Diagnostic

- **LS.DEL.COMP-R18 Readiness before validation:** Setting up a checkout with
  the supported development setup establishes dependency and generated-source
  readiness without requiring full source validation. TypeScript build and check tasks
  remain explicit developer and CI gates. Refined by
  [01-developer-environment](./01-developer-environment/requirements.md).

### Must Stay Self-Contained

- **LS.DEL.COMP-R19 Core works from a fresh public clone:** A fresh clone of
  core installs dependencies, typechecks, regenerates its generated files, and
  runs its test lanes using only public inputs and code in the repository,
  for maintainers, external contributors, and fork CI alike. Adopted
  2026-12-21, superseding the 2026-07-27 effect-utils consumption channel; see
  [.decisions/0002-self-owned-tooling.md](./.decisions/0002-self-owned-tooling.md).
