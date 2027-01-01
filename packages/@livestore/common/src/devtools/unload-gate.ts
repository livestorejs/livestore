import { type Scope, Effect, Latch } from '@livestore/utils/effect'

export type RegisterBeforeUnload = (onBeforeUnload: () => void) => () => void

/** How long a page which is about to unload doesn't accept new DevTools connections */
const UNLOAD_GRACE_PERIOD = '5 seconds'

export interface UnloadGate {
  /** Waits while the page is about to unload. Needs to run before accepting a DevTools channel. */
  await: Effect.Effect<void>
  /** Runs the effect whenever the page is about to unload, also if that's already the case. */
  onUnload: (effect: Effect.Effect<void>) => Effect.Effect<void, never, Scope.Scope>
}

/**
 * DevTools reconnects as soon as the page says goodbye in `beforeunload`, but the page can stay alive for a while
 * after that. If it accepted the connection, DevTools would be stuck with a dead page or show its old data.
 * Leaving the request unanswered lets the next page pick it up.
 */
export const makeUnloadGate = (
  registerBeforeUnload: RegisterBeforeUnload,
): Effect.Effect<UnloadGate, never, Scope.Scope> =>
  Effect.gen(function* () {
    const runFork = Effect.runForkWith(yield* Effect.context())
    const latch = yield* Latch.make(true)
    let unloadCount = 0
    let isUnloading = false

    const register = (effect: Effect.Effect<void>) =>
      Effect.acquireRelease(
        Effect.sync(() => registerBeforeUnload(() => runFork(effect))),
        (unregister) => Effect.sync(() => unregister()),
      )

    yield* register(
      Effect.gen(function* () {
        const id = ++unloadCount
        isUnloading = true
        yield* latch.close

        // There's no event for a page which stays (e.g. cancelled navigation or file download)
        yield* Effect.sleep(UNLOAD_GRACE_PERIOD)
        if (id !== unloadCount) return

        isUnloading = false
        yield* latch.open
      }),
    )

    return {
      await: latch.await,
      onUnload: (effect) =>
        Effect.gen(function* () {
          yield* register(effect)
          if (isUnloading === true) yield* effect
        }),
    }
  })
