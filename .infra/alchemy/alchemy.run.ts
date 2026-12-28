/**
 * LiveStore third-party infrastructure, declared as one Alchemy stack.
 *
 * Replaces the OpenTofu configuration that lived under `.infra/iac/netlify/`
 * and extends it with the resources that configuration could not own safely:
 * the Mixedbread vector stores and every projection of the Mixedbread API key.
 * Intent and rules: context/03-delivery/04-infrastructure/spec.md.
 *
 * Run it through the devenv tasks (`dt infra:plan`, `dt infra:deploy`,
 * `dt infra:drift`), never through a bare `alchemy` invocation: the tasks
 * resolve credentials from 1Password and always pin `--stage prod`.
 *
 * Secret flow (LS.DEL.INFRA-R03): 1Password holds the Mixedbread key. The
 * stack reads it once as `MXBAI_API_KEY` and writes every projection of it —
 * the `MXBAI_API_KEY` GitHub Actions secret and the secret env var on both docs
 * sites — so a rotation is: replace the 1Password value, run `dt infra:deploy`.
 */
import * as Cloudflare from '@alchemy.run/cloudflare'
import * as GitHub from '@alchemy.run/github'
import * as Alchemy from 'alchemy'
import * as Output from 'alchemy/Output'
import * as RemovalPolicy from 'alchemy/RemovalPolicy'
import * as Config from 'effect/Config'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Redacted from 'effect/Redacted'

import * as Mixedbread from './src/Mixedbread/index.ts'
import * as Netlify from './src/Netlify/index.ts'

/** The only stage. Every other stage name is refused (see `requireProdStage`). */
export const STAGE = 'prod'

export const GITHUB_REPOSITORY = { owner: 'livestorejs', repository: 'livestore' } as const

/** Netlify `livestore` team. Literal ids: sites and the zone are referenced, never managed. */
export const NETLIFY_TEAM_ID = '66db1fd95431120089f47e20'
export const LIVESTORE_DEV_ZONE_ID = '6729e87827f61742878061ad'

/**
 * Each docs surface owns its own search store (LS.DOCS.SEARCH-R03): `dev`
 * tracks `main`, `prod` tracks the published stable release.
 */
export const docsSurfaces = {
  prod: {
    siteId: 'abeae053-d336-480a-a0fe-f0aaaacaa74e',
    customDomain: 'docs.livestore.dev',
    domainAliases: [],
    storeName: 'livestore-docs-prod',
    storeIdSecret: 'MXBAI_VECTOR_STORE_ID_PROD',
  },
  dev: {
    siteId: 'e02ba783-ea85-4be1-8b7f-c1b2b4d0d307',
    customDomain: 'dev.docs.livestore.dev',
    domainAliases: ['next.livestore.dev'],
    storeName: 'livestore-docs-dev',
    storeIdSecret: 'MXBAI_VECTOR_STORE_ID_DEV',
  },
} as const

/**
 * Sites of the removed `web-todomvc-custom-elements` example. Their
 * `livestore.dev` claims were released; declaring them with no custom domain
 * keeps it that way (a reappearing claim shows up as drift).
 */
export const orphanSiteIds = {
  todomvcCustomElementsProd: '658e1eb4-6a63-4a26-acd4-4ffc439c70a8',
  todomvcCustomElementsDev: 'a9c428da-cd8c-4d06-9904-05de40bd277e',
} as const

/**
 * Hand-authored records in the Netlify-hosted `livestore.dev` zone. Ten serve
 * a live Clerk instance with no known consumer (LS.DEL.INFRA-DQ2); they are
 * declared because they are load-bearing, not because their purpose is known.
 */
export const livestoreDevDnsRecords: Record<
  string,
  readonly [type: Netlify.DnsRecordType, hostname: string, value: string]
> = {
  Accounts: ['CNAME', 'accounts.livestore.dev', 'accounts.clerk.services'],
  AccountsDev: ['CNAME', 'accounts.dev.livestore.dev', 'accounts.clerk.services'],
  Atproto: ['TXT', '_atproto.livestore.dev', 'did=did:plc:dfj2wvnu7ihimhqelg2w6rhs'],
  Clerk: ['CNAME', 'clerk.livestore.dev', 'frontend-api.clerk.services'],
  ClerkDev: ['CNAME', 'clerk.dev.livestore.dev', 'frontend-api.clerk.services'],
  Clk2DomainKey: ['CNAME', 'clk2._domainkey.livestore.dev', 'dkim2.60jvf0ud8f6z.clerk.services'],
  Clk2DomainKeyDev: ['CNAME', 'clk2._domainkey.dev.livestore.dev', 'dkim2.h0a6cebiky4v.clerk.services'],
  ClkDomainKey: ['CNAME', 'clk._domainkey.livestore.dev', 'dkim1.60jvf0ud8f6z.clerk.services'],
  ClkDomainKeyDev: ['CNAME', 'clk._domainkey.dev.livestore.dev', 'dkim1.h0a6cebiky4v.clerk.services'],
  ClkMail: ['CNAME', 'clkmail.livestore.dev', 'mail.60jvf0ud8f6z.clerk.services'],
  ClkMailDev: ['CNAME', 'clkmail.dev.livestore.dev', 'mail.h0a6cebiky4v.clerk.services'],
}

export class WrongStage extends Data.TaggedError('WrongStage')<{ readonly message: string }> {}

export default Alchemy.Stack(
  'LivestoreInfra',
  {
    providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers(), Netlify.providers(), Mixedbread.providers()),
    /**
     * Remote state in the LiveStore Cloudflare account: a Worker + SQLite
     * Durable Object, with its bearer token and encryption key in the
     * account's Secrets Store. Needs no R2 (not enabled on the account) and
     * keeps secret-bearing state out of the public repository (LS.DEL.INFRA-R02).
     * A dedicated Worker name keeps it apart from any other Alchemy user of the account.
     */
    state: Cloudflare.state({ workerName: 'livestore-alchemy-state' }),
  },
  Effect.gen(function* () {
    yield* requireProdStage

    /** 1Password-canonical; the devenv tasks export it via op-proxy (CI: the GitHub secret). */
    const mxbaiApiKey = yield* Config.Redacted('MXBAI_API_KEY')

    yield* GitHub.Secret('GithubMxbaiApiKey', {
      ...GITHUB_REPOSITORY,
      name: 'MXBAI_API_KEY',
      value: mxbaiApiKey,
    })

    const docsSearchStoreIdProd = yield* declareDocsSurface('prod', mxbaiApiKey)
    const docsSearchStoreIdDev = yield* declareDocsSurface('dev', mxbaiApiKey)

    for (const [name, siteId] of Object.entries(orphanSiteIds)) {
      yield* Netlify.SiteDomains(`OrphanDomains${capitalize(name)}`, { siteId, customDomain: null })
    }

    for (const [name, [type, hostname, value]] of Object.entries(livestoreDevDnsRecords)) {
      yield* Netlify.DnsRecord(`LivestoreDevDns${name}`, { zoneId: LIVESTORE_DEV_ZONE_ID, type, hostname, value }).pipe(
        RemovalPolicy.protect(),
      )
    }

    return { docsSearchStoreIdProd, docsSearchStoreIdDev }
  }),
)

/**
 * Everything one docs surface needs for search: its own store, the store id and
 * API key on its Netlify site, the store id as a GitHub secret for the sync
 * workflows, and the site's custom-domain claims.
 */
const declareDocsSurface = (surface: keyof typeof docsSurfaces, mxbaiApiKey: Redacted.Redacted<string>) =>
  Effect.gen(function* () {
    const docs = docsSurfaces[surface]
    const suffix = surface === 'prod' ? 'Prod' : 'Dev'

    // No `description`: adoption of the existing stores must not write to them.
    const store = yield* Mixedbread.Store(`DocsSearchStore${suffix}`, { name: docs.storeName }).pipe(
      RemovalPolicy.protect(),
    )

    // Workflows read the store id from a secret today; ids are not secret, but
    // keeping the name avoids touching every consumer in the same change.
    yield* GitHub.Secret(`GithubMxbaiStoreId${suffix}`, {
      ...GITHUB_REPOSITORY,
      name: docs.storeIdSecret,
      value: Output.map(store.storeId, (id) => Redacted.make(id)),
    })

    yield* Netlify.EnvVar(`DocsMxbaiApiKey${suffix}`, {
      accountId: NETLIFY_TEAM_ID,
      siteId: docs.siteId,
      key: 'MXBAI_API_KEY',
      // `runtime` is read by /api/search; `builds` by the Starlight plugin in docs/astro.config.ts.
      scopes: ['builds', 'functions', 'runtime'],
      contexts: ['production', 'deploy-preview', 'branch-deploy', 'dev'],
      value: mxbaiApiKey,
    })

    yield* Netlify.EnvVar(`DocsMxbaiStoreId${suffix}`, {
      accountId: NETLIFY_TEAM_ID,
      siteId: docs.siteId,
      key: 'MXBAI_VECTOR_STORE_ID',
      scopes: ['builds', 'functions', 'runtime'],
      contexts: ['all'],
      value: store.storeId,
    })

    yield* Netlify.SiteDomains(`DocsDomains${suffix}`, {
      siteId: docs.siteId,
      customDomain: docs.customDomain,
      domainAliases: docs.domainAliases,
    }).pipe(RemovalPolicy.protect())

    return store.storeId
  })

/**
 * A forgotten `--stage` would otherwise default to `live_$USER`: a fresh, empty
 * stage that tries to adopt or create production resources a second time.
 */
const requireProdStage = Effect.gen(function* () {
  const stack = yield* Alchemy.Stack
  if (stack.stage !== STAGE) {
    // A defect, not a typed failure: the stack program's error channel is
    // reserved for ConfigError, and this is an operator mistake to stop on.
    return yield* Effect.die(
      new WrongStage({
        message: `LivestoreInfra only has the '${STAGE}' stage (got '${stack.stage}'). Use the dt infra:* tasks.`,
      }),
    )
  }
})

const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1)
