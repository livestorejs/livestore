# Delivery Composition — Spec

This document specifies how the two repositories compose into one workspace.
It builds on [requirements.md](./requirements.md).

## Status

Draft — the composition contract below is active.

## Scope

Defines: repository topology, package ownership, pinning semantics,
dev-time dependency resolution, shared tooling/CI composition, docs-site
composition, routing, history preservation. Does not define: release and
publish-time mechanics ([../02-release/](../02-release/spec.md)) or artifact
flows ([../03-artifacts/](../03-artifacts/spec.md)).

## Repository Topology

```
livestorejs/livestore                         livestorejs/livestore-contrib
core source of truth                          contrib source of truth

packages/@livestore/*                         packages/@livestore/*
docs/                                         examples/
genie/   (generator + helpers)                repos/livestore  (git submodule, pinned)
scripts/ (bootstrap, tasks, mono CLI)
```

The composition is one-way:

| Edge            | Pinning            | Purpose                                  |
| --------------- | ------------------ | ---------------------------------------- |
| contrib -> core | pinned (submodule) | deterministic contrib development and CI |
| core -> contrib | none               | core never records a contrib revision    |

Contrib bumps its core pin by updating the submodule; core never needs to
change for that, and nothing in core pins contrib. This satisfies
LS.DEL.COMP-R04–R06.

## Package Ownership

| Package              | Owner   | Reason                                                    |
| -------------------- | ------- | --------------------------------------------------------- |
| `livestore`          | core    | Engine root                                               |
| `common`             | core    | Engine internals                                          |
| `common-cf`          | core    | Cloudflare engine internals                               |
| `utils`              | core    | Shared utility surface                                    |
| `utils-dev`          | core    | Shared test infrastructure                                |
| `peer-deps`          | core    | Catalog management                                        |
| `react`              | core    | Primary framework integration                             |
| `adapter-web`        | core    | Primary browser adapter                                   |
| `adapter-cloudflare` | core    | Primary production adapter                                |
| `sync-cf`            | core    | Primary sync provider                                     |
| `sqlite-wasm`        | core    | SQLite browser surface                                    |
| `wa-sqlite`          | core    | Vendored SQLite                                           |
| `webmesh`            | core    | Cross-worker mesh primitive                               |
| `framework-toolkit`  | core    | Shared primitive imported by React and contrib frameworks |
| `svelte`             | contrib | Framework integration                                     |
| `solid`              | contrib | Framework integration                                     |
| `adapter-node`       | contrib | Node platform adapter                                     |
| `adapter-expo`       | contrib | Expo platform adapter                                     |
| `devtools-expo`      | contrib | Expo devtools surface                                     |
| `sync-electric`      | contrib | Additional sync provider                                  |
| `sync-s2`            | contrib | Additional sync provider                                  |
| `graphql`            | contrib | Optional integration                                      |
| `cli`                | contrib | Scaffolding and MCP server                                |

`@livestore/effect-playwright` is a private core test helper and not part of
either repository's published package set.

## Development Dependency Resolution

Contrib's root workspace includes both local contrib packages and the core
packages from its `repos/livestore` submodule:

```yaml
packages:
  - packages/@livestore/*
  - repos/livestore/packages/@livestore/*
  - repos/livestore/packages/@local/*
```

A contrib package can declare:

```json
{
  "dependencies": {
    "@livestore/framework-toolkit": "workspace:*",
    "@livestore/livestore": "workspace:*"
  }
}
```

After `git submodule update --init` and `pnpm install`, pnpm resolves those
dependencies as `link:` entries into `repos/livestore/...`. The install must
run against a writable checkout because pnpm may write `node_modules` into
workspace package directories (LS.DEL.COMP-T02).

The live root workspace disables injected workspace package snapshots:

```yaml
injectWorkspacePackages: false
packageImportMethod: auto
```

Generated package-closure projections may still use injected snapshots for
Nix/FOD dependency preparation. The distinction prevents duplicate LiveStore
package identities in the live TypeScript workspace (LS.DEL.COMP-R08) while
preserving prepared dependency determinism. Live roots keep their dependency
graphs and `node_modules/.pnpm` virtual stores root-local while reusing the
host-user pnpm store.

Publish-time rewriting of `workspace:*` to exact versions is
[../02-release/](../02-release/spec.md)'s contract.

## Tooling Ownership

Core owns its tooling and depends only on public inputs (LS.DEL.COMP-A01,
LS.DEL.COMP-R19, [decision 0002](./.decisions/0002-self-owned-tooling.md)):

| Concern             | Source                                                                      |
| ------------------- | --------------------------------------------------------------------------- |
| Node.js             | major 24, checked by `scripts/bootstrap.sh`                                 |
| Bun                 | `.bun-version`                                                              |
| pnpm                | the exact `package.json#packageManager` version                             |
| oxlint, oxfmt, tsgo | root `devDependencies`, pinned by `pnpm-lock.yaml`                          |
| Tasks               | root `package.json` scripts (`package.json.genie.ts`), `scripts/tasks/*.sh` |
| Custom lint rules   | `scripts/oxlint/`                                                           |
| Generated config    | `*.genie.ts` sources, rendered by `genie/generate.ts` (`genie/lib/`)        |
| wa-sqlite build     | Nix flake in `packages/@livestore/wa-sqlite` (only Nix input)               |

The [developer-environment child](./01-developer-environment/spec.md) specifies
the setup and the task registry
([decision 0004](./01-developer-environment/.decisions/0004-single-development-setup.md)).

Generated outputs are committed. `pnpm run genie` regenerates them and
`pnpm run lint` fails CI when an output is stale.
The rendering contract (oxfmt formatting, generated-file header, stale
check) lives in `runGenie` (`genie/lib/runner.ts`); `genie/generate.ts` only
passes the repository root, so contrib renders its own root through the same
function.

Core defines `ts:check` locally. It runs `@effect/tsgo` from the workspace
over `tsconfig.dev.json` after dependency installation (LS.DEL.COMP-R18).

## Tooling Composition

Contrib's generated files are composed from core's helpers, but contrib owns
its package and example membership locally. Core exports core package
metadata and reusable generator helpers; it does not carry the final contrib
package manifest.

| Surface           | Source of truth                                                        |
| ----------------- | ---------------------------------------------------------------------- |
| toolchain, tasks  | core devenv task modules at contrib's pinned core revision (see below) |
| pnpm workspace    | contrib-local package/example manifest plus core helpers               |
| package manifests | contrib-local package manifest plus core helpers                       |
| tsconfig          | contrib-local workspace shape plus core helpers                        |
| generator runner  | core `runGenie` over contrib's own root                                |
| oxlint/oxfmt      | core base config plus contrib-local ignores                            |
| labels/settings   | core `baseLabelSet` plus contrib-local labels                          |
| CI workflow       | core workflow helpers and setup atoms                                  |

Contrib's `genie/repo.ts` imports core helpers by relative path
(LS.DEL.COMP-A03):

```ts
export * from '../repos/livestore/genie/repo.ts'
```

Contrib CI composes setup atoms with contrib-specific identifiers
(LS.DEL.COMP-R11), for example `cachixStep({ name: 'livestore-contrib', ... })`,
and checks out the submodule with the repository. It does not reuse core's
setup composite wholesale because that carries core-specific cache names.
pnpm state is job-local, and dependency preparation always runs
`pnpm install --frozen-lockfile`.

Core no longer ships devenv task modules. Contrib still imports them from the
core revision its submodule pins and moves to the Node.js/Bun/pnpm setup
separately; until then LS.DEL.COMP-R09 holds only at that pinned revision.

### CI Run Supersession

PR CI runs share a concurrency group by workflow, event, and PR number. Starting
a run cancels other active runs for the same PR; different PRs remain independent.
Main pushes and manual runs use unique run IDs and do not cancel each other.
Every PR revision retains the full job matrix and required checks. GitHub does
not guarantee commit-order scheduling, so rerunning an older revision can
supersede a current run. Release promotion separately checks the current PR head.
Cancelled runs cannot promote release snapshots. Preview deployments that have
already completed remain visible until a later successful deployment replaces
the PR alias.

### Developer Environment Readiness And Diagnostics

The [developer-environment child](./01-developer-environment/spec.md) owns the
setup, its readiness contract, the task registry, and the cold-start gate.
This parent retains the outcome requirement LS.DEL.COMP-R18 while the child
owns the operational contract and evidence.

## Docs Site Composition

Core owns `docs.livestore.dev` (LS.DEL.COMP-R13). Today the docs build reads
no contrib source: contrib packages appear as hand-maintained docs content and
example data. When it starts reading contrib TypeDoc entry points, it fetches
contrib's default branch first (LS.DEL.COMP-R05, LS.DEL.COMP-R15):

```bash
git clone --depth 1 https://github.com/livestorejs/livestore-contrib repos/livestore-contrib
```

TypeDoc entry points can then include both core and contrib paths:

```ts
starlightTypeDoc({
  entryPoints: [
    'packages/@livestore/react/src/index.ts',
    'repos/livestore-contrib/packages/@livestore/svelte/src/index.ts',
    'repos/livestore-contrib/packages/@livestore/sync-electric/src/index.ts',
  ],
})
```

During the interim architecture, contrib package docs content may remain in
the core docs tree while source entry points read contrib packages
(LS.DEL.COMP-T03). A later docs source ownership pass can move
package-specific docs into contrib without changing the public docs URL.

## Issue And Pull-Request Routing

| Concern                                                                 | Repository                                                          |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Core engine, React, web adapter, Cloudflare adapter, Cloudflare sync    | `livestorejs/livestore`                                             |
| Svelte, Solid, Node, Expo, Electric, S2, GraphQL, CLI, contrib devtools | `livestorejs/livestore-contrib`                                     |
| Docs site infrastructure                                                | `livestorejs/livestore`                                             |
| Package-specific docs content                                           | owning package repository once docs source ownership is implemented |
| Cross-repo release/version coordination                                 | `livestorejs/livestore` coordination issue                          |

The package ownership table is the routing source of truth
(LS.DEL.COMP-R03).

## History Preservation

Contrib package directories preserve relevant core history through filtered
history import (LS.DEL.COMP-R16). The imported history must exclude
`framework-toolkit`, because that package remains core-owned. The import
records the source core commit used for the move (LS.DEL.COMP-R17) so future
archaeology can cross-reference both repositories.

## Open Design Questions

- **LS.DEL.COMP-DQ1 TypeDoc project resolution:** Verify TypeDoc
  project-reference resolution through `repos/livestore-contrib` during the
  docs build.
- **LS.DEL.COMP-DQ2 Docs source ownership:** Decide the eventual mechanism
  for contrib-owned docs content mounted into the core docs site.
