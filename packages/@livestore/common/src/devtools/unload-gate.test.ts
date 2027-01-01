import { expect } from 'vitest'

import { Vitest } from '@livestore/utils-dev/node-vitest'
import { Effect, TestClock } from '@livestore/utils/effect'

import { makeUnloadGate } from './unload-gate.ts'

const setup = Effect.gen(function* () {
  const listeners = new Set<() => void>()
  const gate = yield* makeUnloadGate((listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  })

  const beforeUnload = Effect.sync(() => {
    for (const listener of listeners) listener()
  })

  let accepted = 0
  const accept = gate.await.pipe(
    Effect.andThen(Effect.sync(() => accepted++)),
    Effect.forkScoped({ startImmediately: true }),
  )

  return { gate, listeners, beforeUnload, accept, getAccepted: () => accepted }
})

Vitest.describe('makeUnloadGate', () => {
  Vitest.effect(
    'should hold connections back while unloading and accept them if the page stays',
    Effect.fn(function* () {
      const { accept, beforeUnload, getAccepted } = yield* setup

      yield* accept
      expect(getAccepted()).toBe(1)

      yield* beforeUnload
      yield* accept
      yield* TestClock.adjust('4 seconds')
      expect(getAccepted()).toBe(1)

      yield* TestClock.adjust('1 second')
      expect(getAccepted()).toBe(2)
    }, Effect.scoped),
  )

  Vitest.effect(
    'should wait for the latest of several unload attempts',
    Effect.fn(function* () {
      const { accept, beforeUnload, getAccepted } = yield* setup

      yield* beforeUnload
      yield* TestClock.adjust('4 seconds')
      yield* beforeUnload
      yield* accept
      yield* TestClock.adjust('4 seconds')
      expect(getAccepted()).toBe(0)

      yield* TestClock.adjust('1 second')
      expect(getAccepted()).toBe(1)
    }, Effect.scoped),
  )

  Vitest.effect(
    'should run onUnload effects also for connections established during unload',
    Effect.fn(function* () {
      const { gate, listeners, beforeUnload } = yield* setup
      const calls: string[] = []

      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* gate.onUnload(Effect.sync(() => calls.push('before')))
          expect(calls).toEqual([])
          yield* beforeUnload
          expect(calls).toEqual(['before'])
          yield* gate.onUnload(Effect.sync(() => calls.push('during')))
          expect(calls).toEqual(['before', 'during'])
        }),
      )

      expect(listeners.size).toBe(1)
    }, Effect.scoped),
  )
})
