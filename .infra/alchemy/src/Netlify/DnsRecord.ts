import { Unowned } from 'alchemy/AdoptPolicy'
import { isResolved } from 'alchemy/Diff'
import * as Provider from 'alchemy/Provider'
import { Resource } from 'alchemy/Resource'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'

import { netlify } from './Api.ts'
import type { Providers } from './Providers.ts'

/**
 * Record types Netlify accepts through the API. `NETLIFY`-type records are
 * created by Netlify from a site's domain settings and cannot be declared —
 * see `SiteDomains` and context/03-delivery/04-infrastructure/.reference/netlify-provider-limitations.md.
 */
export type DnsRecordType = 'A' | 'AAAA' | 'ALIAS' | 'CAA' | 'CNAME' | 'MX' | 'NS' | 'SPF' | 'TXT'

export interface DnsRecordProps {
  /** Netlify DNS zone id. The zone itself is never managed, only records in it. */
  zoneId: string
  type: DnsRecordType
  /** Fully qualified hostname, e.g. `clerk.livestore.dev`. */
  hostname: string
  value: string
  ttl?: number
}

export interface DnsRecordAttributes {
  recordId: string
  zoneId: string
  type: string
  hostname: string
  value: string
}

export interface DnsRecord extends Resource<
  'Netlify.DnsRecord',
  DnsRecordProps,
  DnsRecordAttributes,
  never,
  Providers
> {}

/**
 * One hand-authored record in a Netlify-hosted DNS zone.
 *
 * Netlify has no update endpoint for records, so any change is a replacement.
 * Adoption matches an existing record on (type, hostname, value), which is
 * exactly how the OpenTofu import identified them, so the cutover is a
 * zero-write `--adopt` rather than a delete-and-recreate of live mail/auth DNS.
 */
export const DnsRecord = Resource<DnsRecord>('Netlify.DnsRecord')

export class DnsRecordMissing extends Data.TaggedError('DnsRecordMissing')<{ readonly message: string }> {}

export const DnsRecordProvider = () =>
  Provider.succeed(DnsRecord, {
    stables: ['recordId'],

    diff: Effect.fn(function* ({ news, olds }) {
      if (isResolved(news) === false || olds === undefined) return
      if (
        news.zoneId !== olds.zoneId ||
        news.type !== olds.type ||
        news.hostname !== olds.hostname ||
        news.value !== olds.value ||
        news.ttl !== olds.ttl
      ) {
        // Delete first: a second CNAME on the same hostname is invalid DNS.
        return { action: 'replace', deleteFirst: true } as const
      }
    }),

    read: Effect.fn(function* ({ olds, output }) {
      if (output !== undefined) {
        const live = yield* netlify<ObservedRecord>({ method: 'GET', path: recordPath(output.zoneId, output.recordId) })
        return live === undefined ? undefined : toAttributes(output.zoneId, live)
      }
      const match = yield* findMatching(olds)
      return match === undefined ? undefined : Unowned(toAttributes(olds.zoneId, match))
    }),

    reconcile: Effect.fn(function* ({ news, output }) {
      const existing =
        output === undefined
          ? yield* findMatching(news)
          : yield* netlify<ObservedRecord>({ method: 'GET', path: recordPath(output.zoneId, output.recordId) })
      if (existing !== undefined && matches(existing, news) === true) {
        return toAttributes(news.zoneId, existing)
      }
      if (existing !== undefined && output !== undefined) {
        // Our own record was edited out-of-band; records cannot be updated in place.
        yield* netlify({ method: 'DELETE', path: recordPath(output.zoneId, output.recordId) })
      }
      const created = yield* netlify<ObservedRecord>({
        method: 'POST',
        path: `/dns_zones/${encodeURIComponent(news.zoneId)}/dns_records`,
        body: {
          type: news.type,
          hostname: news.hostname,
          value: news.value,
          ...(news.ttl === undefined ? {} : { ttl: news.ttl }),
        },
      })
      if (created === undefined) {
        return yield* new DnsRecordMissing({ message: `${news.type} ${news.hostname}: create returned no record` })
      }
      return toAttributes(news.zoneId, created)
    }),

    delete: Effect.fn(function* ({ output }) {
      yield* netlify({ method: 'DELETE', path: recordPath(output.zoneId, output.recordId) })
    }),

    list: () => Effect.succeed([]),
  })

interface ObservedRecord {
  readonly id: string
  readonly type: string
  readonly hostname: string
  readonly value: string
}

const recordPath = (zoneId: string, recordId: string) =>
  `/dns_zones/${encodeURIComponent(zoneId)}/dns_records/${encodeURIComponent(recordId)}`

const matches = (record: ObservedRecord, props: DnsRecordProps) =>
  record.type === props.type && record.hostname === props.hostname && record.value === props.value

const findMatching = (props: DnsRecordProps) =>
  netlify<ReadonlyArray<ObservedRecord>>({
    method: 'GET',
    path: `/dns_zones/${encodeURIComponent(props.zoneId)}/dns_records`,
  }).pipe(Effect.map((records) => (records ?? []).find((record) => matches(record, props))))

const toAttributes = (zoneId: string, record: ObservedRecord): DnsRecordAttributes => ({
  recordId: record.id,
  zoneId,
  type: record.type,
  hostname: record.hostname,
  value: record.value,
})
