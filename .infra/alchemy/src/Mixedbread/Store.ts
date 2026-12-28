import { Unowned } from 'alchemy/AdoptPolicy'
import { isResolved } from 'alchemy/Diff'
import * as Provider from 'alchemy/Provider'
import { Resource } from 'alchemy/Resource'
import * as Config from 'effect/Config'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'

import { type ApiRequest, requestJson } from '../internal/http.ts'
import type { Providers } from './Providers.ts'

export interface StoreProps {
  /** Store name; unique within the Mixedbread organization and usable as an identifier. */
  name: string
  description?: string
}

export interface StoreAttributes {
  storeId: string
  name: string
  description: string | null
}

export interface Store extends Resource<'Mixedbread.Store', StoreProps, StoreAttributes, never, Providers> {}

/**
 * A Mixedbread vector store backing one docs search surface (LS.DOCS.SEARCH-R03).
 *
 * Only the store's identity and metadata are declared. Its *contents* are
 * runtime data written by the `docs:search:sync:*` tasks, so they are neither
 * diffed nor part of drift. Declare stores with `RemovalPolicy.protect()`:
 * deleting one discards the index and changes the id every surface reads.
 */
export const Store = Resource<Store>('Mixedbread.Store')

export class StoreMissing extends Data.TaggedError('StoreMissing')<{ readonly message: string }> {}

export const StoreProvider = () =>
  Provider.succeed(Store, {
    stables: ['storeId'],

    diff: Effect.fn(function* ({ news, olds }) {
      if (isResolved(news) === false || olds === undefined) return
      // Renaming would orphan every consumer that resolves the store by name.
      if (news.name !== olds.name) return { action: 'replace' } as const
    }),

    read: Effect.fn(function* ({ olds, output }) {
      const live = yield* getStore(output?.storeId ?? olds.name)
      if (live === undefined) return undefined
      const attributes = toAttributes(live)
      return output === undefined ? Unowned(attributes) : attributes
    }),

    reconcile: Effect.fn(function* ({ news, output }) {
      let live = yield* getStore(output?.storeId ?? news.name)
      if (live === undefined) {
        live = yield* mixedbread<ObservedStore>({
          method: 'POST',
          path: '/v1/stores',
          body: { name: news.name, ...(news.description === undefined ? {} : { description: news.description }) },
        })
      } else if (news.description !== undefined && (live.description ?? null) !== news.description) {
        live = yield* mixedbread<ObservedStore>({
          method: 'PUT',
          path: `/v1/stores/${encodeURIComponent(live.id)}`,
          body: { description: news.description },
        })
      }
      if (live === undefined) {
        return yield* new StoreMissing({ message: `Mixedbread store ${news.name} is not visible after write` })
      }
      return toAttributes(live)
    }),

    delete: Effect.fn(function* ({ output }) {
      yield* mixedbread({ method: 'DELETE', path: `/v1/stores/${encodeURIComponent(output.storeId)}` })
    }),

    list: () => Effect.succeed([]),
  })

/**
 * The Mixedbread API key doubles as the management credential: it is the same
 * 1Password-canonical value the stack projects into GitHub and Netlify, so a
 * rotation is verified against the API by the very deploy that publishes it.
 */
const mixedbreadApiKey = Config.Redacted('MXBAI_API_KEY')

const mixedbread = <A>(request: Omit<ApiRequest, 'service' | 'baseUrl' | 'token'>) =>
  Effect.gen(function* () {
    const token = yield* mixedbreadApiKey
    return yield* requestJson<A>({ ...request, service: 'Mixedbread', baseUrl: 'https://api.mixedbread.com', token })
  })

interface ObservedStore {
  readonly id: string
  readonly name: string
  readonly description?: string | null
}

const getStore = (identifier: string) =>
  mixedbread<ObservedStore>({ method: 'GET', path: `/v1/stores/${encodeURIComponent(identifier)}` })

const toAttributes = (store: ObservedStore): StoreAttributes => ({
  storeId: store.id,
  name: store.name,
  description: store.description ?? null,
})
