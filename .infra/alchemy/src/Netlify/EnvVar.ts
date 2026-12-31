import { Unowned } from 'alchemy/AdoptPolicy'
import { isResolved } from 'alchemy/Diff'
import * as Provider from 'alchemy/Provider'
import { Resource } from 'alchemy/Resource'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Redacted from 'effect/Redacted'

import { sameSet } from '../internal/http.ts'
import { netlify } from './Api.ts'
import type { Providers } from './Providers.ts'

export type EnvVarScope = 'builds' | 'functions' | 'runtime' | 'post-processing'

export type EnvVarContext = 'all' | 'production' | 'deploy-preview' | 'branch-deploy' | 'dev' | 'dev-server'

export interface EnvVarProps {
  /** Netlify team (account) id or slug that owns the site. */
  accountId: string
  /** Site the variable is scoped to. Referenced by literal id: the site itself is never managed. */
  siteId: string
  key: string
  scopes: ReadonlyArray<EnvVarScope>
  /**
   * Contexts that receive `value`. Netlify rejects `all` for secret variables
   * (422 "Secrets are not allowed to have 'All contexts' context"), so a secret
   * must enumerate its contexts.
   */
  contexts: ReadonlyArray<EnvVarContext>
  /**
   * A `Redacted` value is stored with Netlify's secret mechanism
   * (`is_secret: true`, LS.DEL.INFRA-R06); a plain string is stored as ordinary
   * configuration. Switching between the two replaces the variable.
   */
  value: string | Redacted.Redacted<string>
}

export interface EnvVarAttributes {
  accountId: string
  siteId: string
  key: string
  isSecret: boolean
  /** Sorted. */
  scopes: ReadonlyArray<string>
  /** Sorted. Observable even for secrets, so a dropped context is drift. */
  contexts: ReadonlyArray<string>
  /**
   * Values of a non-secret variable, sorted by context. Always empty for a
   * secret: Netlify returns the `dev` context of a secret in plaintext, and
   * attributes are persisted, so secret values must never be copied here.
   */
  plainValues: ReadonlyArray<{ readonly context: string; readonly value: string }>
}

export interface EnvVar extends Resource<'Netlify.EnvVar', EnvVarProps, EnvVarAttributes, never, Providers> {}

/**
 * A site-scoped Netlify environment variable.
 *
 * Replaces the OpenTofu `netlify_environment_variable` resources. Unlike that
 * provider, the secret value is owned here: it is resolved from 1Password at
 * deploy time and persisted only in the encrypted remote state store, never in
 * the repository (LS.DEL.INFRA-R02), so a rotation is an ordinary deploy.
 *
 * A secret value cannot be read back, so `reconcile` writes it whenever it
 * differs from the last deployed value or the variable is being adopted;
 * everything else (existence, secret-ness, scopes, contexts) is observed and
 * participates in drift detection.
 */
export const EnvVar = Resource<EnvVar>('Netlify.EnvVar')

export class InvalidEnvVar extends Data.TaggedError('InvalidEnvVar')<{ readonly message: string }> {}

export const EnvVarProvider = () =>
  Provider.succeed(EnvVar, {
    diff: Effect.fn(function* ({ news, olds }) {
      if (isResolved(news) === false || olds === undefined) return
      if (
        news.accountId !== olds.accountId ||
        news.siteId !== olds.siteId ||
        news.key !== olds.key ||
        Redacted.isRedacted(news.value) !== Redacted.isRedacted(olds.value)
      ) {
        // Netlify cannot convert a secret into plain config (or back) in place.
        return { action: 'replace', deleteFirst: true } as const
      }
    }),

    read: Effect.fn(function* ({ olds, output }) {
      const observed = yield* getEnvVar(olds)
      if (observed === undefined) return undefined
      const attributes = toAttributes(olds, observed)
      // A variable found without prior state was created outside this stack:
      // taking it over must be an explicit `--adopt`, never silent.
      return output === undefined ? Unowned(attributes) : attributes
    }),

    reconcile: Effect.fn(function* ({ news, olds }) {
      const isSecret = Redacted.isRedacted(news.value)
      if (isSecret === true && news.contexts.includes('all') === true) {
        return yield* new InvalidEnvVar({
          message: `${news.key}: a secret variable must enumerate its contexts; Netlify rejects 'all'`,
        })
      }

      const body = toRequestBody(news)
      const observed = yield* getEnvVar(news)

      if (observed === undefined) {
        yield* netlify({ method: 'POST', path: collectionPath(news), body: [body] })
      } else if ((observed.is_secret ?? false) !== isSecret) {
        // Safety net for a secret-ness change `diff` could not see at plan time.
        yield* deleteEnvVar(news)
        yield* netlify({ method: 'POST', path: collectionPath(news), body: [body] })
      } else if (needsWrite({ news, olds, observed }) === true) {
        yield* netlify({ method: 'PUT', path: itemPath(news), body })
      }

      const converged = yield* getEnvVar(news)
      if (converged === undefined) {
        return yield* new InvalidEnvVar({ message: `${news.key}: not visible on site ${news.siteId} after write` })
      }
      return toAttributes(news, converged)
    }),

    delete: Effect.fn(function* ({ olds }) {
      yield* deleteEnvVar(olds)
    }),

    // Site-scoped variables have no account-wide enumeration worth exposing.
    list: () => Effect.succeed([]),
  })

/** Shape of `GET /accounts/{account_id}/env/{key}?site_id=…`. Values of secrets may be plaintext (`dev`). */
interface ObservedEnvVar {
  readonly key: string
  readonly scopes?: ReadonlyArray<string>
  readonly is_secret?: boolean
  readonly values?: ReadonlyArray<{ readonly context: string; readonly value?: string }>
}

type Location = Pick<EnvVarProps, 'accountId' | 'siteId' | 'key'>

const collectionPath = (props: Location) =>
  `/accounts/${encodeURIComponent(props.accountId)}/env?site_id=${encodeURIComponent(props.siteId)}`

const itemPath = (props: Location) =>
  `/accounts/${encodeURIComponent(props.accountId)}/env/${encodeURIComponent(props.key)}?site_id=${encodeURIComponent(props.siteId)}`

const getEnvVar = (props: Location) => netlify<ObservedEnvVar>({ method: 'GET', path: itemPath(props) })

const deleteEnvVar = (props: Location) => netlify({ method: 'DELETE', path: itemPath(props) }).pipe(Effect.asVoid)

const plainText = (value: EnvVarProps['value']) => (Redacted.isRedacted(value) === true ? Redacted.value(value) : value)

const toRequestBody = (props: EnvVarProps) => ({
  key: props.key,
  scopes: props.scopes,
  is_secret: Redacted.isRedacted(props.value),
  values: props.contexts.map((context) => ({ context, value: plainText(props.value) })),
})

const observedContexts = (observed: ObservedEnvVar) => (observed.values ?? []).map((value) => value.context)

/**
 * Whether the live variable differs from the declaration. A secret's value is
 * unobservable, so it is rewritten when the declared value changed since the
 * last deploy, or when there is no last deploy (adoption, i.e. the cutover that
 * also rotates the key).
 */
const needsWrite = ({
  news,
  olds,
  observed,
}: {
  news: EnvVarProps
  olds: EnvVarProps | undefined
  observed: ObservedEnvVar
}): boolean => {
  if (sameSet(observed.scopes ?? [], news.scopes) === false) return true
  if (sameSet(observedContexts(observed), news.contexts) === false) return true
  if (Redacted.isRedacted(news.value) === true) {
    return olds === undefined || plainText(olds.value) !== plainText(news.value)
  }
  return (observed.values ?? []).some((value) => value.value !== news.value)
}

const toAttributes = (props: Location, observed: ObservedEnvVar): EnvVarAttributes => {
  const isSecret = observed.is_secret ?? false
  return {
    accountId: props.accountId,
    siteId: props.siteId,
    key: props.key,
    isSecret,
    scopes: [...(observed.scopes ?? [])].toSorted(),
    contexts: observedContexts(observed).toSorted(),
    plainValues:
      isSecret === true
        ? []
        : (observed.values ?? [])
            .map((value) => ({ context: value.context, value: value.value ?? '' }))
            .toSorted((a, b) => a.context.localeCompare(b.context)),
  }
}
