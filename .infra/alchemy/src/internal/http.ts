import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Redacted from 'effect/Redacted'

/**
 * A failed call to a third-party management API.
 *
 * Deliberately carries only the method, path and status — never the response
 * body. Some of the APIs used here echo credential values back (Netlify returns
 * the `dev` context of a *secret* environment variable in plaintext), and an
 * error message is the easiest way for such a value to end up in a CI log.
 */
export class ApiError extends Data.TaggedError('ApiError')<{
  readonly service: string
  readonly method: string
  readonly path: string
  readonly status: number
  readonly message: string
}> {}

export interface ApiRequest {
  readonly service: string
  readonly baseUrl: string
  readonly token: Redacted.Redacted<string>
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  readonly path: string
  readonly body?: unknown
}

/**
 * JSON request against a bearer-token API. Resolves to `undefined` on 404 so
 * providers can model "absent" without catching, which is what `read` and the
 * observe step of `reconcile` need.
 */
export const requestJson = <A>(request: ApiRequest): Effect.Effect<A | undefined, ApiError> =>
  Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(`${request.baseUrl}${request.path}`, {
        method: request.method,
        signal,
        headers: {
          authorization: `Bearer ${Redacted.value(request.token)}`,
          accept: 'application/json',
          ...(request.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
      })
      if (response.status === 404) return { ok: true as const, value: undefined }
      if (response.ok === false) return { ok: false as const, status: response.status }
      const text = await response.text()
      return { ok: true as const, value: text === '' ? undefined : (JSON.parse(text) as A) }
    },
    catch: (cause) =>
      new ApiError({
        service: request.service,
        method: request.method,
        path: request.path,
        status: 0,
        message: `${request.service} ${request.method} ${request.path} failed before a response: ${String(cause)}`,
      }),
  }).pipe(
    Effect.flatMap((result) =>
      result.ok === true
        ? Effect.succeed(result.value)
        : Effect.fail(
            new ApiError({
              service: request.service,
              method: request.method,
              path: request.path,
              status: result.status,
              message: `${request.service} ${request.method} ${request.path} returned HTTP ${result.status}`,
            }),
          ),
    ),
  )

/** Order-insensitive equality for the string sets (scopes, contexts, aliases) providers compare. */
export const sameSet = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean => {
  const left = [...a].toSorted()
  const right = [...b].toSorted()
  return left.length === right.length && left.every((value, index) => value === right[index])
}
