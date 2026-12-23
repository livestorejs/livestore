import { BackendIdMismatchError, SyncBackend, UnknownError } from '@livestore/common'
import { splitArrayBySize } from '@livestore/common/sync'
import { Effect, Option, Schema, Stream } from '@livestore/utils/effect'

import { MAX_PULL_EVENTS_PER_MESSAGE, MAX_WS_MESSAGE_BYTES } from '../../common/constants.ts'
import { SyncMessage } from '../../common/mod.ts'
import type { ForwardedHeaders } from '../shared.ts'
import * as DoCtx from './layer.ts'
import type { SyncStorage } from './sync-storage.ts'

const encodePullResponse = Schema.encodeSync(SyncMessage.PullResponse)

// Notes on stream handling:
// We're intentionally closing the stream once we've read all existing events
//
// WebSocket:
// - Further chunks will be emitted manually in `push.ts`
// - A live pull is listed for those chunks only once it has caught up with the event log (see `subscribe`)
// - If the client sends a `Interrupt` RPC message, it will be handled in the `durable-object.ts` constructor
// DO RPC:
// - Further chunks will be emitted manually in `push.ts`
// - If the client sends a `Interrupt` RPC message, TODO
export const makeEndingPullStream = ({
  req,
  payload,
  headers,
  subscribe,
}: {
  req: SyncMessage.PullRequest
  payload: Schema.Json | undefined
  headers: ForwardedHeaders | undefined
  /**
   * Lists a live pull for the events that later pushes send to it.
   *
   * The sync backend gives a pull the events after its cursor, each once, in ascending order. So the pull is
   * listed only after it has sent everything in the log: under the push lock, a read that finds no event after
   * the last one sent lists the pull before it lets the next push in. A push that lands before the listing is
   * read from the log, and a push that lands after it is sent by the push. None is both.
   */
  subscribe?: () => void
}): Stream.Stream<SyncMessage.PullResponse, UnknownError | BackendIdMismatchError, DoCtx.DoCtx> =>
  Effect.gen(function* () {
    const { doOptions, backendId, storeId, storage, pushSemaphore } = yield* DoCtx.DoCtx

    if (doOptions?.onPull !== undefined) {
      yield* Effect.trySyncOrPromiseOrEffect(() =>
        doOptions.onPull!(req, {
          storeId,
          ...(payload !== undefined ? { payload } : {}),
          ...(headers !== undefined ? { headers } : {}),
        }),
      ).pipe(UnknownError.mapToUnknownError)
    }

    if (req.cursor._tag === 'Some' && req.cursor.value.backendId !== backendId) {
      return yield* new BackendIdMismatchError({ expected: backendId, received: req.cursor.value.backendId })
    }

    const toPullResponses = ({ stream: storedEvents, total }: StoredEvents) =>
      storedEvents.pipe(
        Stream.mapArrayEffect(
          splitArrayBySize({
            maxItems: MAX_PULL_EVENTS_PER_MESSAGE,
            maxBytes: MAX_WS_MESSAGE_BYTES,
            encode: (batch) =>
              encodePullResponse(
                SyncMessage.PullResponse.make({ batch, pageInfo: SyncBackend.pageInfoNoMore, backendId }),
              ),
          }),
        ),
        Stream.mapAccum(
          () => total,
          (remaining, array) => {
            const nextRemaining = Math.max(0, remaining - array.length)

            return [
              nextRemaining,
              [
                SyncMessage.PullResponse.make({
                  batch: array,
                  pageInfo:
                    nextRemaining > 0 ? SyncBackend.pageInfoMoreKnown(nextRemaining) : SyncBackend.pageInfoNoMore,
                  backendId,
                }),
              ],
            ] as const
          },
        ),
        Stream.tap(
          Effect.fn(function* (res) {
            if (doOptions?.onPullRes !== undefined) {
              yield* Effect.trySyncOrPromiseOrEffect(() => doOptions.onPullRes!(res)).pipe(
                UnknownError.mapToUnknownError,
              )
            }
          }),
        ),
      )

    const cursor = Option.getOrUndefined(req.cursor)?.eventSequenceNumber
    const history = toPullResponses(yield* storage.getEvents(cursor)).pipe(
      Stream.emitIfEmpty(SyncMessage.emptyPullResponse(backendId)),
    )

    if (subscribe === undefined) {
      return history
    }

    // The transport asks the stream for its next element only after it has written the previous one, so each
    // event read here is on the wire before the listing, and so before any event a push sends.
    const sendRestThenSubscribe = (after: number | undefined): ReturnType<typeof toPullResponses> =>
      Effect.gen(function* () {
        const rest = yield* storage.getEvents(after)
        if (rest.total === 0) {
          subscribe()
          return Stream.empty
        }
        return toPullResponses(rest).pipe(
          Stream.concatWithLastElement((last) => sendRestThenSubscribe(lastSeqNum(last, after))),
        )
      }).pipe(pushSemaphore.withPermits(1), Stream.unwrap)

    return history.pipe(Stream.concatWithLastElement((last) => sendRestThenSubscribe(lastSeqNum(last, cursor))))
  }).pipe(
    Stream.unwrap,
    Stream.mapError((cause) =>
      cause._tag === 'BackendIdMismatchError' || cause._tag === 'UnknownError' ? cause : new UnknownError({ cause }),
    ),
    Stream.withSpan('cloudflare-provider:pull'),
  )

const lastSeqNum = (last: Option.Option<SyncMessage.PullResponse>, fallback: number | undefined) =>
  Option.getOrUndefined(last)?.batch.at(-1)?.eventEncoded.seqNum ?? fallback

type StoredEvents = Effect.Success<ReturnType<SyncStorage['getEvents']>>
