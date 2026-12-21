/**
 * Every currently-tolerated test failure in this repository.
 *
 * Empty is the intended steady state: it means no required check is lying. Entries are
 * expected to be rare and short-lived — the unit lane fails once an entry's `expires` date
 * passes (`test-policy.test.ts`), so a forgotten quarantine reds a required check instead of
 * silently becoming permanent.
 *
 * This module stays free of imports. `test-policy.ts` needs its literal type: `QuarantineKey`
 * is uninhabited while the ledger is empty, so `TestPolicy.quarantined(...)` cannot be written
 * without a checked-in entry.
 */

/** A tolerated test failure, and the record that justifies tolerating it. */
export type QuarantineEntry = {
  /** What is quarantined — a package path, provider key, or suite name. */
  readonly target: string
  /** Why its failures are currently tolerated. */
  readonly reason: string
  /** Issue tracking the underlying problem. */
  readonly issue: string
  /** `YYYY-MM-DD`. Past this date the ledger check fails, forcing a renew-or-remove decision. */
  readonly expires: string
}

export const quarantineLedger = {} as const satisfies Record<string, QuarantineEntry>

export type QuarantineKey = keyof typeof quarantineLedger
