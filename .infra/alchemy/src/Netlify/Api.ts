import * as Config from 'effect/Config'
import * as Effect from 'effect/Effect'

import { type ApiRequest, requestJson } from '../internal/http.ts'

/**
 * Netlify personal access token, read lazily inside each lifecycle handler so
 * building the provider layer never touches credentials.
 *
 * Locally the `dt infra:*` tasks export it from the Netlify CLI login (or
 * 1Password); CI passes the existing `NETLIFY_AUTH_TOKEN` repository secret.
 */
export const netlifyToken = Config.Redacted('NETLIFY_AUTH_TOKEN')

/** Call the Netlify REST API (`https://api.netlify.com/api/v1`). */
export const netlify = <A>(request: Omit<ApiRequest, 'service' | 'baseUrl' | 'token'>) =>
  Effect.gen(function* () {
    const token = yield* netlifyToken
    return yield* requestJson<A>({ ...request, service: 'Netlify', baseUrl: 'https://api.netlify.com/api/v1', token })
  })
