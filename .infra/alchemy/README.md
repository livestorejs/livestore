# LiveStore infrastructure (Alchemy)

One [Alchemy](https://alchemy.run) stack, `LivestoreInfra`, with a single stage
`prod`, declares LiveStore's third-party infrastructure. It replaced the
OpenTofu configuration that lived in `.infra/iac/netlify/`.

Intent, rules and decisions live in the intent layer:
[`context/03-delivery/04-infrastructure/`](../../context/03-delivery/04-infrastructure/spec.md).
This README is the operator runbook.

## What it declares

| Logical id                   | Type                                  | What                                                                  |
| ---------------------------- | ------------------------------------- | --------------------------------------------------------------------- |
| `DocsSearchStore{Prod,Dev}`  | `Mixedbread.Store` (in-repo provider) | Search index per docs surface, `RemovalPolicy.protect()`              |
| `DocsMxbaiApiKey{Prod,Dev}`  | `Netlify.EnvVar` (in-repo provider)   | Secret `MXBAI_API_KEY` on `livestore-docs` / `livestore-docs-dev`     |
| `DocsMxbaiStoreId{Prod,Dev}` | `Netlify.EnvVar`                      | `MXBAI_VECTOR_STORE_ID` on each docs site                             |
| `DocsDomains{Prod,Dev}`      | `Netlify.SiteDomains`                 | `docs.livestore.dev`; `dev.docs.livestore.dev` + `next.livestore.dev` |
| `OrphanDomains*`             | `Netlify.SiteDomains`                 | Two removed-example sites assert no custom domain                     |
| `LivestoreDevDns*`           | `Netlify.DnsRecord`                   | 11 hand-authored `livestore.dev` records (Clerk, atproto)             |

Alchemy has no Netlify or Mixedbread provider; `src/Netlify/` and
`src/Mixedbread/` are minimal in-repo providers covering exactly these types.
`test/` drives their lifecycle handlers against an in-memory API fake.

Not declared: the `MXBAI_API_KEY` Actions secret is written by
`dt infra:push-key` (CI cannot write Actions secrets with its own token), and
the `MXBAI_VECTOR_STORE_ID_{PROD,DEV}` Actions secrets hold the adopted,
protected store ids, which never change.

## State

`Cloudflare.state({ workerName: 'livestore-alchemy-state' })`: a Worker with a
SQLite Durable Object in the LiveStore Cloudflare account; its bearer token and
encryption key live in the account's Secrets Store. State holds secret values
(the Mixedbread key) encrypted, and never touches the repository
(`LS.DEL.INFRA-R02`). It needs no R2.

In CI (`CI=true`) a missing store fails the run instead of being created, so it
is bootstrapped once, explicitly (cutover step 2).

## Commands

CI is the normal path: dispatch the `Infrastructure drift` workflow with
`action=plan`, read the diff, then dispatch `action=deploy`. It uses the
repository's Netlify secret and `ALCHEMY_CLOUDFLARE_API_TOKEN`, a Cloudflare
token only for the state store (Workers Scripts, Secrets Store and Account
Settings Read on the LiveStore account). The examples' `CLOUDFLARE_API_TOKEN`
is not used here.

```bash
gh workflow run infra-drift.yml -f action=plan
gh workflow run infra-drift.yml -f action=deploy
```

Locally, always through devenv tasks: they install this standalone pnpm root,
resolve credentials (from 1Password via `op-proxy`, see below) and pin
`--stage prod`. The stack also refuses any other stage.

```bash
dt infra:check     # offline: type-check + provider tests, no credentials
dt infra:plan      # read-only diff against prod
dt infra:deploy    # apply (interactive approval)
dt infra:drift     # re-read live resources; exit 2 = drift, 3 = unchecked
dt infra:bootstrap # one-off: provision the state store
dt infra:push-key  # 1Password Mixedbread key -> MXBAI_API_KEY Actions secret
```

`INFRA_ADOPT=1 dt infra:plan|deploy` adds `--adopt` (cutover only).

CI (`.github/workflows/infra-drift.yml`) runs `check` on PRs, `plan` on
same-repository PRs, and `drift` on a weekday schedule and on pushes to `main`.
It changes live infrastructure only when dispatched with `action=bootstrap` or
`action=deploy`.

## Local credentials

Only for local runs; CI passes its repository secrets. Every value comes from
1Password; a variable already set in the environment wins. `dt infra:push-key`
also uses the operator's existing `gh` login (REST secret writes need
collaborator access, not admin).

| Variable                | 1Password reference                                    | Scope                                                       |
| ----------------------- | ------------------------------------------------------ | ----------------------------------------------------------- |
| `MXBAI_API_KEY`         | the Mixedbread item (see `mono-wrappers.nix`)          | the value the stack projects                                |
| `NETLIFY_AUTH_TOKEN`    | `op://LiveStore/Netlify LiveStore infra/credential`    | Netlify personal access token for the LiveStore team        |
| `CLOUDFLARE_API_TOKEN`  | `op://Private/Cloudflare LiveStore/API Tokens/Alchemy` | LiveStore account: Workers Scripts edit, Secrets Store edit |
| `CLOUDFLARE_ACCOUNT_ID` | `op://Private/Cloudflare LiveStore/Account ID`         | —                                                           |

## Rotating the Mixedbread API key

1Password is canonical (`LS.DEL.INFRA-R03`).

1. Create a new key in the Mixedbread dashboard.
2. Replace the value in the existing 1Password item (same reference the tasks read).
3. `dt infra:push-key` (copies it into the `MXBAI_API_KEY` Actions secret).
4. Dispatch `action=plan`, then `action=deploy`. This updates the secret env
   var on both docs sites. The deploy also uses the new key to read the
   stores, so an invalid key fails here first.
5. Rebuild both docs sites. Netlify bakes env vars into the function bundle at
   build time; a restored deploy keeps the old key. Prod:
   `gh workflow run deploy-prod.yml --ref docs/stable -f target=docs`; dev: the
   next push to `main`, or a manual CI run.
6. Revoke the old key in Mixedbread.
7. Re-run the index syncs: `gh workflow run sync-docs.yml -f target=dev` and
   `gh workflow run deploy-prod.yml --ref docs/stable -f target=search`.

## Cutover from OpenTofu (one-off)

OpenTofu owned nothing server-side: its state was committed, encrypted, in this
repository. Removing the HCL and the state file is the whole teardown. **Never
run `tofu destroy`**: it would delete the live env vars and DNS records.

1. `dt infra:push-key` (the `MXBAI_API_KEY` Actions secret was stale), and
   set the `ALCHEMY_CLOUDFLARE_API_TOKEN` Actions secret from the issued
   state-store token.
2. Dispatch `action=bootstrap` once (creates the state store Worker).
3. Dispatch `action=plan` with `adopt=true`: expect only adoptions and the two
   secret env var writes. Any DNS, domain or store create/replace means an
   identity mismatch: stop.
4. Dispatch `action=deploy` with `adopt=true`.
5. Dispatch `action=plan` (expect no changes) and `action=drift` (expect exit 0).
6. Rotation steps 5 and 7.
7. Delete the `TOFU_STATE_ENCRYPTION_PASSPHRASE` repository secret and archive
   the `livestore-tofu-state-encryption` 1Password item.
