import { expect } from 'vitest'

import { Vitest } from '@livestore/utils-dev/node-vitest'
import { Effect } from '@livestore/utils/effect'

import { events, makeTodoMvc } from '../utils/tests/fixture.ts'
import type { SyncStatus } from './store-types.ts'

// The status tracks the session's own leader, so these stores need no sync backend: a commit is pending until the
// leader confirms it.
Vitest.describe('store.subscribeSyncStatus', () => {
  Vitest.live('should tell every subscriber when a commit is confirmed', () =>
    Effect.gen(function* () {
      const store = yield* makeTodoMvc()
      const latest: SyncStatus[] = []
      for (const index of [0, 1, 2]) {
        store.subscribeSyncStatus((status) => {
          latest[index] = status
        })
      }

      store.commit(events.todoCreated({ id: '1', text: 'Make coffee', completed: false }))

      const confirmed = expect.objectContaining({ localHead: 'e1', upstreamHead: 'e1', pendingCount: 0 })
      yield* Effect.promise(() =>
        expect.poll(() => latest, { timeout: 2000 }).toEqual([confirmed, confirmed, confirmed]),
      )
    }).pipe(Effect.scoped),
  )

  Vitest.live('should tell a subscriber about a change made while it subscribes', () =>
    Effect.gen(function* () {
      const store = yield* makeTodoMvc()
      const heard: SyncStatus[] = []
      // The first call comes after the current status is read and before changes are listened for.
      store.subscribeSyncStatus((status) => {
        if (heard.push(status) === 1) {
          store.commit(events.todoCreated({ id: '1', text: 'Make coffee', completed: false }))
        }
      })

      yield* Effect.promise(() =>
        expect
          .poll(() => heard, { timeout: 2000 })
          .toContainEqual(expect.objectContaining({ localHead: 'e1', pendingCount: 1 })),
      )
      yield* Effect.promise(() =>
        expect.poll(() => heard.at(-1), { timeout: 2000 }).toMatchObject({ upstreamHead: 'e1', pendingCount: 0 }),
      )
    }).pipe(Effect.scoped),
  )
})
