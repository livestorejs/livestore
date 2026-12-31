/**
 * Offline tests for the in-repo Netlify and Mixedbread providers.
 *
 * Each test resolves the real provider service from its layer and drives its
 * lifecycle handlers against an in-memory fake of the provider API (global
 * `fetch` is stubbed), so no credential or network is involved. They pin the
 * properties the cutover relies on: adoption is explicit (`Unowned`) and
 * write-free, secret values never reach attributes or errors, and converged
 * resources cause no writes.
 */
import { Unowned } from 'alchemy/AdoptPolicy'
import { Provider } from 'alchemy/Provider'
import type { ResourceLike } from 'alchemy/Resource'
import * as Effect from 'effect/Effect'
import type * as Layer from 'effect/Layer'
import * as Redacted from 'effect/Redacted'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Store } from '../src/Mixedbread/Store.ts'
import { StoreProvider } from '../src/Mixedbread/Store.ts'
import type { DnsRecord } from '../src/Netlify/DnsRecord.ts'
import { DnsRecordProvider } from '../src/Netlify/DnsRecord.ts'
import type { EnvVar, EnvVarProps } from '../src/Netlify/EnvVar.ts'
import { EnvVarProvider } from '../src/Netlify/EnvVar.ts'
import type { SiteDomains } from '../src/Netlify/SiteDomains.ts'
import { SiteDomainsProvider } from '../src/Netlify/SiteDomains.ts'

const SECRET = 'mxb_test_value_that_must_never_leak'

describe('Netlify.EnvVar', () => {
  const props: EnvVarProps = {
    accountId: 'team',
    siteId: 'site',
    key: 'MXBAI_API_KEY',
    scopes: ['builds', 'functions', 'runtime'],
    contexts: ['production', 'deploy-preview', 'branch-deploy', 'dev'],
    value: Redacted.make(SECRET),
  }
  const liveSecret = {
    key: 'MXBAI_API_KEY',
    is_secret: true,
    scopes: ['runtime', 'builds', 'functions'],
    // Netlify masks every context of a secret except `dev`, which it returns in plaintext.
    values: [
      { context: 'production', value: '****leak' },
      { context: 'deploy-preview', value: '****leak' },
      { context: 'branch-deploy', value: '****leak' },
      { context: 'dev', value: SECRET },
    ],
  }

  it('adopts an existing variable only as Unowned, without copying secret values', async () => {
    api.route('GET', '/api/v1/accounts/team/env/MXBAI_API_KEY?site_id=site', () => liveSecret)
    const service = await providerService<EnvVar>('Netlify.EnvVar', EnvVarProvider())

    const attributes = await run(service.read!({ ...lifecycle, olds: props, output: undefined }))

    expect(attributes).toBeDefined()
    expect(Unowned.is(attributes)).toBe(true)
    expect(attributes?.contexts).toEqual(['branch-deploy', 'deploy-preview', 'dev', 'production'])
    expect(attributes?.plainValues).toEqual([])
    expect(JSON.stringify(attributes)).not.toContain(SECRET)
    expect(api.writes()).toEqual([])
  })

  it('writes the secret on adoption, then skips the write while the value is unchanged', async () => {
    api.route('GET', '/api/v1/accounts/team/env/MXBAI_API_KEY?site_id=site', () => liveSecret)
    api.route('PUT', '/api/v1/accounts/team/env/MXBAI_API_KEY?site_id=site', () => liveSecret)
    const service = await providerService<EnvVar>('Netlify.EnvVar', EnvVarProvider())

    await run(service.reconcile({ ...lifecycle, news: props, olds: undefined, output: undefined }))
    expect(api.writes()).toEqual(['PUT /api/v1/accounts/team/env/MXBAI_API_KEY?site_id=site'])

    api.clearWrites()
    await run(service.reconcile({ ...lifecycle, news: props, olds: props, output: undefined }))
    expect(api.writes()).toEqual([])

    await run(
      service.reconcile({
        ...lifecycle,
        news: { ...props, value: Redacted.make('rotated') },
        olds: props,
        output: undefined,
      }),
    )
    expect(api.writes()).toEqual(['PUT /api/v1/accounts/team/env/MXBAI_API_KEY?site_id=site'])
  })

  it('rewrites when a context was removed out-of-band', async () => {
    const dropped = { ...liveSecret, values: liveSecret.values.filter((value) => value.context !== 'production') }
    api.route('GET', '/api/v1/accounts/team/env/MXBAI_API_KEY?site_id=site', () => dropped)
    api.route('PUT', '/api/v1/accounts/team/env/MXBAI_API_KEY?site_id=site', () => liveSecret)
    const service = await providerService<EnvVar>('Netlify.EnvVar', EnvVarProvider())

    await run(service.reconcile({ ...lifecycle, news: props, olds: props, output: undefined }))

    expect(api.writes()).toEqual(['PUT /api/v1/accounts/team/env/MXBAI_API_KEY?site_id=site'])
  })

  it("refuses a secret declared for the 'all' context", async () => {
    const service = await providerService<EnvVar>('Netlify.EnvVar', EnvVarProvider())

    const exit = await Effect.runPromiseExit(
      service.reconcile({ ...lifecycle, news: { ...props, contexts: ['all'] }, olds: undefined, output: undefined }),
    )

    expect(exit._tag).toBe('Failure')
    expect(api.writes()).toEqual([])
  })

  it('keeps response bodies (which may echo secrets) out of errors', async () => {
    api.route(
      'GET',
      '/api/v1/accounts/team/env/MXBAI_API_KEY?site_id=site',
      () => new Response(SECRET, { status: 500 }),
    )
    const service = await providerService<EnvVar>('Netlify.EnvVar', EnvVarProvider())

    const exit = await Effect.runPromiseExit(service.read!({ ...lifecycle, olds: props, output: undefined }))

    expect(exit._tag).toBe('Failure')
    expect(JSON.stringify(exit)).not.toContain(SECRET)
  })
})

describe('Netlify.DnsRecord', () => {
  const props = {
    zoneId: 'zone',
    type: 'CNAME',
    hostname: 'clerk.livestore.dev',
    value: 'frontend-api.clerk.services',
  } as const
  const live = { id: 'rec1', type: 'CNAME', hostname: 'clerk.livestore.dev', value: 'frontend-api.clerk.services' }

  it('adopts a matching record as Unowned and converges without writes', async () => {
    api.route('GET', '/api/v1/dns_zones/zone/dns_records', () => [
      { id: 'other', type: 'TXT', hostname: 'x.livestore.dev', value: 'y' },
      live,
    ])
    const service = await providerService<DnsRecord>('Netlify.DnsRecord', DnsRecordProvider())

    const attributes = await run(service.read!({ ...lifecycle, olds: props, output: undefined }))
    expect(Unowned.is(attributes)).toBe(true)
    expect(attributes?.recordId).toBe('rec1')

    const converged = await run(service.reconcile({ ...lifecycle, news: props, olds: undefined, output: undefined }))
    expect(converged.recordId).toBe('rec1')
    expect(api.writes()).toEqual([])
  })
})

describe('Netlify.SiteDomains', () => {
  it('releases a custom domain claim by sending null', async () => {
    api.route('GET', '/api/v1/sites/orphan', () => ({ custom_domain: 'old.livestore.dev', domain_aliases: [] }))
    api.route('PATCH', '/api/v1/sites/orphan', (body) => {
      expect(body).toEqual({ custom_domain: null, domain_aliases: [] })
      return { custom_domain: null, domain_aliases: [] }
    })
    const service = await providerService<SiteDomains>('Netlify.SiteDomains', SiteDomainsProvider())

    const attributes = await run(
      service.reconcile({
        ...lifecycle,
        news: { siteId: 'orphan', customDomain: null },
        olds: undefined,
        output: undefined,
      }),
    )

    expect(attributes.customDomain).toBeNull()
    expect(api.writes()).toEqual(['PATCH /api/v1/sites/orphan'])
  })

  it('makes no write when the claims already match', async () => {
    api.route('GET', '/api/v1/sites/dev', () => ({
      custom_domain: 'dev.docs.livestore.dev',
      domain_aliases: ['next.livestore.dev'],
    }))
    const service = await providerService<SiteDomains>('Netlify.SiteDomains', SiteDomainsProvider())

    await run(
      service.reconcile({
        ...lifecycle,
        news: { siteId: 'dev', customDomain: 'dev.docs.livestore.dev', domainAliases: ['next.livestore.dev'] },
        olds: undefined,
        output: undefined,
      }),
    )

    expect(api.writes()).toEqual([])
  })
})

describe('Mixedbread.Store', () => {
  it('adopts an existing store by name as Unowned and converges without writes', async () => {
    api.route('GET', '/v1/stores/livestore-docs-prod', () => ({ id: 'store-id', name: 'livestore-docs-prod' }))
    const service = await providerService<Store>('Mixedbread.Store', StoreProvider())

    const attributes = await run(
      service.read!({ ...lifecycle, olds: { name: 'livestore-docs-prod' }, output: undefined }),
    )
    expect(Unowned.is(attributes)).toBe(true)
    expect(attributes?.storeId).toBe('store-id')

    await run(
      service.reconcile({ ...lifecycle, news: { name: 'livestore-docs-prod' }, olds: undefined, output: undefined }),
    )
    expect(api.writes()).toEqual([])
  })
})

/** In-memory fake of the Netlify and Mixedbread HTTP APIs behind a stubbed global `fetch`. */
const api = (() => {
  type Handler = (body: unknown) => unknown
  let routes = new Map<string, Handler>()
  let writes: string[] = []
  return {
    route: (method: string, path: string, handler: Handler) => routes.set(`${method} ${path}`, handler),
    writes: () => writes,
    clearWrites: () => {
      writes = []
    },
    reset: () => {
      routes = new Map()
      writes = []
    },
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      const method = init?.method ?? 'GET'
      const key = `${method} ${url.pathname}${url.search}`
      if (method !== 'GET') writes.push(key)
      const handler = routes.get(key)
      if (handler === undefined) return new Response('not found', { status: 404 })
      const result = handler(typeof init?.body === 'string' ? JSON.parse(init.body) : undefined)
      return result instanceof Response ? result : new Response(JSON.stringify(result), { status: 200 })
    },
  }
})()

beforeEach(() => {
  api.reset()
  vi.stubGlobal('fetch', api.fetch)
  vi.stubEnv('NETLIFY_AUTH_TOKEN', 'netlify-test-token')
  vi.stubEnv('MXBAI_API_KEY', SECRET)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

/** Fields every lifecycle call carries; the providers under test ignore them. */
const lifecycle = {
  id: 'Test',
  fqn: 'Test',
  instanceId: 'instance',
  bindings: [],
  session: {} as never,
}

const providerService = <R extends ResourceLike>(type: R['Type'], layer: Layer.Layer<Provider<R>>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* Provider<R>(type)
    }).pipe(Effect.provide(layer)),
  )

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
