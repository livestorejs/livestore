import { isResolved } from 'alchemy/Diff'
import * as Provider from 'alchemy/Provider'
import { Resource } from 'alchemy/Resource'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'

import { sameSet } from '../internal/http.ts'
import { netlify } from './Api.ts'
import type { Providers } from './Providers.ts'

export interface SiteDomainsProps {
  /** Site referenced by literal id. The site, its builds and deploys are never managed. */
  siteId: string
  /**
   * Primary custom domain. `null` asserts the site claims no custom domain —
   * which is what keeps Netlify from publishing a `NETLIFY`-type record for
   * it. Unlike the OpenTofu provider, the API accepts `null` and clears the
   * claim, so the release no longer needs an out-of-band call.
   */
  customDomain: string | null
  domainAliases?: ReadonlyArray<string>
}

export interface SiteDomainsAttributes {
  siteId: string
  customDomain: string | null
  /** Sorted. */
  domainAliases: ReadonlyArray<string>
}

export interface SiteDomains extends Resource<
  'Netlify.SiteDomains',
  SiteDomainsProps,
  SiteDomainsAttributes,
  never,
  Providers
> {}

/**
 * The custom-domain claims of one Netlify site.
 *
 * The claims are a property of a site that always exists, so there is no
 * ownership question: `read` returns plain attributes and adoption is silent,
 * with `plan` showing any convergence write. Removing the declaration releases
 * management only — `delete` never edits the site, because a missing
 * declaration must not take a live docs domain offline.
 */
export const SiteDomains = Resource<SiteDomains>('Netlify.SiteDomains')

export class SiteNotFound extends Data.TaggedError('SiteNotFound')<{ readonly message: string }> {}

export const SiteDomainsProvider = () =>
  Provider.succeed(SiteDomains, {
    diff: Effect.fn(function* ({ news, olds }) {
      if (isResolved(news) === false || olds === undefined) return
      if (news.siteId !== olds.siteId) return { action: 'replace' } as const
    }),

    read: Effect.fn(function* ({ olds }) {
      const site = yield* getSite(olds.siteId)
      return site === undefined ? undefined : toAttributes(olds.siteId, site)
    }),

    reconcile: Effect.fn(function* ({ news }) {
      const site = yield* getSite(news.siteId)
      if (site === undefined) {
        // Never create a site: a missing site is an incident, not a plan step.
        return yield* new SiteNotFound({ message: `Netlify site ${news.siteId} does not exist` })
      }
      const desiredAliases = news.domainAliases ?? []
      const observed = toAttributes(news.siteId, site)
      if (observed.customDomain === news.customDomain && sameSet(observed.domainAliases, desiredAliases) === true) {
        return observed
      }
      const updated = yield* netlify<ObservedSite>({
        method: 'PATCH',
        path: `/sites/${encodeURIComponent(news.siteId)}`,
        body: { custom_domain: news.customDomain, domain_aliases: desiredAliases },
      })
      return toAttributes(news.siteId, updated ?? site)
    }),

    delete: () => Effect.void,

    list: () => Effect.succeed([]),
  })

interface ObservedSite {
  readonly custom_domain?: string | null
  readonly domain_aliases?: ReadonlyArray<string> | null
}

const getSite = (siteId: string) =>
  netlify<ObservedSite>({ method: 'GET', path: `/sites/${encodeURIComponent(siteId)}` })

const toAttributes = (siteId: string, site: ObservedSite): SiteDomainsAttributes => ({
  siteId,
  customDomain: site.custom_domain === undefined || site.custom_domain === '' ? null : site.custom_domain,
  domainAliases: [...(site.domain_aliases ?? [])].toSorted(),
})
