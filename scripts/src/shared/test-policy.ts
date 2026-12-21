import fs from 'node:fs'

import { Effect } from '@livestore/utils/effect'

import { type QuarantineEntry, type QuarantineKey, quarantineLedger } from './quarantine-ledger.ts'

/**
 * How a test target's failures reach the job's exit code.
 *
 * Test targets invoked through {@link runTestTarget} state their policy explicitly, so
 * weakening one is a deliberate, reviewable act rather than a `.pipe(Effect.ignore)` or a
 * `|| true` buried in a task wrapper. A quarantine names a key of `quarantineLedger`, so it
 * cannot exist without a checked-in entry carrying a reason, tracking issue, and expiry date —
 * when the ledger is empty `QuarantineKey` is `never` and no quarantine can be written at all.
 * (`TestPolicy` is a plain union, so a caller can spell the object literal instead of using
 * {@link quarantined}; the ledger constraint binds either way.) The ledger lives in
 * `scripts/src/shared/quarantine-ledger.ts`; {@link runTestTarget} defines what an entry means.
 *
 * What this is NOT: a chokepoint. It governs whole invocations, not individual tests, and it
 * is opt-in — `it.skip`, `test.todo`, an `exclude` glob, piping `Effect.ignore` onto the
 * result, or bypassing the helper entirely all still tolerate a failure without a ledger
 * entry, and none of them are type errors. Treat this as the honest path for suppressing a
 * target, not a guarantee that no other path exists.
 */
export type TestPolicy = { readonly _tag: 'blocking' } | { readonly _tag: 'quarantined'; readonly key: QuarantineKey }

/** Failures fail the job. The default for every target. */
export const blocking: TestPolicy = { _tag: 'blocking' }

/**
 * Expected failures are reported but do not fail the job, under a declared, expiring ledger
 * entry. Only the `Fail` channel is tolerated: a defect or an interruption still fails the job,
 * and is not announced.
 */
export const quarantined = (key: QuarantineKey): TestPolicy => ({ _tag: 'quarantined', key })

export { type QuarantineEntry, type QuarantineKey, quarantineLedger } from './quarantine-ledger.ts'

/**
 * Runs a test target under its stated policy.
 *
 * A quarantined failure is announced rather than silently dropped: a `::warning::` annotation
 * and a job-summary line carry the ledger entry's reason, issue and expiry. The entry must
 * declare exactly this target, so a quarantine cannot be reused for another target. Anything
 * that prevents the announcement is fatal — tolerating a failure *and* losing its signal is
 * the exact outcome this mechanism exists to prevent. Expiry is enforced by the unit lane
 * (`test-policy.test.ts`), so an expired entry fails CI until it is renewed or removed.
 */
export const runTestTarget = <A, E, R>({
  label,
  policy,
  run,
  ledger = quarantineLedger,
}: {
  readonly label: string
  readonly policy: TestPolicy
  readonly run: Effect.Effect<A, E, R>
  /** Overridable for tests; production code always uses the checked-in ledger. */
  readonly ledger?: Readonly<Record<string, QuarantineEntry>>
}): Effect.Effect<void, E, R> => {
  if (policy._tag === 'blocking') return run.pipe(Effect.asVoid)

  return run.pipe(
    Effect.asVoid,
    Effect.tapError((cause) =>
      Effect.sync(() => announceQuarantinedFailure({ label, key: policy.key, ledger, cause })),
    ),
    Effect.ignore,
  )
}

/** Keys of entries whose `expires` date (`YYYY-MM-DD`, UTC) lies before `today`. */
export const expiredQuarantines = (
  ledger: Readonly<Record<string, QuarantineEntry>>,
  today: string = new Date().toISOString().slice(0, 10),
): string[] => Object.entries(ledger).flatMap(([key, entry]) => (entry.expires < today ? [key] : []))

const announceQuarantinedFailure = ({
  label,
  key,
  ledger,
  cause,
}: {
  readonly label: string
  readonly key: string
  readonly ledger: Readonly<Record<string, QuarantineEntry>>
  readonly cause: unknown
}): void => {
  const entry = ledger[key]
  // The original failure is carried into these messages: this path discards the quarantined
  // error, and without it the red job would say only that announcing broke.
  if (entry === undefined) {
    throw new Error(`Quarantine key ${key} is not in the ledger. Original failure for ${label}: ${String(cause)}`)
  }
  if (entry.target !== label) {
    throw new Error(
      `Quarantine ${key} declares target ${entry.target}, not ${label}. Original failure: ${String(cause)}`,
    )
  }

  const detail = `${entry.reason} (${entry.issue}, expires ${entry.expires})`
  console.log(`::warning title=Quarantined failure: ${label}::${detail}`)
  const summaryPath = process.env.GITHUB_STEP_SUMMARY
  if (summaryPath !== undefined && summaryPath !== '') {
    fs.appendFileSync(summaryPath, `- Quarantined failure tolerated in \`${label}\`: ${detail}\n`)
  }
}
