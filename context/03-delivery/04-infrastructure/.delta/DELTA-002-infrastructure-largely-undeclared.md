# DELTA-002 — Most infrastructure is not declared state

Status: open

## Divergence

`LS.DEL.INFRA-R01` requires every third-party resource LiveStore depends on to
be described as declared state in-repo. Reality: the Alchemy stack in
`.infra/alchemy/` declares the Netlify surface — environment variables on both
docs surfaces, the hand-authored `livestore.dev` DNS records, and site domain
settings — the Mixedbread search stores, and the GitHub Actions secrets derived
from them. Every other provider is configured imperatively in workflow YAML or
by hand in a dashboard, with no reviewable description of intended state and no
drift detection.

| Surface | Provider | How it is configured today |
| --- | --- | --- |
| Docs site (build, deploys, CDN purge) | Netlify | `.github/workflows/deploy-prod.yml` |
| Examples hosting | Cloudflare Workers | `.github/workflows/deploy-prod.yml` |
| CI runners | Namespace, GitHub-hosted | `runs-on` labels in workflow YAML |
| Community bot | Discord | not in this repository |

The Netlify surface is now declared: environment variables on both docs sites,
the hand-authored `livestore.dev` DNS records, and the docs custom domains.
That closed the gap this delta was opened for on one provider, and doing so
immediately surfaced drift that had accumulated while nothing was watching — a
site claiming a hostname with no record behind it, a record outliving the site
that created it, and an undeclared scope on an environment variable.

The practical cost is that a dashboard change is invisible to review, and no
`plan` anywhere reports that live state has drifted from intent.

Note that imperative deploy *mechanics* are owned by
[02-release](../../02-release/requirements.md) and are not in scope here — this
delta is about the absence of declared *resource* state, not about how deploys
run.

## VRS

[requirements.md](../requirements.md) `LS.DEL.INFRA-R01`; the surface table in
[spec.md](../spec.md).

## Implementation Contract

Extend the `.infra/alchemy/` stack provider-by-provider, adopting each existing
resource (`--adopt` on a reviewed plan) so no adoption disrupts a live surface
(`LS.DEL.INFRA-R04`). The Cloudflare surface — `livestore.dev` DNS and the
`*.workers.dev` example domains — is tracked as livestorejs/livestore#1244 and
is the intended next step; Alchemy's first-class Cloudflare provider covers it.

The earlier ordering hazard (remote state needed before the first
secret-bearing resource, with R2 not enabled) no longer applies: state already
lives in the Cloudflare Durable Object state store
([../.decisions/0002-alchemy-stack.md](../.decisions/0002-alchemy-stack.md)).

The Discord bot is out-of-repo infrastructure: this repository contains only
`DISCORD_INVITE_URL` (`packages/@local/shared/src/CONSTANTS.ts`). Declaring it
requires first deciding where it is owned; until then it is named here so its
absence is deliberate rather than overlooked.

Close this delta when every row above is either declared or has an explicit
recorded decision not to declare it.
