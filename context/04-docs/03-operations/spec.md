# Docs Operations — Spec

This document specifies the docs-site operational surfaces. It builds on
[requirements.md](./requirements.md).

## Status

Draft.

## Deploy Contract (LS.DOCS.OPS-R02)

Netlify serves the site (Astro SSR) with the `markdown-negotiation` edge
function in front (`docs/netlify.toml`); deploys and CDN purges run through
the delivery release pipeline. The authoritative mechanics (heap limits,
`DT_PASSTHROUGH`, purge steps, re-dispatch) live in the release runbook —
this node intentionally does not duplicate them.

## Docs Channels (LS.DOCS.OPS-R02)

The site is published on two channels. Each build belongs to exactly one,
and channel-dependent content follows it:

| Channel | Origin                           | Built from                        | Example demo links           | Version selector                       |
| ------- | -------------------------------- | --------------------------------- | ---------------------------- | -------------------------------------- |
| stable  | `https://docs.livestore.dev`     | `docs/stable` (`deploy-prod.yml`) | prod Workers ("Try Demo")    | release version selected; offers "dev" |
| dev     | `https://dev.docs.livestore.dev` | `main` (CI)                       | dev Workers ("Try Dev Demo") | dev version selected; offers "latest"  |

The channel is derived from the explicit deployment origin
(`LIVESTORE_DOCS_SITE_URL`, set by `mono docs deploy --prod` to the stable
origin), never from the git branch name: the stable surface is built from
`docs/stable`, not `main`. Builds without that origin — local, CI build-only,
previews — render the dev channel. Demo URLs come from
`packages/@local/shared/src/example-deployments.ts`
([01-examples](../01-examples/spec.md)).

## Machine-Readable Docs (LS.DOCS.OPS-R01)

- `markdown-negotiation` edge function: clients preferring markdown (via
  `Accept`) receive the page's `.md` rendering; `Vary` is appended so CDN
  caching stays correct.
- `docs-export` (`scripts/src/commands/docs-export.ts`) produces the bulk
  markdown export consumed by agents/LLM tooling.

## Docs Testing (LS.DOCS.OPS-DQ1)

Current reality: one Playwright spec guarding a Starlight contextual-menu
workaround. No link-check, no build-smoke contract beyond the (optional)
docs build job — see
[../.delta/DELTA-001-docs-gates-optional.md](../.delta/DELTA-001-docs-gates-optional.md).
