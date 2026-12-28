# LiveStore infrastructure (Alchemy)

One [Alchemy](https://alchemy.run) stack, `LivestoreInfra`, with a single stage
`prod`, declares LiveStore's third-party infrastructure. It replaced the
OpenTofu configuration that lived in `.infra/iac/netlify/`.

Intent, rules and decisions live in the intent layer:
[`context/03-delivery/04-infrastructure/`](../../context/03-delivery/04-infrastructure/spec.md).
This README is the operator runbook.

## What it declares

| Logical id                     | Type                                  | What                                                                  |
| ------------------------------ | ------------------------------------- | --------------------------------------------------------------------- |
| `DocsSearchStore{Prod,Dev}`    | `Mixedbread.Store` (in-repo provider) | Search index per docs surface, `RemovalPolicy.protect()`              |
| `GithubMxbaiApiKey`            | `GitHub.Secret`                       | `MXBAI_API_KEY` Actions secret (sync-docs, deploy-prod)               |
| `GithubMxbaiStoreId{Prod,Dev}` | `GitHub.Secret`                       | `MXBAI_VECTOR_STORE_ID_{PROD,DEV}` from the store ids                 |
| `DocsMxbaiApiKey{Prod,Dev}`    | `Netlify.EnvVar` (in-repo provider)   | Secret `MXBAI_API_KEY` on `livestore-docs` / `livestore-docs-dev`     |
| `DocsMxbaiStoreId{Prod,Dev}`   | `Netlify.EnvVar`                      | `MXBAI_VECTOR_STORE_ID` on each docs site                             |
| `DocsDomains{Prod,Dev}`        | `Netlify.SiteDomains`                 | `docs.livestore.dev`; `dev.docs.livestore.dev` + `next.livestore.dev` |
| `OrphanDomains*`               | `Netlify.SiteDomains`                 | Two removed-example sites assert no custom domain                     |
| `LivestoreDevDns*`             | `Netlify.DnsRecord`                   | 11 hand-authored `livestore.dev` records (Clerk, atproto)             |

Alchemy has no Netlify or Mixedbread provider; `src/Netlify/` and
`src/Mixedbread/` are minimal in-repo providers covering exactly these types.
`test/` drives their lifecycle handlers against an in-memory API fake.

## State

`Cloudflare.state({ workerName: 'livestore-alchemy-state' })`: a Worker with a
SQLite Durable Object in the LiveStore Cloudflare account; its bearer token and
encryption key live in the account's Secrets Store. State holds secret values
(the Mixedbread key) encrypted, and never touches the repository
(`LS.DEL.INFRA-R02`). It needs no R2.

In CI (`CI=true`) a missing store fails the run instead of being created, so it
is bootstrapped once from an operator machine (cutover step 2).

## Commands

Always through devenv tasks: they install this standalone pnpm root, resolve
credentials (all from 1Password via `op-proxy`, see below) and pin
`--stage prod`. The stack also refuses any other stage.

```bash
dt infra:check    # offline: type-check + provider tests, no credentials
dt infra:plan     # read-only diff against prod
dt infra:deploy   # apply (interactive approval)
dt infra:drift    # re-read live resources; exit 2 = drift, 3 = unchecked
```

`INFRA_ADOPT=1 dt infra:plan|deploy` adds `--adopt` (cutover only).

CI (`.github/workflows/infra-drift.yml`) runs `check` on PRs, `plan` on
same-repository PRs, and `drift` on a weekday schedule and on pushes to `main`.
CI never deploys.

## Operator credentials

Every value comes from 1Password; a variable already set in the environment
wins (that is how CI passes its repository secrets). Nothing else is needed on
the operator machine: no Netlify or Alchemy login, and no admin `gh` identity.

| Variable                | 1Password reference                                    | Scope                                                           |
| ----------------------- | ------------------------------------------------------ | --------------------------------------------------------------- |
| `MXBAI_API_KEY`         | the Mixedbread item (see `mono-wrappers.nix`)          | the value the stack projects                                    |
| `NETLIFY_AUTH_TOKEN`    | `op://LiveStore/Netlify LiveStore infra/credential`    | Netlify personal access token for the LiveStore team            |
| `GITHUB_TOKEN`          | `op://LiveStore/GitHub LiveStore infra/credential`     | fine-grained, `livestorejs/livestore` only, Secrets: read/write |
| `CLOUDFLARE_API_TOKEN`  | `op://Private/Cloudflare LiveStore/API Tokens/Alchemy` | LiveStore account: Workers Scripts edit, Secrets Store edit     |
| `CLOUDFLARE_ACCOUNT_ID` | `op://Private/Cloudflare LiveStore/Account ID`         | —                                                               |

## Rotating the Mixedbread API key

1Password is canonical (`LS.DEL.INFRA-R03`); the stack writes every projection.

1. Create a new key in the Mixedbread dashboard.
2. Replace the value in the existing 1Password item (same reference the tasks read).
3. `dt infra:plan`, then `dt infra:deploy`. This updates the `MXBAI_API_KEY`
   GitHub secret and the secret env var on both docs sites. The deploy also
   uses the new key to read the stores, so an invalid key fails here first.
4. Rebuild both docs sites. Netlify bakes env vars into the function bundle at
   build time; a restored deploy keeps the old key. Prod:
   `gh workflow run deploy-prod.yml --ref docs/stable -f target=docs`; dev: the
   next push to `main`, or a manual CI run.
5. Revoke the old key in Mixedbread.
6. Re-run the index syncs: `gh workflow run sync-docs.yml -f target=dev` and
   `gh workflow run deploy-prod.yml --ref docs/stable -f target=search`.

## Cutover from OpenTofu (one-off)

OpenTofu owned nothing server-side: its state was committed, encrypted, in this
repository. Removing the HCL and the state file is the whole teardown. **Never
run `tofu destroy`**: it would delete the live env vars and DNS records.

1. Rotate the key in Mixedbread and 1Password (rotation steps 1–2).
2. Bootstrap the state store once, from the operator machine:
   `pnpm --dir .infra/alchemy exec alchemy state bootstrap`.
3. `INFRA_ADOPT=1 dt infra:plan` — expect only adoptions and the key writes:
   the GitHub secrets and the two secret env vars. Any DNS, domain or store
   create/replace means an identity mismatch: stop.
4. `INFRA_ADOPT=1 dt infra:deploy`.
5. `dt infra:plan` (expect no changes) and `dt infra:drift` (expect exit 0).
6. Rotation steps 4–6.
7. Add the `ALCHEMY_CLOUDFLARE_API_TOKEN` repository secret, merge, and watch
   the first scheduled `drift` job.
8. Delete the `TOFU_STATE_ENCRYPTION_PASSPHRASE` repository secret and archive
   the `livestore-tofu-state-encryption` 1Password item.
