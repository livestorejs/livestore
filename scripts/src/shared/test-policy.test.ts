import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { Effect, Exit } from '@livestore/utils/effect'

import {
  blocking,
  expiredQuarantines,
  type QuarantineEntry,
  type QuarantineKey,
  quarantineLedger,
  quarantined,
  runTestTarget,
} from './test-policy.ts'

const isoDate = /^\d{4}-\d{2}-\d{2}$/

describe('quarantine ledger', () => {
  it('records a target, reason, issue and a well-formed expiry for every entry', () => {
    const entries: Record<string, QuarantineEntry> = quarantineLedger
    for (const [key, entry] of Object.entries(entries)) {
      expect(entry.target, `${key}.target`).not.toBe('')
      expect(entry.reason, `${key}.reason`).not.toBe('')
      expect(entry.issue, `${key}.issue`).toMatch(/^https:\/\/github\.com\//)
      expect(entry.expires, `${key}.expires`).toMatch(isoDate)
    }
  })

  it('has no expired entry, forcing a renew-or-remove decision', () => {
    // Deliberately time-dependent: an expired quarantine fails the unit lane until a person
    // decides whether the tolerated failure still deserves tolerating.
    expect(expiredQuarantines(quarantineLedger)).toEqual([])
  })

  it('detects expiry by date', () => {
    const ledger = { [fixture.key]: fixture.entry }
    expect(expiredQuarantines(ledger, '2098-12-31')).toEqual([])
    expect(expiredQuarantines(ledger, '2099-01-02')).toEqual([fixture.key])
  })
})

describe('runTestTarget', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('propagates failure under the blocking policy', async () => {
    const exit = await Effect.runPromiseExit(
      runTestTarget({ label: 'demo', policy: blocking, run: Effect.fail('boom' as const) }),
    )

    expect(Exit.isFailure(exit)).toBe(true)
  })

  it('passes success through under the blocking policy', async () => {
    const exit = await Effect.runPromiseExit(runTestTarget({ label: 'demo', policy: blocking, run: Effect.succeed(1) }))

    expect(Exit.isSuccess(exit)).toBe(true)
  })

  it('swallows a declared quarantine failure, and announces it with the ledger entry', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const summary = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'test-policy-')), 'summary.md')
    vi.stubEnv('GITHUB_STEP_SUMMARY', summary)

    const exit = await Effect.runPromiseExit(
      runTestTarget({
        label: fixture.entry.target,
        policy: quarantined(fixture.key),
        run: Effect.fail('boom' as const),
        ledger: { [fixture.key]: fixture.entry },
      }),
    )

    expect(Exit.isSuccess(exit)).toBe(true)
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^::warning title=Quarantined failure: tests:fixture::/))
    expect(fs.readFileSync(summary, 'utf8')).toContain(fixture.entry.issue)
  })

  it('fails loudly when the entry does not declare this target', async () => {
    // A quarantine reused for another target would tolerate failures nobody reviewed.
    vi.spyOn(console, 'log').mockImplementation(() => {})

    const exit = await Effect.runPromiseExit(
      runTestTarget({
        label: 'tests:other',
        policy: quarantined(fixture.key),
        run: Effect.fail('boom' as const),
        ledger: { [fixture.key]: fixture.entry },
      }),
    )

    expect(Exit.isFailure(exit)).toBe(true)
  })

  it('fails loudly when the key is missing from the ledger', async () => {
    const exit = await Effect.runPromiseExit(
      runTestTarget({ label: 'demo', policy: quarantined(fixture.key), run: Effect.fail('boom' as const) }),
    )

    expect(Exit.isFailure(exit)).toBe(true)
  })
})

// A synthetic key keeps these tests independent of the production ledger, whose valid steady
// state is empty (`QuarantineKey` is then `never`).
const fixture = {
  key: 'fixture-suite' as QuarantineKey,
  entry: {
    target: 'tests:fixture',
    reason: 'Exercise the quarantine announcement.',
    issue: 'https://github.com/livestorejs/livestore/issues/1489',
    expires: '2099-01-01',
  } satisfies QuarantineEntry,
}
