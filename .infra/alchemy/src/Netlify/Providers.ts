import * as Provider from 'alchemy/Provider'
import * as Layer from 'effect/Layer'

import { DnsRecord, DnsRecordProvider } from './DnsRecord.ts'
import { EnvVar, EnvVarProvider } from './EnvVar.ts'
import { SiteDomains, SiteDomainsProvider } from './SiteDomains.ts'

/**
 * Minimal in-repo Netlify provider collection. Alchemy ships no Netlify
 * provider, so this covers exactly the resource types LiveStore declares.
 */
export class Providers extends Provider.ProviderCollection<Providers>()('Netlify') {}

export const providers = () =>
  Layer.effect(Providers, Provider.collection([DnsRecord, EnvVar, SiteDomains])).pipe(
    Layer.provide(Layer.mergeAll(DnsRecordProvider(), EnvVarProvider(), SiteDomainsProvider())),
  )
