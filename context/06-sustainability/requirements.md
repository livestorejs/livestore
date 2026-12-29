# Sustainability — Requirements

Role: owns how the project stays maintained without a company — license
policy, funding model, brand stewardship, and the boundaries of commercial
surfaces.

## Context

Builds on the root [requirements.md](../requirements.md). Grounded in
`LICENSE` and
`docs/src/content/docs/sustainable-open-source/sponsoring.mdx` (derived
surface per LS-R15).

## Acceptable Tradeoffs

- **LS.SUST-T01 Free devtools, separate source availability:** Devtools are
  free to use without a license, trial, sponsorship, or sign-in requirement.
  Opening much of the devtools UI as a component kit is roadmap
  (root [roadmap.md](../roadmap.md)).

## Requirements

- **LS.SUST-R01 Open-source core:** The core repository (engine, primary
  adapters, sync provider, docs, examples) is licensed Apache-2.0.
- **LS.SUST-R02 No sponsorship:** The project accepts no sponsorship and is
  funded neither by venture capital nor by a first-party hosting service.
  No feature or community space depends on payment. This does not
  cover design partnerships (docs `misc/design-partners`).
  `refines: LS-A05` Adopted 2026-12-29.
- **LS.SUST-R03 Free devtools access:** Devtools are available to everyone
  without a license, trial, sponsorship, or sign-in requirement.
- **LS.SUST-R04 No hosting lock-in:** Sync is served via partner services
  and self-hosting; the project does not operate a first-party hosted sync
  service. `refines: LS-R08`
- (LS.SUST-R05 covered sponsor benefits; the ID is retired, not reused.)
- **LS.SUST-R06 Brand stewardship:** The LiveStore name and logo are
  stewarded by the project creator; use by forks and contrib packages is
  good-faith and informal (no formal trademark policy exists). Adopted
  2026-07-16 (interview).
