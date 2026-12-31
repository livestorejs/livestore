# Developer Environment — Requirements

Role: `01-developer-environment/` owns the development setup, its readiness
contract and setup diagnostics. It refines the broader tooling-composition
outcome in [../requirements.md](../requirements.md).

## Requirements

- **LS.DEL.COMP.DEV-R01 Readiness before validation:** Setting up a checkout
  establishes dependency readiness without requiring full source validation.
  TypeScript build and check tasks remain explicit developer and CI gates.
  `refines: LS.DEL.COMP-R18`
- (LS.DEL.COMP.DEV-R02 required two supported setups, Minimal Setup and Full
  Setup (Nix + devenv); retired 2026-12-31 by
  [decision 0004](./.decisions/0004-single-development-setup.md) and replaced
  by LS.DEL.COMP.DEV-R09. The ID is retired, not reused.)
- **LS.DEL.COMP.DEV-R03 Cold-start TypeScript loop:** The setup must perform a
  frozen dependency install, reference-aware TypeScript build, stable core unit
  suite, representative Vite application build, local Cloudflare Worker build,
  and docs source check with repository-pinned JavaScript tooling. It must
  admit Node.js major 24, the exact pnpm version declared by
  `package.json#packageManager`, and Bun. `refines: LS.DEL.COMP-R18`
- **LS.DEL.COMP.DEV-R04 Named extra prerequisites:** Browser tests, the full
  docs build, wa-sqlite rebuilding, release operations, and infrastructure
  validation must name the prerequisite they need beyond the base toolchain
  (a browser, Nix, a CLI or credentials) rather than silently weakening those
  checks when it is absent. `refines: LS.DEL.COMP-R18`
- **LS.DEL.COMP.DEV-R05 Independent cold-start gate:** Pull-request validation
  must exercise the setup from a stock hosted environment with no preparation
  beyond checkout. `refines: LS.DEL.COMP-R18`
- **LS.DEL.COMP.DEV-R06 Interactive checkout ownership:** The optional
  container environment must bind one exclusive checkout, preserve the
  caller's numeric ownership when the caller supplies `LOCAL_UID` and
  `LOCAL_GID` (repository defaults cover the standard development host), and
  avoid prescribing application ports that belong to individual examples.
  `refines: LS.DEL.COMP-R18`
- **LS.DEL.COMP.DEV-R07 Setup before validation:** The bootstrap must establish
  and diagnose prerequisites and dependency readiness without implying that
  source validation or the full CI bar has passed. It must remain optional and
  must not install tools globally. `refines: LS.DEL.COMP-R18`
- (LS.DEL.COMP.DEV-R08 limited growth of the Minimal Setup capability set to
  clean-environment evidence; retired 2026-12-31 by
  [decision 0004](./.decisions/0004-single-development-setup.md), since every
  capability now runs from the one setup. The ID is retired, not reused.)
- **LS.DEL.COMP.DEV-R09 One supported setup:** A fresh exclusive checkout must
  offer one supported setup — Node.js 24, Bun, the exact pnpm version, and the
  bootstrap — from which contributors and CI run the same tasks, defined once
  in the root `package.json` scripts. `refines: LS.DEL.COMP-R18`
