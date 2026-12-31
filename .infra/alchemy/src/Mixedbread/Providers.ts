import * as Provider from 'alchemy/Provider'
import * as Layer from 'effect/Layer'

import { Store, StoreProvider } from './Store.ts'

/** In-repo Mixedbread provider: Alchemy ships none, and LiveStore only needs vector stores. */
export class Providers extends Provider.ProviderCollection<Providers>()('Mixedbread') {}

export const providers = () =>
  Layer.effect(Providers, Provider.collection([Store])).pipe(Layer.provide(StoreProvider()))
