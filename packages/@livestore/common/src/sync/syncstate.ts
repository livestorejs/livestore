import { casesHandled } from '@livestore/utils'
import { Effect, Match, ReadonlyArray, Schema } from '@livestore/utils/effect'

import * as EventSequenceNumber from '../schema/EventSequenceNumber/mod.ts'
import * as LiveStoreEvent from '../schema/LiveStoreEvent/mod.ts'

/**
 * Event arrays held by sync states, payloads and merge results. Their events were validated when they were created or
 * decoded, and `merge` builds these values on every commit and pull. Schema class and struct constructors only check the
 * decoded side, so a cheap object check there keeps construction from re-validating every pending event (O(pending) per
 * commit). Decoding from a transport, such as worker RPC or devtools, still validates each event's full shape.
 */
const EventArray = Schema.Array(
  LiveStoreEvent.Client.Encoded.pipe(
    Schema.decodeTo(Schema.declare((u): u is LiveStoreEvent.Client.Encoded => typeof u === 'object' && u !== null)),
  ),
)

/**
 * SyncState represents the current sync state of a sync node relative to an upstream node.
 * Events flow from local to upstream, with each state maintaining its own event head.
 *
 * Example:
 * ```
 *                 +------------------------+
 *                 |     PENDING EVENTS     |
 *                 +------------------------+
 *               ▼                       ▼
 *        Upstream Head             Local Head
 *              e1        e1.1, e1.2, e2
 * ```
 *
 * **Pending Events**: Events awaiting acknowledgment from the upstream.
 * - Can be confirmed or rejected by the upstream.
 * - Subject to rebase if rejected.
 *
 * Payloads:
 * - `PayloadUpstreamRebase`: Upstream has performed a rebase, so downstream must roll back to the specified event
 *    and rebase the pending events on top of the new events.
 * - `PayloadUpstreamAdvance`: Upstream has advanced, so downstream must rebase the pending events on top of the new events.
 * - `PayloadLocalPush`: Local push payload
 *
 * Invariants:
 * 1. **Chain Continuity**: Each event must reference its immediate parent.
 * 2. **Head Ordering**: Upstream Head ≤ Local Head.
 * 3. **Event number sequence**: Must follow the pattern e1→e1.1→e1.2→e2.
 *
 * A few further notes to help form an intuition:
 * - The goal is to keep the pending events as small as possible (i.e. to have synced with the next upstream node)
 * - There are 2 cases for rebasing:
 *   - The conflicting event only conflicts with the pending events -> only (some of) the pending events need to be rolled back
 *
 * The `merge` function processes updates to the sync state based on incoming payloads,
 * handling cases such as upstream rebase, advance and local push.
 */
export class SyncState extends Schema.Class<SyncState>('SyncState')({
  pending: EventArray,
  /** What this node expects the next upstream node to have as its own local head */
  upstreamHead: EventSequenceNumber.Client.Composite,
  /** Equivalent to `pending.at(-1)?.id` if there are pending events */
  localHead: EventSequenceNumber.Client.Composite,
}) {
  toJSON = (): any => ({
    pending: this.pending.map(LiveStoreEvent.Client.toJSON),
    upstreamHead: EventSequenceNumber.Client.toString(this.upstreamHead),
    localHead: EventSequenceNumber.Client.toString(this.localHead),
  })
}

/**
 * This payload propagates a rebase from the upstream node
 */
export const PayloadUpstreamRebase = Schema.TaggedStruct('upstream-rebase', {
  /** Events which need to be rolled back */
  rollbackEvents: EventArray,
  /** Events which need to be applied after the rollback (already rebased by the upstream node) */
  newEvents: EventArray,
})

export const PayloadUpstreamAdvance = Schema.TaggedStruct('upstream-advance', {
  newEvents: EventArray,
})

export const PayloadLocalPush = Schema.TaggedStruct('local-push', {
  newEvents: EventArray,
})

export const Payload = Schema.Union([PayloadUpstreamRebase, PayloadUpstreamAdvance, PayloadLocalPush])

export const PayloadUpstream = Schema.Union([PayloadUpstreamRebase, PayloadUpstreamAdvance])

/** Only used for debugging purposes */
export class MergeContext extends Schema.Class<MergeContext>('MergeContext')({
  payload: Payload,
  syncState: SyncState,
}) {
  toJSON = (): any => {
    const payload = Match.value(this.payload).pipe(
      Match.tag('local-push', () => ({
        _tag: 'local-push',
        newEvents: this.payload.newEvents.map(LiveStoreEvent.Client.toJSON),
      })),
      Match.tag('upstream-advance', () => ({
        _tag: 'upstream-advance',
        newEvents: this.payload.newEvents.map(LiveStoreEvent.Client.toJSON),
      })),
      Match.tag('upstream-rebase', (payload) => ({
        _tag: 'upstream-rebase',
        newEvents: payload.newEvents.map(LiveStoreEvent.Client.toJSON),
        rollbackEvents: payload.rollbackEvents.map(LiveStoreEvent.Client.toJSON),
      })),
      Match.exhaustive,
    )
    return {
      payload,
      syncState: this.syncState.toJSON(),
    }
  }
}

export class MergeResultAdvance extends Schema.Class<MergeResultAdvance>('MergeResultAdvance')({
  _tag: Schema.Literal('advance'),
  newSyncState: SyncState,
  newEvents: EventArray,
  /** Events which were previously pending but are now confirmed */
  confirmedEvents: EventArray,
  mergeContext: MergeContext,
}) {
  toJSON = (): any => {
    return {
      _tag: this._tag,
      newSyncState: this.newSyncState.toJSON(),
      newEvents: this.newEvents.map(LiveStoreEvent.Client.toJSON),
      confirmedEvents: this.confirmedEvents.map(LiveStoreEvent.Client.toJSON),
      mergeContext: this.mergeContext.toJSON(),
    }
  }
}

export class MergeResultRebase extends Schema.Class<MergeResultRebase>('MergeResultRebase')({
  _tag: Schema.Literal('rebase'),
  newSyncState: SyncState,
  newEvents: EventArray,
  /** Events which need to be rolled back */
  rollbackEvents: EventArray,
  mergeContext: MergeContext,
}) {
  toJSON = (): any => {
    return {
      _tag: this._tag,
      newSyncState: this.newSyncState.toJSON(),
      newEvents: this.newEvents.map(LiveStoreEvent.Client.toJSON),
      rollbackEvents: this.rollbackEvents.map(LiveStoreEvent.Client.toJSON),
      mergeContext: this.mergeContext.toJSON(),
    }
  }
}

export class MergeResultReject extends Schema.Class<MergeResultReject>('MergeResultReject')({
  _tag: Schema.Literal('reject'),
  /** The minimum id that the new events must have */
  expectedMinimumId: EventSequenceNumber.Client.Composite,
  mergeContext: MergeContext,
}) {
  toJSON = (): any => {
    return {
      _tag: this._tag,
      expectedMinimumId: EventSequenceNumber.Client.toString(this.expectedMinimumId),
      mergeContext: this.mergeContext.toJSON(),
    }
  }
}

export const MergeResult = Schema.Union([MergeResultAdvance, MergeResultRebase, MergeResultReject])

export const payloadFromMergeResult = (
  mergeResult: MergeResultAdvance | MergeResultRebase,
): typeof PayloadUpstream.Type =>
  Match.value(mergeResult).pipe(
    Match.tag('advance', (result) => ({
      _tag: 'upstream-advance' as const,
      newEvents: result.newEvents,
    })),
    Match.tag('rebase', (result) => ({
      _tag: 'upstream-rebase' as const,
      newEvents: result.newEvents,
      rollbackEvents: result.rollbackEvents,
    })),
    Match.exhaustive,
  )

// TODO Idea: call merge recursively through hierarchy levels
/*
Idea: have a map that maps from `globalEventSequenceNumber` to Array<ClientEvents>
The same applies to even further hierarchy levels

TODO: possibly even keep the client events in a separate table in the client leader
*/
export const merge = Effect.fnUntraced(function* ({
  syncState,
  payload,
  isClientOnlyEvent,
  isEqualEvent,
  ignoreClientOnlyEvents = false,
}: {
  syncState: SyncState
  payload: typeof Payload.Type
  /**
   * `LiveStoreEvent.Client.Encoded` does not carry the event definition's
   * `clientOnly` flag. The caller supplies this schema-aware predicate so `merge`
   * can preserve the correct sequence-number shape when rebasing: client-only
   * events advance the client component, synced events advance the global component.
   */
  isClientOnlyEvent: (event: LiveStoreEvent.Client.Encoded) => boolean
  /**
   * Pending events are confirmed by comparing their logical encoded identity with
   * upstream events. This is caller-supplied because comparing encoded args may
   * require event-schema knowledge that the generic merge algorithm does not own.
   * Implementations should ignore transport/runtime metadata.
   */
  isEqualEvent: (a: LiveStoreEvent.Client.Encoded, b: LiveStoreEvent.Client.Encoded) => boolean
  /**
   * This is used in the leader which should ignore client events when
   * receiving an upstream-advance payload
   */
  ignoreClientOnlyEvents?: boolean
}) {
  yield* validateSyncState(syncState)
  yield* validatePayload(payload)

  const mergeContext = MergeContext.make({ payload, syncState })

  switch (payload._tag) {
    case 'upstream-rebase': {
      const rollbackEvents = [...payload.rollbackEvents, ...syncState.pending]

      // Get the last new event's ID as the new upstream head
      const newUpstreamHead = payload.newEvents.at(-1)?.seqNum ?? syncState.upstreamHead

      // Rebase pending events on top of the new events
      const rebasedPending = rebaseEvents({
        events: syncState.pending,
        baseEventSequenceNumber: newUpstreamHead,
        isClientOnlyEvent,
      })

      return yield* validateMergeResult(
        MergeResultRebase.make({
          _tag: 'rebase',
          newSyncState: new SyncState({
            pending: rebasedPending,
            upstreamHead: newUpstreamHead,
            localHead: rebasedPending.at(-1)?.seqNum ?? newUpstreamHead,
          }),
          newEvents: [...payload.newEvents, ...rebasedPending],
          rollbackEvents,
          mergeContext,
        }),
      )
    }

    //#region upstream-advance
    case 'upstream-advance': {
      if (payload.newEvents.length === 0) {
        return yield* validateMergeResult(
          MergeResultAdvance.make({
            _tag: 'advance',
            newSyncState: new SyncState({
              pending: syncState.pending,
              upstreamHead: syncState.upstreamHead,
              localHead: syncState.localHead,
            }),
            newEvents: [],
            confirmedEvents: [],
            mergeContext: mergeContext,
          }),
        )
      }

      // Validate that newEvents are sorted in ascending order by eventNum
      for (let i = 1; i < payload.newEvents.length; i++) {
        if (
          EventSequenceNumber.Client.isGreaterThan(payload.newEvents[i - 1]!.seqNum, payload.newEvents[i]!.seqNum) ===
          true
        ) {
          return yield* Effect.dieDebugger(
            `Events must be sorted in ascending order by event number. Received: [${payload.newEvents.map((e) => EventSequenceNumber.Client.toString(e.seqNum)).join(', ')}]`,
          )
        }
      }

      // Validate that incoming events are larger than upstream head
      if (
        EventSequenceNumber.Client.isGreaterThan(syncState.upstreamHead, payload.newEvents[0]!.seqNum) === true ||
        EventSequenceNumber.Client.isEqual(syncState.upstreamHead, payload.newEvents[0]!.seqNum) === true
      ) {
        return yield* Effect.dieDebugger(
          `Incoming events must be greater than upstream head. Expected greater than: ${EventSequenceNumber.Client.toString(syncState.upstreamHead)}. Received: [${payload.newEvents.map((e) => EventSequenceNumber.Client.toString(e.seqNum)).join(', ')}]`,
        )
      }

      const newUpstreamHead = payload.newEvents.at(-1)!.seqNum

      const divergentPendingIndex = findDivergencePoint({
        existingEvents: syncState.pending,
        incomingEvents: payload.newEvents,
        isEqualEvent,
        isClientOnlyEvent,
        ignoreClientOnlyEvents,
      })

      // No divergent pending events, thus we can just advance (some of) the pending events
      if (divergentPendingIndex === -1) {
        const pendingEventSequenceNumbers = new Set(
          syncState.pending.map((e) => `${e.seqNum.global},${e.seqNum.client}`),
        )
        const newEvents = payload.newEvents.filter(
          (e) => !pendingEventSequenceNumbers.has(`${e.seqNum.global},${e.seqNum.client}`),
        )

        // In the case where the incoming events are a subset of the pending events,
        // we need to split the pending events into two groups:
        // - pendingMatching: The pending events up to point where they match the incoming events
        // - pendingRemaining: The pending events after the point where they match the incoming events
        // The `clientIndexOffset` is used to account for the client events that are being ignored
        let clientIndexOffset = 0
        const [pendingMatching, pendingRemaining] = ReadonlyArray.splitWhere(
          syncState.pending,
          (pendingEvent, index) => {
            if (ignoreClientOnlyEvents === true && isClientOnlyEvent(pendingEvent) === true) {
              clientIndexOffset++
              return false
            }

            const newEvent = payload.newEvents.at(index - clientIndexOffset)
            if (newEvent == null) {
              return true
            }
            return !isEqualEvent(pendingEvent, newEvent)
          },
        )

        return yield* validateMergeResult(
          MergeResultAdvance.make({
            _tag: 'advance',
            newSyncState: new SyncState({
              pending: pendingRemaining,
              upstreamHead: newUpstreamHead,
              localHead:
                pendingRemaining.at(-1)?.seqNum ?? EventSequenceNumber.Client.max(syncState.localHead, newUpstreamHead),
            }),
            newEvents,
            confirmedEvents: pendingMatching,
            mergeContext: mergeContext,
          }),
        )
      } else {
        const divergentPending = syncState.pending.slice(divergentPendingIndex)
        const rebasedPending = rebaseEvents({
          events: divergentPending,
          baseEventSequenceNumber: newUpstreamHead,
          isClientOnlyEvent: isClientOnlyEvent,
        })

        const divergentNewEventsIndex = findDivergencePoint({
          existingEvents: payload.newEvents,
          incomingEvents: syncState.pending,
          isEqualEvent,
          isClientOnlyEvent: isClientOnlyEvent,
          ignoreClientOnlyEvents: ignoreClientOnlyEvents,
        })

        return yield* validateMergeResult(
          MergeResultRebase.make({
            _tag: 'rebase',
            newSyncState: new SyncState({
              pending: rebasedPending,
              upstreamHead: newUpstreamHead,
              localHead: rebasedPending.at(-1)!.seqNum,
            }),
            newEvents: [...payload.newEvents.slice(divergentNewEventsIndex), ...rebasedPending],
            rollbackEvents: divergentPending,
            mergeContext,
          }),
        )
      }
    }
    //#endregion upstream-advance

    // This is the same as what's running in the sync backend
    case 'local-push': {
      if (payload.newEvents.length === 0) {
        return yield* validateMergeResult(
          MergeResultAdvance.make({
            _tag: 'advance',
            newSyncState: syncState,
            newEvents: [],
            confirmedEvents: [],
            mergeContext: mergeContext,
          }),
        )
      }

      const newEventsFirst = payload.newEvents.at(0)!
      const invalidEventSequenceNumber = !EventSequenceNumber.Client.isGreaterThan(
        newEventsFirst.seqNum,
        syncState.localHead,
      )

      if (invalidEventSequenceNumber === true) {
        const expectedMinimumId = EventSequenceNumber.Client.nextPair({
          seqNum: syncState.localHead,
          isClientOnly: true,
        }).seqNum
        return yield* validateMergeResult(
          MergeResultReject.make({
            _tag: 'reject',
            expectedMinimumId,
            mergeContext,
          }),
        )
      } else {
        const nonClientOnlyEvents =
          ignoreClientOnlyEvents === true
            ? payload.newEvents.filter((event) => !isClientOnlyEvent(event))
            : payload.newEvents
        const newPending = [...syncState.pending, ...nonClientOnlyEvents]
        const newLocalHead =
          newPending.at(-1)?.seqNum ?? EventSequenceNumber.Client.max(syncState.localHead, syncState.upstreamHead)

        return yield* validateMergeResult(
          MergeResultAdvance.make({
            _tag: 'advance',
            newSyncState: new SyncState({
              pending: newPending,
              upstreamHead: syncState.upstreamHead,
              localHead: newLocalHead,
            }),
            newEvents: payload.newEvents,
            confirmedEvents: [],
            mergeContext: mergeContext,
          }),
        )
      }
    }

    default:
      return casesHandled(payload)
  }
})

/**
 * Gets the index relative to `existingEvents` where the divergence point is
 * by comparing each event in `existingEvents` to the corresponding event in `incomingEvents`
 */
export const findDivergencePoint = ({
  existingEvents,
  incomingEvents,
  isEqualEvent,
  isClientOnlyEvent,
  ignoreClientOnlyEvents,
}: {
  existingEvents: ReadonlyArray<LiveStoreEvent.Client.Encoded>
  incomingEvents: ReadonlyArray<LiveStoreEvent.Client.Encoded>
  isEqualEvent: (a: LiveStoreEvent.Client.Encoded, b: LiveStoreEvent.Client.Encoded) => boolean
  isClientOnlyEvent: (event: LiveStoreEvent.Client.Encoded) => boolean
  ignoreClientOnlyEvents: boolean
}): number => {
  if (ignoreClientOnlyEvents === true) {
    // Both lists need the filter: the caller passes `pending` as either side.
    const syncedExistingEvents = existingEvents.filter((event) => !isClientOnlyEvent(event))
    const syncedIncomingEvents = incomingEvents.filter((event) => !isClientOnlyEvent(event))
    const syncedDivergencePoint = findDivergencePoint({
      existingEvents: syncedExistingEvents,
      incomingEvents: syncedIncomingEvents,
      isEqualEvent,
      isClientOnlyEvent,
      ignoreClientOnlyEvents: false,
    })

    if (syncedDivergencePoint === -1) return -1

    // The point is an index into the filtered list, so map it back to `existingEvents`.
    return existingEvents.indexOf(syncedExistingEvents[syncedDivergencePoint]!)
  }

  return existingEvents.findIndex((existingEvent, index) => {
    const incomingEvent = incomingEvents[index]
    // return !incomingEvent || !isEqualEvent(existingEvent, incomingEvent)
    return incomingEvent !== undefined && isEqualEvent(existingEvent, incomingEvent) === false
  })
}

const rebaseEvents = ({
  events,
  baseEventSequenceNumber,
  isClientOnlyEvent,
}: {
  events: ReadonlyArray<LiveStoreEvent.Client.Encoded>
  baseEventSequenceNumber: EventSequenceNumber.Client.Composite
  isClientOnlyEvent: (event: LiveStoreEvent.Client.Encoded) => boolean
}): ReadonlyArray<LiveStoreEvent.Client.Encoded> => {
  let prevEventSequenceNumber = baseEventSequenceNumber
  const rebaseGeneration = baseEventSequenceNumber.rebaseGeneration + 1
  return events.map((event) => {
    // Rebasing must preserve whether an event is client-only: client-only
    // events become eN.1/eN.2, while synced events become eN+1.
    const newEvent = LiveStoreEvent.Client.rebase(event, {
      parentSeqNum: prevEventSequenceNumber,
      isClientOnly: isClientOnlyEvent(event),
      rebaseGeneration,
    })
    prevEventSequenceNumber = newEvent.seqNum
    return newEvent
  })
}

/**
 * TODO: Implement this
 *
 * In certain scenarios e.g. when the client session has a queue of upstream update results,
 * it could make sense to "flatten" update results into a single update result which the client session
 * can process more efficiently which avoids push-threshing
 */
const _flattenMergeResults = (_updateResults: ReadonlyArray<typeof MergeResult>) => {}

const validatePayload = (payload: typeof Payload.Type) =>
  Effect.gen(function* () {
    for (let i = 1; i < payload.newEvents.length; i++) {
      if (
        EventSequenceNumber.Client.isGreaterThanOrEqual(
          payload.newEvents[i - 1]!.seqNum,
          payload.newEvents[i]!.seqNum,
        ) === true
      ) {
        return yield* Effect.dieDebugger(
          `Events must be ordered in monotonically ascending order by eventNum. Received: [${payload.newEvents.map((e) => EventSequenceNumber.Client.toString(e.seqNum)).join(', ')}]`,
        )
      }
    }
  })

const validateSyncState = Effect.fnUntraced(function* (syncState: SyncState) {
  for (let i = 0; i < syncState.pending.length; i++) {
    const event = syncState.pending[i]!
    const nextEvent = syncState.pending[i + 1]
    if (nextEvent === undefined) break // Reached end of chain

    if (EventSequenceNumber.Client.isGreaterThanOrEqual(event.seqNum, nextEvent.seqNum) === true) {
      return yield* Effect.dieDebugger(
        `Events must be ordered in monotonically ascending order by eventNum. Received: [${syncState.pending.map((e) => EventSequenceNumber.Client.toString(e.seqNum)).join(', ')}]`,
        { event, nextEvent },
      )
    }

    // If the global id has increased, then the client id must be 0
    const globalIdHasIncreased = nextEvent.seqNum.global > event.seqNum.global
    if (globalIdHasIncreased === true) {
      if (nextEvent.seqNum.client !== 0) {
        return yield* Effect.dieDebugger(
          `New global events must point to clientId 0 in the parentSeqNum. Received: (${EventSequenceNumber.Client.toString(nextEvent.seqNum)})`,
          syncState.pending,
          { event, nextEvent },
        )
      }
    } else {
      // Otherwise, the parentSeqNum must be the same as the previous event's id
      if (EventSequenceNumber.Client.isEqual(nextEvent.parentSeqNum, event.seqNum) === false) {
        return yield* Effect.dieDebugger(
          'Events must be linked in a continuous chain via the parentSeqNum',
          syncState.pending,
          { event, nextEvent },
        )
      }
    }
  }
})

const validateMergeResult = Effect.fnUntraced(function* (mergeResult: typeof MergeResult.Type) {
  if (mergeResult._tag === 'reject') return mergeResult

  yield* validateSyncState(mergeResult.newSyncState)

  // Ensure local head is always greater than or equal to upstream head
  if (
    EventSequenceNumber.Client.isGreaterThan(
      mergeResult.newSyncState.upstreamHead,
      mergeResult.newSyncState.localHead,
    ) === true
  ) {
    return yield* Effect.dieDebugger('Local head must be greater than or equal to upstream head', {
      localHead: mergeResult.newSyncState.localHead,
      upstreamHead: mergeResult.newSyncState.upstreamHead,
    })
  }

  // Ensure new local head is greater than or equal to the previous local head
  if (
    EventSequenceNumber.Client.isGreaterThanOrEqual(
      mergeResult.newSyncState.localHead,
      mergeResult.mergeContext.syncState.localHead,
    ) === false
  ) {
    return yield* Effect.dieDebugger('New local head must be greater than or equal to the previous local head', {
      localHead: mergeResult.newSyncState.localHead,
      previousLocalHead: mergeResult.mergeContext.syncState.localHead,
    })
  }

  // Ensure new upstream head is greater than or equal to the previous upstream head
  if (
    EventSequenceNumber.Client.isGreaterThanOrEqual(
      mergeResult.newSyncState.upstreamHead,
      mergeResult.mergeContext.syncState.upstreamHead,
    ) === false
  ) {
    return yield* Effect.dieDebugger('New upstream head must be greater than or equal to the previous upstream head', {
      upstreamHead: mergeResult.newSyncState.upstreamHead,
      previousUpstreamHead: mergeResult.mergeContext.syncState.upstreamHead,
    })
  }

  return mergeResult
})
