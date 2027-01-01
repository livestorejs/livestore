# 0004 — One development setup on Node.js, Bun and pnpm

Status: accepted (2026-12-31, decided with the maintainer). Supersedes
[0003](./0003-two-development-lanes.md) and the devenv, Nix task-module,
`nix/pnpm.nix` and nixpkgs-browser rows of
[composition decision 0002](../../.decisions/0002-self-owned-tooling.md).
Evidence: cold-cache CI timings from the change that moved every CI job off
devenv onto Node.js, Bun and pnpm (see Consequences).

## Context

[Decision 0003](./0003-two-development-lanes.md) kept two lanes: Minimal Setup
(Node.js, Bun, pnpm, a bootstrap and a Docker oracle) and Full Setup
(Nix + devenv) as the authority for everything else. Two lanes meant two
documented paths for every workflow and two ways CI could prepare a job.

Every Nix-based CI job paid devenv's evaluation and Nix store setup before its
first task, and parallel jobs hit Nix store garbage-collection races that
needed dedicated retry scripts. Meanwhile Minimal Setup already covered most
work: install, TypeScript, unit tests, Vite and Wrangler builds, docs checks,
formatting, lint, generated-file checks and Genie regeneration. What remained
in Full Setup was mostly a browser download, task definitions in Nix modules,
and the wa-sqlite build.

## Options

| Option                                                                                         | Consequence                                                                              |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| A. One setup: Node.js 24, Bun, pnpm, with `package.json` scripts as the task registry (chosen) | One path for contributors and CI; extra prerequisites are named per capability           |
| B. Keep both lanes (decision 0003)                                                             | Doubled docs and CI paths; devenv setup cost on every CI job                             |
| C. devenv as the only setup                                                                    | One toolchain closure, but Nix admits every contribution and every CI job pays its setup |

## Decision

Choose A. The only setup is Node.js 24, Bun at the version in `.bun-version`,
and the exact pnpm from `package.json#packageManager`, prepared by
`./scripts/bootstrap.sh`. The root `package.json` scripts (generated from
`package.json.genie.ts`) are the task registry that contributors and CI both
run; task logic longer than one line lives in `scripts/tasks/*.sh`. The Docker
image and Compose service remain an optional realization of the same
toolchain and the cold-start CI gate.

Nix is used only to rebuild wa-sqlite (`pnpm run wa-sqlite:build`), whose
Emscripten build is a Nix flake in `packages/@livestore/wa-sqlite`.

## Consequences

- CI jobs are faster without devenv setup. Cold cache, before → after: lint
  79 s → 34 s, type-check 79 s → 30 s, test-unit 163 s → 115 s.
- There is no Nix formatting gate; `lint:nix` has no replacement.
- Contributors install Playwright's Chromium themselves with
  `pnpm run setup:browsers` instead of receiving it from nixpkgs.
- Bun is pinned once, in `.bun-version`: CI reads it, the Dockerfile checks it
  at build time, and the bootstrap warns when the local Bun differs.
- The pre-commit hook is a plain Git hook (`.githooks/pre-commit`, running
  `pnpm run check`) that the bootstrap enables.
- livestore-contrib still imports core's devenv task modules at its pinned core
  revision; it migrates to this setup separately.
