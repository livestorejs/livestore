import { type Scope, Effect, Latch } from '@livestore/utils/effect'

export type RegisterBeforeUnload = (onBeforeUnload: () => void) => () => void

/** How long a page which is about to unload doesn't accept new DevTools connections */
const UNLOAD_GRACE_PERIOD = '5 seconds'

/**
 * Returns a latch which is closed while the page is about to unload. Await it before accepting a DevTools channel.
 *
 * DevTools reconnects as soon as the page says goodbye in `beforeunload`, but the page can stay alive for a while
 * after that. If it accepted the connection, DevTools would be stuck with a dead page or show its old data.
 * Leaving the request unanswered lets the next page pick it up.
 */
export const makeUnloadGate = (
  registerBeforeUnload: RegisterBeforeUnload,
): Effect.Effect<Latch.Latch, never, Scope.Scope> =>
  Effect.gen(function* () {
    const latch = yield* Latch.make(true)

    const closeTemporarily = latch.close.pipe(
      // There's no event for a page which stays (e.g. cancelled navigation or file download)
      Effect.andThen(Effect.sleep(UNLOAD_GRACE_PERIOD)),
      Effect.andThen(latch.open),
    )

    yield* Effect.acquireRelease(
      Effect.sync(() => registerBeforeUnload(() => closeTemporarily.pipe(Effect.runFork))),
      (unregister) => Effect.sync(() => unregister()),
    )

    return latch
  })
