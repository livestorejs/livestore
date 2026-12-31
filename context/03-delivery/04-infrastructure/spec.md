# Infrastructure — Spec

This document specifies how LiveStore's third-party infrastructure is declared
and how its credentials are handled. It builds on
[requirements.md](./requirements.md).

## Status

Draft.

## Declared-State Layout (LS.DEL.INFRA-R01)

Declared state is one [Alchemy](https://alchemy.run) stack, `LivestoreInfra`,
in `.infra/alchemy/` (entry point `alchemy.run.ts`), with a single stage,
`prod`. The stack is a standalone pnpm root rather than a workspace member
because Alchemy needs a newer Effect minor than the workspace pins. Where
Alchemy ships no provider (Netlify, Mixedbread), a minimal in-repo provider in
`.infra/alchemy/src/` covers exactly the declared resource types, with offline
lifecycle tests. See [.decisions/0002-alchemy-stack.md](./.decisions/0002-alchemy-stack.md).

Entry points are the devenv tasks, never bare `alchemy` invocations, so that
credential resolution and the stage pin cannot be skipped. The stack itself refuses every stage other than
`prod`.

- `dt infra:check` — offline type-check and provider tests; no credentials.
- `dt infra:plan` — read-only; the declared-versus-deployed diff.
- `dt infra:deploy` — converges live state onto the declaration.
- `dt infra:drift` — re-reads every deployed resource; exit 2 on drift.
- `dt infra:bootstrap` — one-off provisioning of the state store.
- `dt infra:push-key` — copies the Mixedbread key from 1Password into the
  `MXBAI_API_KEY` Actions secret.

CI (`.github/workflows/infra-check.yml`) runs only `check`, offline, on PRs and
pushes touching the stack. Everything that reads or changes live
infrastructure — `plan`, `deploy`, `drift`, `bootstrap` — runs from a
maintainer's machine, with credentials read from 1Password at run time and
approved each time. The stack's Cloudflare key (Workers Scripts and Secrets
Store on the LiveStore account) can change every Worker of that account, so it
is never stored in GitHub: a public repository's Actions secrets are a place
one more workflow change away from any reviewer-approved PR. Drift is
therefore checked when a maintainer runs `dt infra:drift`, not on a schedule.

## State (LS.DEL.INFRA-R02)

State lives in the LiveStore Cloudflare account, in Alchemy's Cloudflare state
store: a Worker backed by a SQLite Durable Object, whose bearer token and
encryption key are held in the account's Secrets Store. Nothing about state is
committed to the repository.

State does carry secret values — the declaration owns the Mixedbread key (see
below) — and they are encrypted at rest by the store. That is acceptable only
because state is off the repository: `LS.DEL.INFRA-R02` forbids even committed
ciphertext, since history is permanent and a passphrase rotation cannot
retract it.

The store is provisioned once from an operator machine (`alchemy state
bootstrap`, wrapped as `dt infra:bootstrap`) before the first plan, so that
creating it is a deliberate step rather than a side effect of a plan.

## Ownership Model (LS.DEL.INFRA-R04)

Resources that already exist are brought under declared state by adoption, not
recreation. A provider's `read` reports a live resource found without prior
state as _unowned_, so taking it over needs an explicit `--adopt` on a reviewed
plan and never happens silently. The acceptance signal for an adoption is a
following `plan` with no changes.

Declarations are scoped to the narrowest resource that expresses the intent. A
declaration that manages a site's environment variables or domain claims refers
to the site by literal identifier and never creates, replaces, or deletes it;
DNS records are declared individually and the zone never is. Removing a
site-domain declaration releases management without editing the site.

Resources whose loss is costly — the search stores (index contents and the id
every consumer reads), the docs domain claims, the DNS records — carry a
`protect` removal policy: a plan that would replace or delete them fails before
anything is applied.

### Write-only values

The Netlify API and GitHub Actions accept secret values on write and never
return them, and Netlify returns the `dev` context of a secret in plaintext
([.reference/netlify-env-var-behaviour.md](./.reference/netlify-env-var-behaviour.md)).
The providers therefore:

- persist shape only for secrets — existence, secret-ness, scopes, contexts —
  so a removed context or a secret turned into plain configuration is drift;
- write a secret value whenever the declared value differs from the last
  deployed one, and on adoption;
- never copy a value returned by a read into attributes, and never put a
  response body into an error.

An out-of-band overwrite of a secret value with a different value stays
invisible to drift detection. That is inherent to write-only values; it is
bounded by every deploy rewriting the value from 1Password.

## Secret Handling (LS.DEL.INFRA-R03, LS.DEL.INFRA-R06)

1Password holds every credential value. Local tasks resolve them through
`op-proxy` at run time and pass them as process environment; nothing is read
from a file in the working tree. CI holds no credentials for the stack.

The Mixedbread API key has exactly one source, and every copy is written from
it by a declared step:

| Projection                                                                    | Written by                   |
| ----------------------------------------------------------------------------- | ---------------------------- |
| `MXBAI_API_KEY` GitHub Actions secret (sync-docs, deploy-prod search)         | `dt infra:push-key`          |
| `MXBAI_API_KEY` on `livestore-docs` and `livestore-docs-dev` (Netlify secret) | the stack (`Netlify.EnvVar`) |

The Actions secret sits outside the stack because declaring it needs a token
that can write Actions secrets and a dedicated GitHub token would be one more credential to
hold and rotate; `push-key` uses the operator's existing `gh` login.

The vector store ids are not credentials. The stack projects them onto each
site (`MXBAI_VECTOR_STORE_ID`); the `MXBAI_VECTOR_STORE_ID_{PROD,DEV}` Actions
secrets hold the same ids, which are stable because the stores are adopted and
protected.

A rotation is: replace the value in 1Password, `dt infra:push-key`,
`dt infra:deploy`, rebuild both docs sites (Netlify bakes env vars into the build), revoke
the old key. The runbook is `.infra/alchemy/README.md`.

## Provider Surfaces

| Surface                                | Provider                                           | Declared                                      |
| -------------------------------------- | -------------------------------------------------- | --------------------------------------------- |
| Docs site env vars (both surfaces)     | Netlify                                            | yes                                           |
| `livestore.dev` hand-authored DNS      | Netlify (zone is Netlify-hosted)                   | yes                                           |
| Docs custom domains                    | Netlify                                            | yes                                           |
| `livestore.dev` `NETLIFY`-type records | Netlify                                            | indirectly — see below                        |
| Docs search stores                     | Mixedbread                                         | yes (contents are runtime data, not declared) |
| Mixedbread-derived Actions secrets     | GitHub                                             | no (`dt infra:push-key`; store ids stable)    |
| State store                            | Cloudflare (Worker, Durable Object, Secrets Store) | bootstrapped by Alchemy, outside the stack    |
| Examples hosting                       | Cloudflare Workers                                 | no                                            |
| Docs sites themselves, deploys         | Netlify                                            | no (deploy mechanics, `02-release`)           |
| Repository rulesets, fork-PR approval  | GitHub                                             | separately, via `repo-settings.yml`           |
| CI runners                             | Namespace, GitHub-hosted                           | no                                            |
| Community bot                          | Discord                                            | not in this repository                        |

`NETLIFY`-type records are created by Netlify from each site's domain settings
and cannot be declared directly, so they are governed by owning the claims that
produce them. That indirection has a gap: a record can outlive the claim that
created it, and such a record is invisible to the drift check because the
config cannot name it —
[.reference/netlify-provider-limitations.md](./.reference/netlify-provider-limitations.md).

Closing the undeclared rows is tracked by
[.delta/DELTA-002-infrastructure-largely-undeclared.md](./.delta/DELTA-002-infrastructure-largely-undeclared.md).

## CI capacity scheduling

Namespace jobs use the static cross-project queue priorities documented in
[the workflow guide](../../../.github/workflows/README.md#namespace-queue-priorities).
LiveStore delivery work has priority 3 and optional background work priority 6.
Required checks and their prerequisites remain delivery work, as do main
verification and release/deployment outputs. Scheduled verification retains its
delivery classification. Queue priorities reserve no capacity and do not
preempt running jobs; Linux and macOS capacity are independent.
