import { Cause, Effect, FiberMap, Option, Stream, SubscriptionRef } from '@livestore/utils/effect'
import { nanoid } from '@livestore/utils/nanoid'

import * as EventlogSqliteDb from '../EventlogSqliteDb.ts'
import {
  Devtools,
  devtoolsProtocolVersion,
  IntentionalShutdownCause,
  isDevtoolsProtocolVersionSupported,
  liveStoreVersion,
  resolveDevtoolsProtocolVersion,
  UnknownError,
} from '../index.ts'
import {
  EventSequenceNumber,
  LiveStoreEvent,
  type LiveStoreSchema,
  resolveEventDef,
  SystemTables,
} from '../schema/mod.ts'
import * as StateSqliteDb from '../StateSqliteDb.ts'
import type * as LeaderSyncProcessor from './LeaderSyncProcessor.ts'
import type { DevtoolsOptions, PersistenceInfoPair } from './types.ts'
import { LeaderThreadCtx } from './types.ts'

type SendMessageToDevtools = (message: Devtools.Leader.MessageFromApp) => Effect.Effect<void>

/**
 * Type guard for DevtoolsViteNotInstalledError.
 * Adapter-specific devtools boot implementations may surface this tagged error;
 * common handles it structurally to keep devtools startup environment-agnostic.
 */
const isDevtoolsViteNotInstalledError = (
  error: unknown,
): error is { _tag: 'DevtoolsViteNotInstalledError'; message: string } =>
  typeof error === 'object' && error !== null && '_tag' in error && error._tag === 'DevtoolsViteNotInstalledError'

// TODO bind scope to the webchannel lifetime
export const bootDevtools = Effect.fn('@livestore/common:leader-thread:devtools:boot')(function* (
  options: DevtoolsOptions,
) {
  if (options.enabled === false) {
    return
  }

  const { syncProcessor, extraIncomingMessagesQueue, clientId, storeId } = yield* LeaderThreadCtx

  yield* listenToDevtools({
    incomingMessages: Stream.fromQueue(extraIncomingMessagesQueue),
    sendMessage: () => Effect.void,
  }).pipe(Effect.tapCauseLogPretty, Effect.forkScoped)

  const bootResult = yield* options.boot.pipe(
    Effect.asSome,
    Effect.catchIf(isDevtoolsViteNotInstalledError, (error) =>
      Effect.logWarning(`[@livestore/devtools] ${error.message} Devtools will be disabled.`).pipe(
        Effect.as(Option.none()),
      ),
    ),
    Effect.catchCause((cause) =>
      Effect.logWarning(
        `[@livestore/devtools] Failed to start devtools server. Devtools will be disabled.`,
        cause,
      ).pipe(Effect.as(Option.none())),
    ),
  )

  if (Option.isNone(bootResult) === true) {
    return
  }

  const { node, persistenceInfo, mode, registerBeforeUnload = () => () => {} } = bootResult.value

  const unloadGate = yield* Devtools.makeUnloadGate(registerBeforeUnload)

  yield* node.listenForChannel.pipe(
    Stream.filter(
      (res) => Devtools.isChannelName.devtoolsClientLeader(res.channelName, { storeId, clientId }) && res.mode === mode,
    ),
    Stream.tap(({ channelName, source }) =>
      Effect.gen(function* () {
        yield* unloadGate.await

        const channel = yield* node.makeChannel({
          target: source,
          channelName,
          schema: { listen: Devtools.Leader.MessageToApp, send: Devtools.Leader.MessageFromApp },
          mode,
        })

        // Otherwise the channel would reconnect to DevTools and keep serving the old data
        yield* Effect.acquireRelease(
          Effect.sync(() => registerBeforeUnload(() => channel.shutdown.pipe(Effect.runFork))),
          (unregister) => Effect.sync(() => unregister()),
        )

        const sendMessage: SendMessageToDevtools = (message) =>
          channel
            .send(message)
            .pipe(
              Effect.withSpan('@livestore/common:leader-thread:devtools:sendToDevtools'),
              Effect.interruptible,
              Effect.ignore,
            )

        const syncState = yield* syncProcessor.syncState

        yield* syncProcessor.pull({ cursor: syncState.localHead }).pipe(
          Stream.tap(({ payload }) => sendMessage(Devtools.Leader.SyncPull.make({ payload, liveStoreVersion }))),
          Stream.runDrain,
          Effect.forkScoped,
        )

        yield* listenToDevtools({
          incomingMessages: channel.listen.pipe(Stream.mapEffect(Effect.fromResult), Stream.orDie),
          sendMessage,
          persistenceInfo,
        })
      }).pipe(Effect.scoped, Effect.tapCauseLogPretty, Effect.forkScoped),
    ),
    Stream.runDrain,
  )
})

const listenToDevtools = ({
  incomingMessages,
  sendMessage,
  persistenceInfo,
}: {
  incomingMessages: Stream.Stream<Devtools.Leader.MessageToApp>
  sendMessage: SendMessageToDevtools
  persistenceInfo?: PersistenceInfoPair
}) =>
  Effect.gen(function* () {
    const dbState = yield* StateSqliteDb.StateSqliteDb
    const dbEventlog = yield* EventlogSqliteDb.EventlogSqliteDb
    const {
      schema,
      syncBackend,
      makeSqliteDb,
      shutdownStateSubRef,
      shutdownChannel,
      syncProcessor,
      clientId,
      devtools,
    } = yield* LeaderThreadCtx

    type SubscriptionId = string
    const subscriptionFiberMap = yield* FiberMap.make<SubscriptionId>()

    type RequestId = string
    const handledRequestIds = new Set<RequestId>()

    type LoadDatabaseKind = 'state' | 'eventlog'
    const loadDatabaseBatchTracker = new Map<string, Set<LoadDatabaseKind>>()

    const registerBatchProgress = (batchId: string, kind: LoadDatabaseKind) => {
      const entry = loadDatabaseBatchTracker.get(batchId) ?? new Set<LoadDatabaseKind>()
      entry.add(kind)
      loadDatabaseBatchTracker.set(batchId, entry)
      const finished = entry.has('state') && entry.has('eventlog')

      if (finished === true) {
        loadDatabaseBatchTracker.delete(batchId)
      }

      return finished
    }

    yield* incomingMessages.pipe(
      Stream.tap((decodedEvent) =>
        Effect.gen(function* () {
          const { requestId } = decodedEvent
          const reqPayload = { requestId, liveStoreVersion, clientId }

          // yield* Effect.logDebug(
          //   `[@livestore/common:leader-thread:devtools] incomingMessage: ${decodedEvent._tag} (${requestId})`,
          //   decodedEvent,
          // )

          if (decodedEvent._tag === 'LSD.Leader.Disconnect') {
            return
          }

          // TODO we should try to move the duplicate message handling on the webmesh layer
          // So far I could only observe this problem with webmesh proxy channels (e.g. for Expo)
          // Proof: https://share.cleanshot.com/V9G87B0B
          // Also see `store/devtools.ts` for same problem
          if (handledRequestIds.has(requestId) === true) {
            // yield* Effect.logWarning(`Duplicate message`, decodedEvent)
            return
          }

          handledRequestIds.add(requestId)

          switch (decodedEvent._tag) {
            case 'LSD.Leader.Ping': {
              if (isDevtoolsProtocolVersionSupported(decodedEvent.devtoolsProtocolVersion) === false) {
                yield* sendMessage(
                  Devtools.Leader.VersionMismatch.make({
                    ...reqPayload,
                    appVersion: liveStoreVersion,
                    receivedVersion: decodedEvent.liveStoreVersion,
                    appDevtoolsProtocolVersion: devtoolsProtocolVersion,
                    receivedDevtoolsProtocolVersion: resolveDevtoolsProtocolVersion(
                      decodedEvent.devtoolsProtocolVersion,
                    ),
                  }),
                )
                return
              }
              yield* sendMessage(Devtools.Leader.Pong.make({ ...reqPayload, devtoolsProtocolVersion }))
              return
            }
            case 'LSD.Leader.SnapshotReq': {
              const snapshot = dbState.export()

              yield* sendMessage(Devtools.Leader.SnapshotRes.make({ snapshot, ...reqPayload }))

              return
            }
            case 'LSD.Leader.LoadDatabaseFile.Request': {
              const { data, batchId } = decodedEvent

              const handleLoadDb = Effect.gen(function* () {
                const tableNames = yield* Effect.acquireRelease(makeSqliteDb({ _tag: 'in-memory' }), (db) =>
                  Effect.sync(() => db.close()),
                ).pipe(
                  Effect.flatMap((db) =>
                    Effect.try({
                      try: () => {
                        db.import(data)
                        const rows = db.select<{ name: string }>(`select name from sqlite_master where type = 'table'`)
                        return new Set(rows.map((r) => r.name))
                      },
                      catch: (cause) => new Cause.UnknownError(cause),
                    }),
                  ),
                )

                let databaseKind: LoadDatabaseKind | undefined

                if (tableNames.has(SystemTables.EVENTLOG_META_TABLE) === true) {
                  databaseKind = 'eventlog'
                  yield* SubscriptionRef.set(shutdownStateSubRef, 'shutting-down')
                  yield* Effect.try({
                    try: () => dbEventlog.import(data),
                    catch: (cause) => new Cause.UnknownError(cause),
                  })

                  if (batchId === undefined) {
                    yield* Effect.try({
                      try: () => dbState.destroy(),
                      catch: (cause) => new Cause.UnknownError(cause),
                    })
                  }
                } else if (
                  tableNames.has(SystemTables.SCHEMA_META_TABLE) === true &&
                  tableNames.has(SystemTables.SCHEMA_EVENT_DEFS_META_TABLE) === true
                ) {
                  databaseKind = 'state'
                  yield* SubscriptionRef.set(shutdownStateSubRef, 'shutting-down')
                  yield* Effect.try({
                    try: () => dbState.import(data),
                    catch: (cause) => new Cause.UnknownError(cause),
                  })

                  if (batchId === undefined) {
                    yield* Effect.try({
                      try: () => dbEventlog.destroy(),
                      catch: (cause) => new Cause.UnknownError(cause),
                    })
                  }
                } else {
                  return yield* Effect.fail({ _tag: 'unsupported-database' } as const)
                }

                const resolvedDatabaseKind = databaseKind
                if (resolvedDatabaseKind === undefined) {
                  return yield* Effect.fail({ _tag: 'unsupported-database' } as const)
                }

                const shouldShutdown =
                  batchId === undefined ? true : registerBatchProgress(batchId, resolvedDatabaseKind)

                yield* sendMessage(Devtools.Leader.LoadDatabaseFile.Success.make({ ...reqPayload }))

                if (shouldShutdown === true) {
                  yield* shutdownChannel.send(IntentionalShutdownCause.make({ reason: 'devtools-import' }))
                }
              })

              yield* handleLoadDb.pipe(
                Effect.catchTag('unsupported-database', () =>
                  sendMessage(
                    Devtools.Leader.LoadDatabaseFile.Error.make({
                      ...reqPayload,
                      cause: { _tag: 'unsupported-database' as const },
                    }),
                  ),
                ),
                Effect.catch((cause) =>
                  Effect.logWarning('Error importing database file', cause).pipe(
                    Effect.andThen(
                      sendMessage(
                        Devtools.Leader.LoadDatabaseFile.Error.make({
                          ...reqPayload,
                          cause: { _tag: 'unknown-error' as const, cause },
                        }),
                      ),
                    ),
                  ),
                ),
              )

              return
            }
            case 'LSD.Leader.ResetAllData.Request': {
              const { mode } = decodedEvent

              yield* SubscriptionRef.set(shutdownStateSubRef, 'shutting-down')

              dbState.destroy()

              if (mode === 'all-data') {
                dbEventlog.destroy()
              }

              yield* sendMessage(Devtools.Leader.ResetAllData.Success.make({ ...reqPayload }))

              yield* shutdownChannel.send(IntentionalShutdownCause.make({ reason: 'devtools-reset' }))

              return
            }
            case 'LSD.Leader.DatabaseFileInfoReq': {
              if (persistenceInfo === undefined) {
                console.log('[@livestore/common:leader-thread:devtools] persistenceInfo is required for this request')
                return
              }

              const dbSizeQuery = `SELECT page_count * page_size as size FROM pragma_page_count(), pragma_page_size();`
              const dbFileSize = dbState.select<{ size: number }>(dbSizeQuery, undefined)[0]!.size
              const eventlogFileSize = dbEventlog.select<{ size: number }>(dbSizeQuery, undefined)[0]!.size

              yield* sendMessage(
                Devtools.Leader.DatabaseFileInfoRes.make({
                  state: { fileSize: dbFileSize, persistenceInfo: persistenceInfo.state },
                  eventlog: { fileSize: eventlogFileSize, persistenceInfo: persistenceInfo.eventlog },
                  ...reqPayload,
                }),
              )

              return
            }
            case 'LSD.Leader.EventlogReq': {
              const eventlog = dbEventlog.export()

              yield* sendMessage(Devtools.Leader.EventlogRes.make({ eventlog, ...reqPayload }))

              return
            }
            case 'LSD.Leader.CommitEventReq': {
              yield* pushDevtoolsEvent({
                schema,
                syncProcessor,
                event: decodedEvent.eventEncoded,
                clientId: `devtools-${clientId}`,
                sessionId: `devtools-${clientId}`,
              })

              yield* sendMessage(Devtools.Leader.CommitEventRes.make({ ...reqPayload }))

              return
            }
            case 'LSD.Leader.SyncHistorySubscribe': {
              const { subscriptionId } = decodedEvent

              if (syncBackend !== undefined) {
                // TODO consider piggybacking on the existing leader-thread sync-pulling
                yield* syncBackend.pull(Option.none(), { live: true }).pipe(
                  Stream.map((_) => _.batch),
                  Stream.flattenIterable,
                  Stream.tap(({ eventEncoded, metadata }) =>
                    sendMessage(
                      Devtools.Leader.SyncHistoryRes.make({
                        eventEncoded,
                        metadata,
                        subscriptionId,
                        ...reqPayload,
                        requestId: nanoid(10),
                      }),
                    ),
                  ),
                  Stream.runDrain,
                  Effect.interruptible,
                  Effect.tapCauseLogPretty,
                  FiberMap.run(subscriptionFiberMap, subscriptionId),
                )
              }

              return
            }
            case 'LSD.Leader.SyncHistoryUnsubscribe': {
              const unsubscribeRequestId = decodedEvent.requestId
              console.log('LSD.SyncHistoryUnsubscribe', unsubscribeRequestId)

              yield* FiberMap.remove(subscriptionFiberMap, unsubscribeRequestId)

              return
            }
            case 'LSD.Leader.SyncingInfoReq': {
              const syncingInfo = Devtools.Leader.SyncingInfo.make({
                enabled: syncBackend !== undefined,
                metadata: syncBackend?.metadata ?? {},
              })

              yield* sendMessage(Devtools.Leader.SyncingInfoRes.make({ syncingInfo, ...reqPayload }))

              return
            }
            case 'LSD.Leader.NetworkStatusSubscribe': {
              if (syncBackend !== undefined) {
                const { subscriptionId } = decodedEvent

                // TODO investigate and fix bug. seems that when sending messages right after
                // the devtools have connected get sometimes lost
                // This is probably the same "flaky databrowser loading" bug as we're seeing in the playwright tests
                yield* Effect.sleep(1000)

                yield* Stream.zipLatest(
                  SubscriptionRef.changes(syncBackend.isConnected),
                  devtools.enabled === true
                    ? SubscriptionRef.changes(devtools.syncBackendLatchState)
                    : Stream.make({ latchClosed: false }),
                ).pipe(
                  Stream.tap(([isConnected, { latchClosed }]) =>
                    sendMessage(
                      Devtools.Leader.NetworkStatusRes.make({
                        networkStatus: {
                          isConnected,
                          timestampMs: Date.now(),
                          devtools: { latchClosed },
                        },
                        subscriptionId,
                        ...reqPayload,
                        requestId: nanoid(10),
                      }),
                    ),
                  ),
                  Stream.runDrain,
                  Effect.interruptible,
                  Effect.tapCauseLogPretty,
                  FiberMap.run(subscriptionFiberMap, subscriptionId),
                )
              }

              return
            }
            case 'LSD.Leader.NetworkStatusUnsubscribe': {
              const unsubscribeRequestId = decodedEvent.requestId

              yield* FiberMap.remove(subscriptionFiberMap, unsubscribeRequestId)

              return
            }
            case 'LSD.Leader.SyncHeadSubscribe': {
              const { subscriptionId } = decodedEvent

              yield* syncProcessor.syncState.changes.pipe(
                Stream.tap((syncState) =>
                  sendMessage(
                    Devtools.Leader.SyncHeadRes.make({
                      local: syncState.localHead,
                      upstream: syncState.upstreamHead,
                      subscriptionId,
                      ...reqPayload,
                      requestId: nanoid(10),
                    }),
                  ),
                ),
                Stream.runDrain,
                Effect.interruptible,
                Effect.tapCauseLogPretty,
                FiberMap.run(subscriptionFiberMap, subscriptionId),
              )

              return
            }
            case 'LSD.Leader.SyncHeadUnsubscribe': {
              const { subscriptionId } = decodedEvent

              yield* FiberMap.remove(subscriptionFiberMap, subscriptionId)

              return
            }
            case 'LSD.Leader.SetSyncLatch.Request': {
              const { closeLatch } = decodedEvent

              if (devtools.enabled === false) return

              if (closeLatch === true) {
                yield* devtools.syncBackendLatch.close
              } else {
                yield* devtools.syncBackendLatch.open
              }

              yield* SubscriptionRef.set(devtools.syncBackendLatchState, { latchClosed: closeLatch })

              yield* sendMessage(Devtools.Leader.SetSyncLatch.Success.make({ ...reqPayload }))

              return
            }
            default: {
              yield* Effect.logWarning(`TODO implement devtools message`, decodedEvent)
            }
          }
        }).pipe(Effect.withSpan(`@livestore/common:leader-thread:onDevtoolsMessage:${decodedEvent._tag}`)),
      ),
      UnknownError.mapToUnknownErrorStream,
      Stream.runDrain,
    )
  })

/** Devtools events do not have sequence numbers, so derive them here before using the normal leader push API. */
const pushDevtoolsEvent = Effect.fnUntraced(function* ({
  schema,
  syncProcessor,
  event: { name, args },
  clientId,
  sessionId,
}: {
  schema: LiveStoreSchema
  syncProcessor: LeaderSyncProcessor.Service
  event: LiveStoreEvent.Input.Encoded
  clientId: string
  sessionId: string
}) {
  while (true) {
    const syncState = yield* syncProcessor.syncState
    const resolution = yield* resolveEventDef(schema, {
      operation: '@livestore/common:leader-thread:devtools:commitEvent',
      event: { name, args, clientId, sessionId, seqNum: syncState.localHead },
    })
    if (resolution._tag === 'unknown') return

    const pushResult = yield* syncProcessor
      .push([
        LiveStoreEvent.Client.Encoded.make({
          name,
          args,
          clientId,
          sessionId,
          ...EventSequenceNumber.Client.nextPair({
            seqNum: syncState.localHead,
            isClientOnly: resolution.eventDef.options.clientOnly,
          }),
        }),
      ])
      .pipe(
        Effect.match({
          onFailure: (error) => ({ _tag: 'rejected' as const, error }),
          onSuccess: () => ({ _tag: 'pushed' as const }),
        }),
      )

    if (pushResult._tag === 'pushed') return
    if (pushResult.error._tag === 'NonMonotonicBatchError') return yield* Effect.die(pushResult.error)

    // Another push may have advanced the leader after we chose a sequence number. Wait for that commit to become
    // visible, then build this devtools event again on top of the new head.
    yield* syncProcessor.syncState.changes.pipe(
      Stream.filter(
        (nextSyncState) => EventSequenceNumber.Client.isEqual(nextSyncState.localHead, syncState.localHead) === false,
      ),
      Stream.take(1),
      Stream.runDrain,
    )
  }
})
