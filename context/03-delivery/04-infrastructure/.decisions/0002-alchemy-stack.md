# Declared infrastructure moves from OpenTofu to one Alchemy stack

Status: proposed (2026-12-28). Requested by the project owner (migrate the
Terraform-managed infrastructure to Alchemy; recreation acceptable; rotate the
Mixedbread key whose GitHub secret now fails `sync-docs.yml` with 401).
Offline evidence: `.infra/alchemy/test/providers.test.ts` (adoption is
`Unowned` and write-free, secret values never reach attributes or errors,
converged resources make no writes). Becomes accepted once the cutover in
`.infra/alchemy/README.md` ends with an empty `dt infra:plan` and a clean
`dt infra:drift` against prod.

Supersedes, in [0001](./0001-netlify-env-iac.md), "Adopt-Only Ownership Of The
Secret Value", "The Real Key Is Injected At Plan Time" and "State Is Committed,
And Carries No Secret". "Scope Is Resources, Never Containers" carries over
unchanged.

## One Stack, In-Repo Providers Where Alchemy Has None

All declared infrastructure is one Alchemy stack (`LivestoreInfra`, stage
`prod`) in `.infra/alchemy/`, a standalone pnpm root.

| Option                                                                      | Rejected because                                                                                                                                          |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep OpenTofu, add a Mixedbread provider                                    | No Mixedbread provider exists for OpenTofu either; the key projections into GitHub would need a second tool                                               |
| One Alchemy stack per provider account (mirroring `.infra/iac/<provider>/`) | The resources reference each other (store id → Netlify env var and GitHub secret); cross-stack references add ceremony for no isolation gain at this size |
| Stack inside the repository pnpm workspace                                  | Alchemy v2 needs `effect ~4.2`; the workspace pins 4.1 through `overrides`                                                                                |

Alchemy ships first-class `GitHub.Secret` and the Cloudflare state store, but no
Netlify or Mixedbread provider. `Netlify.EnvVar`, `Netlify.DnsRecord`,
`Netlify.SiteDomains` and `Mixedbread.Store` are small in-repo providers that
cover exactly the declared types.

## State Lives In A Cloudflare Durable Object, Not The Repository

`Cloudflare.state()`: a Worker with a SQLite Durable Object in the LiveStore
Cloudflare account, its bearer token and encryption key in the account's
Secrets Store. CI resolves the token through a short-lived edge-preview
Worker, so the only CI credential is a Cloudflare API token.

| Option                                                     | Rejected because                                                                                                                                                 |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Committed, passphrase-encrypted state (the OpenTofu model) | Once state carries a secret, committing even ciphertext breaks `LS.DEL.INFRA-R02`                                                                                |
| Cloudflare R2 bucket                                       | R2 is not enabled on the account and enabling it is a human billing action ([.reference/cloudflare-r2-enablement.md](../.reference/cloudflare-r2-enablement.md)) |
| Local state on the operator machine                        | Unshared; CI could not plan or check drift                                                                                                                       |
| A new hosted state service                                 | New paid dependency for a dozen resources                                                                                                                        |

This removes the ordering hazard recorded in the spec ("remote state before the
first secret-bearing resource"): state is remote from the first deploy.

## The Declaration Owns Secret Values; 1Password Stays Canonical

The Mixedbread key is read from 1Password at deploy time and written to every
projection — the `MXBAI_API_KEY` Actions secret and the secret env var on both
docs sites. A rotation is: replace the 1Password value, deploy.

| Option                                 | Rejected because                                                                                                                   |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Shape-only ownership (0001)            | Rotation stayed a manual, per-surface act; the dev-surface key and the Actions secret drifted apart unnoticed (DELTA-001, the 401) |
| Alchemy mints the key (`/v1/api-keys`) | The minted value would originate outside 1Password (`LS.DEL.INFRA-R03`), and minting needs a pre-existing management key           |

Projection drift (`LS.DEL.INFRA-DQ1`) is thereby prevented on write rather than
detected: no projection is written from anywhere else. Values remain
write-only at every provider, so an out-of-band overwrite is still invisible;
only shape (existence, secret-ness, scopes, contexts) is drift-checked.

## Deploys Run From An Operator Machine; CI Plans And Checks Drift

Superseded by "CI Deploys With Existing Secrets; The Actions Secret Leaves The
Stack" below.

CI runs offline checks on every PR, `plan` on same-repository PRs, and `drift`
on a schedule. It never deploys: the only key value CI holds is the stack's own
GitHub projection, and publishing from it would make a projection the source.

Revisit when a 1Password service account (or another `LS.DEL.INFRA-R03`-
conforming source) is available to CI.

## Adopt At Cutover Instead Of Recreating

Recreation was acceptable to the owner, but adoption is cheaper and keeps
`LS.DEL.INFRA-R04`: recreating the Clerk DNS records drops DKIM/auth records
for a window, and recreating a store discards the index and changes the id
every consumer reads. In-repo providers mark resources found without state as
`Unowned`, so takeover needs an explicit `--adopt` on the reviewed cutover
plan and can never happen silently afterwards. Stores, docs domains and DNS
records carry `RemovalPolicy.protect()`.

## CI Deploys With Existing Secrets; The Actions Secret Leaves The Stack

Superseded by "Maintainers Run The Stack; Its Cloudflare Key Stays Out Of
GitHub" below.

Amended before acceptance (2026-12-29). The owner approves 1Password reads but
does not want new standing tokens minted for the stack. Declaring the Actions
secrets in the stack needs a GitHub token that can write them, and deploying
from an operator machine needs new Netlify and Cloudflare tokens in 1Password.
The stack therefore deploys from a dispatched CI job with the repository's
existing Cloudflare and Netlify deploy secrets, and `dt infra:push-key` copies
the Mixedbread key from 1Password into the `MXBAI_API_KEY` Actions secret with
the operator's existing `gh` login.

| Option                                                      | Rejected because                                                                              |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Keep `GitHub.Secret` with a fine-grained token in 1Password | A third standing credential, rotated by hand, to replace one stdin pipe run once per rotation |
| Deploy only from an operator machine                        | Needs Netlify and Cloudflare tokens in 1Password that duplicate the CI ones                   |
| Read the Mixedbread key from Netlify in CI                  | Makes a projection the source; 1Password stops being canonical                                |

Cost: a key overwritten out of band in the Actions secret is invisible to drift
detection; the next rotation rewrites it.

## Maintainers Run The Stack; Its Cloudflare Key Stays Out Of GitHub

Amended before acceptance (2026-12-31), by the owner. The existing examples
token cannot reach the Secrets Store, so the state store needs its own
Cloudflare key: Workers Scripts and Secrets Store edit on the whole LiveStore
account. Through a Worker such a key can read every bucket and stored secret of
the account and replace any other Worker. The owner chose to keep it out of
GitHub entirely. Maintainers run `plan`, `deploy`, `drift` and `bootstrap` from
their machine, reading credentials from 1Password through `op-proxy` with
approval each time. The maintainers' credential tooling issues and rotates the
key, and its 1Password reference is not committed. CI keeps the offline
`check`.

| Option                                                | Rejected because                                                                                                  |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| An Actions secret, as the CI deploy above assumed     | A public repository's secret is one workflow change away from any reviewed PR; this key reaches the whole account |
| An Actions secret behind a `main`-only environment    | Narrower, but still a standing copy of an account-wide key outside 1Password                                      |
| Widen the examples' deploy token to the Secrets Store | Gives every example deploy account-wide secret access                                                             |

Cost: drift is checked when a maintainer runs `dt infra:drift`, not on a
schedule, and PRs that change the stack show no plan. The reviewer runs
`dt infra:plan` on the branch before approving a change that touches live
resources.
