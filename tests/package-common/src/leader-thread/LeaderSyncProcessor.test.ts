import { assert, expect } from 'vitest'

import {
  BackendIdMismatchError,
  type ClientSessionLeaderThreadProxy,
  EventlogSqliteDb,
  type IntentionalShutdownCause,
  IsOfflineError,
  type MockSyncBackend,
  type MockSyncBackendOptions,
  makeMockSyncBackend,
  NonContiguousBatchError,
  type RejectedPushError,
  ServerAheadError,
  StateSqliteDb,
  StaleRebaseGenerationError,
  type SyncBackend,
  type SyncOptions,
  type SyncState,
  UnknownError,
} from '@livestore/common'
import type { MakeLeaderThreadLayerParams } from '@livestore/common/leader-thread'
import { LeaderThreadCtx, makeLeaderThreadLayer, ShutdownChannel as Shutdown } from '@livestore/common/leader-thread'
import { EventSequenceNumber, LiveStoreEvent, SystemTables } from '@livestore/common/schema'
import { EventFactory } from '@livestore/common/testing'
import { loadSqlite3Wasm } from '@livestore/sqlite-wasm/load-wasm'
import { sqliteDbFactory } from '@livestore/sqlite-wasm/node'
import { omitUndefineds } from '@livestore/utils'
import { Vitest } from '@livestore/utils-dev/node-vitest'
import {
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  FetchHttpClient,
  Fiber,
  Layer,
  Queue,
  References,
  Result,
  type Scope,
  Stream,
  WebChannel,
} from '@livestore/utils/effect'
import { PlatformNode } from '@livestore/utils/node'

import { events, getStateHead, makeSqliteServicesLayer, schema, tables } from './fixture.ts'

/*
TODO:
- batch queued events which are about to be pushed
- rebase handling
- throughput metrics
- rebase thrashing tests
  - general idea: make rebase take 10ms but cause new pull events every 5ms
- benchmarks
  - 10.000 events
  - 100.000 events
- expose sync state: number of events left to pull + push
- make connected state settable
*/

const withTestCtx = (
  args: Partial<Pick<MakeLeaderThreadLayerParams, 'params' | 'testing'>> & {
    /** Warning: Setting `livePull` to `false` will lead to some less explored scenarios (e.g. only pulls once on boot) */
    syncOptions?: Partial<SyncOptions>
    captureShutdown?: boolean
    mockBackendOptions?: MockSyncBackendOptions
    seedMockBackend?: (mockBackend: MockSyncBackend) => Effect.Effect<void>
    mockBackendOverride?: (mock: MockSyncBackend) => SyncBackend.SyncBackendConstructor
    timeout?: Duration.Input
  } = {},
) =>
  Vitest.makeWithTestCtx({
    timeout: args.timeout,
    makeLayer: () =>
      Layer.provideMerge(
        LeaderThreadCtxLive({ ...args, syncProcessor: args.testing?.syncProcessor }),
        PlatformNode.NodeFileSystem.layer,
      ).pipe(Layer.provide(Layer.succeed(References.MinimumLogLevel, 'Debug'))),
    forceOtel: true,
  })

const makeEventFactory = EventFactory.makeFactory(events)

const seedPaginatedBackendTodos = (mockBackend: MockSyncBackend) => {
  const backendFactory = makeEventFactory({
    client: EventFactory.clientIdentity('mock-backend', 'static-session-id'),
  })

  return mockBackend.advance(
    backendFactory.todoCreated.next({ id: 'backend-1', text: 'b1', completed: false }),
    backendFactory.todoCreated.next({ id: 'backend-2', text: 'b2', completed: false }),
    backendFactory.todoCreated.next({ id: 'backend-3', text: 'b3', completed: false }),
  )
}

/** Serves the first backend page, then ends the pull with `end`. */
const endPullAfterFirstPage =
  (end: Effect.Effect<never, UnknownError>) =>
  (mockBackend: MockSyncBackend): SyncBackend.SyncBackendConstructor =>
  () =>
    Effect.gen(function* () {
      const syncBackend = yield* mockBackend.makeSyncBackend
      return {
        ...syncBackend,
        pull: (cursor, pullOptions) =>
          Stream.concat(syncBackend.pull(cursor, pullOptions).pipe(Stream.take(1)), Stream.fromEffect(end)),
      }
    })

/** Verifies: LS.SYS.SYNC.PROC-R01, LS.SYS.SYNC.PROC-R02, LS.SYS.SYNC.PROC-R04, LS.SYS.SYNC.SS-R06, LS.SYS.SYNC-R03, LS.SYS.RT-R10 */
Vitest.describe.concurrent('LeaderSyncProcessor', { timeout: 60000 }, () => {
  for (const reportsConnectivity of [true, false]) {
    Vitest.live(
      reportsConnectivity === true
        ? 'waits for connectivity and immediately resumes pulls after an outage'
        : 'uses bounded fallback probes when connection state is stale',
      (test) => {
        const disconnect = Deferred.makeUnsafe<void>()
        let unavailable = false
        let recovered = false
        let pullAttempts = 0

        return Effect.gen(function* () {
          const leader = yield* LeaderThreadCtx
          const context = yield* TestContext
          unavailable = true
          if (reportsConnectivity === true) yield* context.mockSyncBackend.disconnect
          yield* Deferred.succeed(disconnect, undefined)
          yield* Effect.sleep('20 seconds')
          yield* Effect.logInfo('20-second leader outage retry counts', { pullAttempts })
          expect(pullAttempts).toBeGreaterThan(1)
          expect(pullAttempts).toBeLessThanOrEqual(12)

          yield* context.mockSyncBackend.advance(
            context.eventFactory.todoCreated.next({ id: 'after-outage', text: 'Recovered', completed: false }),
          )
          unavailable = false
          recovered = true
          const connectedAt = yield* Clock.currentTimeMillis
          if (reportsConnectivity === true) yield* context.mockSyncBackend.connect
          yield* leader.syncProcessor.syncState.changes.pipe(
            Stream.takeUntil((state) => state.localHead.global === 1),
            Stream.runDrain,
            Effect.timeout(reportsConnectivity === true ? '2 seconds' : '40 seconds'),
          )
          const catchUpMs = (yield* Clock.currentTimeMillis) - connectedAt
          yield* Effect.logInfo('Leader reconnect-to-catch-up latency', { reportsConnectivity, catchUpMs })
          if (reportsConnectivity === true) expect(catchUpMs).toBeLessThanOrEqual(2_000)
          expect(
            (yield* StateSqliteDb.StateSqliteDb)
              .select<{ id: string }>(tables.todos.asSql().query)
              .map((row) => row.id),
          ).toEqual(['after-outage'])
        }).pipe(
          withTestCtx({
            timeout: '60 seconds',
            syncOptions: { livePull: true },
            mockBackendOverride: (mock) => () =>
              Effect.gen(function* () {
                const backend = yield* mock.makeSyncBackend
                return {
                  ...backend,
                  pull: (cursor, options) =>
                    options?.live === true
                      ? Stream.suspend(() => {
                          pullAttempts++
                          if (pullAttempts > 1_000) return Stream.die('Pull retry loop exceeded 1,000 attempts')
                          const offline = new IsOfflineError({ cause: new Error('Test backend unavailable') })
                          if (unavailable === true) return Stream.fail(offline)
                          if (recovered === true) return backend.pull(cursor, options)
                          return backend
                            .pull(cursor, options)
                            .pipe(
                              Stream.take(1),
                              Stream.concat(
                                Stream.fromEffect(Effect.andThen(Deferred.await(disconnect), Effect.fail(offline))),
                              ),
                            )
                        })
                      : backend.pull(cursor, options),
                }
              }),
          })(test),
        )
      },
    )
  }

  // Events pending across a restart must reach the backend exactly once, even when the first page rebases them. Boot
  // starts backend work inside the mailbox for this path; the interleaving it rules out is timing-dependent and is not
  // forced here.
  Vitest.live('pushes events pending across a restart exactly once when the first page rebases them', (test) =>
    Effect.gen(function* () {
      const sqlite3 = yield* Effect.promise(() => loadSqlite3Wasm())
      const makeSqliteDb = yield* sqliteDbFactory({ sqlite3 })
      const dbState = yield* makeSqliteDb({ _tag: 'in-memory' })
      const dbEventlog = yield* makeSqliteDb({ _tag: 'in-memory' })
      const mockBackend = yield* makeMockSyncBackend({ startConnected: false })
      const shutdownChannel = yield* WebChannel.noopChannel<any, any>()
      const leaderLayer = makeLeaderThreadLayer({
        schema,
        storeId: 'boot-race',
        clientId: 'local',
        syncPayloadEncoded: undefined,
        syncPayloadSchema: undefined,
        makeSqliteDb,
        syncOptions: { backend: () => mockBackend.makeSyncBackend, livePull: true },
        devtoolsOptions: { enabled: false },
        shutdownChannel,
      }).pipe(
        Layer.provide(
          Layer.mergeAll(
            makeSqliteServicesLayer({ dbState, dbEventlog }),
            FetchHttpClient.layer,
            PlatformNode.NodeFileSystem.layer,
          ),
        ),
      )
      const local = makeEventFactory({ client: EventFactory.clientIdentity('local', 'session') })
      const remote = makeEventFactory({ client: EventFactory.clientIdentity('remote', 'session') })
      const ids = ['local-1', 'local-2', 'local-3']

      // Commit while the backend is unreachable, so the events are still pending after the restart.
      yield* Effect.gen(function* () {
        const leader = yield* LeaderThreadCtx
        yield* leader.syncProcessor.push(
          ids.map((id) =>
            LiveStoreEvent.Global.toClientEncoded(local.todoCreated.next({ id, text: 'local', completed: false })),
          ),
        )
      }).pipe(Effect.provide(leaderLayer), Effect.scoped)

      // The first page after the restart carries a remote event, so its rebase competes with starting the pending push.
      yield* mockBackend.advance(remote.todoCreated.next({ id: 'remote-1', text: 'remote', completed: false }))
      yield* mockBackend.connect
      const pushed = yield* mockBackend.pushedEvents.pipe(Stream.take(ids.length), Stream.runCollect, Effect.forkChild)

      yield* Effect.gen(function* () {
        const leader = yield* LeaderThreadCtx
        yield* leader.syncProcessor.syncState.changes.pipe(
          Stream.takeUntil((state) => state.pending.length === 0 && state.upstreamHead.global === ids.length + 1),
          Stream.runDrain,
          Effect.timeout('10 seconds'),
        )
      }).pipe(
        Effect.provide(leaderLayer),
        // Yield often so work outside the mailbox would be likely to interleave with mailbox turns.
        Effect.provideService(References.MaxOpsBeforeYield, 8),
        Effect.scoped,
      )

      const pushedEvents = yield* Fiber.join(pushed).pipe(Effect.timeout('5 seconds'))
      expect(pushedEvents.map((event) => [event.args.id, event.seqNum])).toEqual(
        ids.map((id, index) => [id, index + 2]),
      )
    }).pipe(Effect.provide(PlatformNode.NodeFileSystem.layer), Vitest.withTestCtx(test)),
  )

  Vitest.live('wakes a stale-true fallback on a later disconnect and reconnect', (test) => {
    const disconnect = Deferred.makeUnsafe<void>()
    let unavailable = false
    let recovered = false
    let pullAttempts = 0

    return Effect.gen(function* () {
      const waits = yield* Queue.unbounded<{ isConnected: boolean; fallbackMs: number }>()
      yield* Effect.gen(function* () {
        const leader = yield* LeaderThreadCtx
        const context = yield* TestContext
        unavailable = true
        yield* Deferred.succeed(disconnect, undefined)

        // Await real fallback probes; exporter and cleanup fibers share the live clock.
        let wait = yield* Queue.take(waits)
        for (let attempt = 1; attempt < 5; attempt++) {
          expect(wait.isConnected).toBe(true)
          expect(pullAttempts).toBe(attempt)
          wait = yield* Queue.take(waits)
        }
        expect(pullAttempts).toBe(5)
        expect(wait.isConnected).toBe(true)
        expect(wait.fallbackMs).toBe(400)
        yield* context.mockSyncBackend.disconnect
        yield* context.mockSyncBackend.advance(
          context.eventFactory.todoCreated.next({ id: 'after-stale-true', text: 'Recovered', completed: false }),
        )
        unavailable = false
        recovered = true
        const connectedAt = yield* Clock.currentTimeMillis
        yield* context.mockSyncBackend.connect
        // The live deadline is shorter than the pending fallback, so timer-only retry cannot pass.
        const result = yield* leader.syncProcessor.syncState.changes.pipe(
          Stream.takeUntil((state) => state.localHead.global === 1),
          Stream.runDrain,
          Effect.andThen(Clock.currentTimeMillis),
          Effect.timeout('200 millis'),
          Effect.result,
        )
        expect(Result.isSuccess(result)).toBe(true)
        if (Result.isSuccess(result) === true) expect(result.success - connectedAt).toBeLessThanOrEqual(200)
        expect(
          (yield* StateSqliteDb.StateSqliteDb).select<{ id: string }>(tables.todos.asSql().query).map((row) => row.id),
        ).toEqual(['after-stale-true'])
      }).pipe(
        withTestCtx({
          timeout: '10 seconds',
          syncOptions: { livePull: true },
          testing: {
            syncProcessor: {
              delays: { backendPullReconnect: (fallbackMs) => Math.min(fallbackMs / 20, 400) },
              hooks: {
                backendPullReconnectWait: (state) => Queue.offer(waits, state).pipe(Effect.as(undefined)),
              },
            },
          },
          mockBackendOverride: (mock) => () =>
            Effect.gen(function* () {
              const backend = yield* mock.makeSyncBackend
              return {
                ...backend,
                pull: (cursor, options) =>
                  options?.live === true
                    ? Stream.suspend(() => {
                        pullAttempts++
                        if (pullAttempts > 1_000) return Stream.die('Pull retry loop exceeded 1,000 attempts')
                        const offline = new IsOfflineError({ cause: new Error('Test backend unavailable') })
                        if (unavailable === true) return Stream.fail(offline)
                        if (recovered === true) return backend.pull(cursor, options)
                        return backend
                          .pull(cursor, options)
                          .pipe(
                            Stream.take(1),
                            Stream.concat(
                              Stream.fromEffect(Effect.andThen(Deferred.await(disconnect), Effect.fail(offline))),
                            ),
                          )
                      })
                    : backend.pull(cursor, options),
              }
            }),
        })(test),
      )
    })
  })

  Vitest.live('resets offline backoff after a healthy fallback pull', (test) => {
    let disconnect = Deferred.makeUnsafe<void>()
    let unavailable = false
    return Effect.gen(function* () {
      const waits = yield* Queue.unbounded<{ isConnected: boolean; fallbackMs: number }>()
      yield* Effect.gen(function* () {
        const leader = yield* LeaderThreadCtx
        const context = yield* TestContext
        unavailable = true
        yield* Deferred.succeed(disconnect, undefined)
        for (let attempt = 0; attempt < 3; attempt++) {
          expect((yield* Queue.take(waits)).isConnected).toBe(true)
        }
        // Keep connectivity stale-true: recovery must be discovered by the fallback timer.
        disconnect = Deferred.makeUnsafe<void>()
        yield* context.mockSyncBackend.advance(
          context.eventFactory.todoCreated.next({ id: 'fallback-recovery', text: 'Recovered', completed: false }),
        )
        unavailable = false
        yield* leader.syncProcessor.syncState.changes.pipe(
          Stream.takeUntil((state) => state.localHead.global === 1),
          Stream.runDrain,
        )
        unavailable = true
        yield* Deferred.succeed(disconnect, undefined)
        const nextWait = yield* Queue.take(waits)
        expect(nextWait.isConnected).toBe(true)
        // The test transform divides production's jittered one-second delay by twenty.
        expect(nextWait.fallbackMs).toBeGreaterThanOrEqual(40)
        expect(nextWait.fallbackMs).toBeLessThanOrEqual(60)
      }).pipe(
        withTestCtx({
          timeout: '10 seconds',
          syncOptions: { livePull: true },
          testing: {
            syncProcessor: {
              delays: { backendPullReconnect: (fallbackMs) => Math.min(fallbackMs / 20, 400) },
              hooks: {
                backendPullReconnectWait: (state) => Queue.offer(waits, state).pipe(Effect.as(undefined)),
              },
            },
          },
          mockBackendOverride: (mock) => () =>
            Effect.gen(function* () {
              const backend = yield* mock.makeSyncBackend
              return {
                ...backend,
                pull: (cursor, options) =>
                  options?.live === true
                    ? Stream.suspend(() => {
                        const offline = new IsOfflineError({ cause: new Error('Test backend unavailable') })
                        if (unavailable === true) return Stream.fail(offline)
                        const currentDisconnect = disconnect
                        return backend
                          .pull(cursor, options)
                          .pipe(
                            Stream.merge(
                              Stream.fromEffect(
                                Effect.andThen(Deferred.await(currentDisconnect), Effect.fail(offline)),
                              ),
                            ),
                          )
                      })
                    : backend.pull(cursor, options),
              }
            }),
        })(test),
      )
    })
  })

  Vitest.live('sync', (test) =>
    Effect.gen(function* () {
      const leaderThreadCtx = yield* LeaderThreadCtx
      const testContext = yield* TestContext

      const eventFactory = testContext.eventFactory

      yield* testContext.pushEncoded(
        eventFactory.todoCreated.next({ id: '1', text: 't1', completed: false }),
        eventFactory.todoCreated.next({ id: '2', text: 't2', completed: false }),
      )

      yield* leaderThreadCtx.syncProcessor.syncState.changes.pipe(
        Stream.takeUntil((_) => _.localHead.global === 2),
        Stream.runDrain,
      )

      const result = (yield* StateSqliteDb.StateSqliteDb).select(tables.todos.asSql().query)
      const syncState = yield* leaderThreadCtx.syncProcessor.syncState.get

      expect(result).toEqual([
        { id: '1', text: 't1', completed: 0, deletedAt: null },
        { id: '2', text: 't2', completed: 0, deletedAt: null },
      ])
      expect(yield* getStateHead(yield* StateSqliteDb.StateSqliteDb)).toEqual(syncState.localHead)

      yield* testContext.mockSyncBackend.pushedEvents.pipe(Stream.take(2), Stream.runDrain)
    }).pipe(withTestCtx()(test)),
  )

  Vitest.live('publishes leader materializer hashes beside pending local events', (test) =>
    Effect.gen(function* () {
      const leaderThreadCtx = yield* LeaderThreadCtx
      const testContext = yield* TestContext

      yield* testContext.mockSyncBackend.disconnect

      const localEvent = LiveStoreEvent.Client.Encoded.make({
        ...LiveStoreEvent.Global.toClientEncoded(
          testContext.eventFactory.todoCreated.next({ id: 'local', text: 'local', completed: false }),
        ),
      })

      yield* leaderThreadCtx.syncProcessor.push([localEvent])

      const downstreamItem = yield* Queue.take(testContext.pullQueue)
      assert(downstreamItem.payload._tag === 'upstream-advance')

      const retainedEvent = (yield* leaderThreadCtx.syncProcessor.syncState.get).pending[0]!
      const publishedEvent = downstreamItem.payload.newEvents[0]!

      expect(retainedEvent).toEqual(publishedEvent)
      expect(downstreamItem.materializerHashes).toEqual([
        expect.objectContaining({ eventNum: retainedEvent.seqNum, hash: expect.objectContaining({ _tag: 'Some' }) }),
      ])
    }).pipe(withTestCtx()(test)),
  )

  // A non-live pull reads the backend page by page. However that pull ends, later local pushes must still apply.
  for (const pullEnd of ['complete', 'fail', 'interrupt'] as const) {
    Vitest.live(`applies local pushes after a paginated non-live pull ends (${pullEnd})`, (test) =>
      Effect.gen(function* () {
        const leaderThreadCtx = yield* LeaderThreadCtx
        const testContext = yield* TestContext
        const pulledPages = pullEnd === 'complete' ? 3 : 1

        yield* leaderThreadCtx.syncProcessor.syncState.changes.pipe(
          Stream.filter((state) => state.localHead.global === pulledPages),
          Stream.take(1),
          Stream.runDrain,
          Effect.timeout('5 seconds'),
        )

        const { localHead } = yield* leaderThreadCtx.syncProcessor.syncState.get
        const nextPair = EventSequenceNumber.Client.nextPair({ seqNum: localHead, isClientOnly: false })
        yield* leaderThreadCtx.syncProcessor.push([
          LiveStoreEvent.Client.Encoded.make({
            ...LiveStoreEvent.Global.toClientEncoded(
              testContext.eventFactory.todoCreated.next({ id: 'local', text: 'local', completed: false }),
            ),
            seqNum: nextPair.seqNum,
            parentSeqNum: nextPair.parentSeqNum,
          }),
        ])
        // After a partial pull the backend is still ahead of the local event, so only a complete pull can push it.
        if (pullEnd === 'complete') {
          yield* testContext.mockSyncBackend.pushedEvents.pipe(Stream.take(1), Stream.runDrain, Effect.timeout(5000))
        }

        const rows = (yield* StateSqliteDb.StateSqliteDb).select<{ id: string }>(tables.todos.asSql().query)
        expect(rows.map((row) => row.id).toSorted()).toEqual([
          ...Array.from({ length: pulledPages }, (_, i) => `backend-${i + 1}`),
          'local',
        ])
        // An interrupted pull is not a sync error, so it must not trigger the configured shutdown.
        expect(yield* Deferred.isDone(testContext.shutdownDeferred)).toBe(false)
      }).pipe(
        withTestCtx({
          syncOptions: { livePull: false, onSyncError: pullEnd === 'fail' ? 'ignore' : 'shutdown' },
          captureShutdown: true,
          mockBackendOptions: { nonLiveChunkSize: 1 },
          seedMockBackend: seedPaginatedBackendTodos,
          ...(pullEnd === 'complete'
            ? {}
            : {
                mockBackendOverride: endPullAfterFirstPage(
                  pullEnd === 'fail'
                    ? Effect.fail(new UnknownError({ cause: new Error('Simulated mid-pagination pull failure') }))
                    : Effect.interrupt,
                ),
              }),
        })(test),
      ),
    )
  }

  // The pull reads ahead of the pages it sent to the mailbox. A failure right after the last page must still report
  // that page's progress, or a blocking initial sync waits for its timeout although the events are already durable.
  Vitest.live('releases a blocking initial sync when the pull fails after its last page', (test) => {
    const startedAt = Date.now()
    const pullFailed = Deferred.makeUnsafe<void>()
    return Effect.gen(function* () {
      expect(Date.now() - startedAt).toBeLessThan(5_000)
      const rows = (yield* StateSqliteDb.StateSqliteDb).select<{ id: string }>(tables.todos.asSql().query)
      expect(rows.map((row) => row.id).toSorted()).toEqual(['backend-1', 'backend-2', 'backend-3'])
    }).pipe(
      withTestCtx({
        syncOptions: {
          livePull: false,
          onSyncError: 'ignore',
          initialSyncOptions: { _tag: 'Blocking', timeout: 10_000 },
        },
        // Hold the page in the mailbox until the pull has failed, so it becomes durable only after the failure.
        testing: {
          syncProcessor: {
            hooks: { upstreamBatchReceived: () => Deferred.await(pullFailed).pipe(Effect.andThen(Effect.sleep(50))) },
          },
        },
        seedMockBackend: seedPaginatedBackendTodos,
        mockBackendOverride: endPullAfterFirstPage(
          Deferred.succeed(pullFailed, undefined).pipe(
            Effect.andThen(
              Effect.fail(new UnknownError({ cause: new Error('Simulated pull failure after the last page') })),
            ),
          ),
        ),
      })(test),
    )
  })

  Vitest.live('provider push defects re-enter the machine and retry', (test) => {
    let shouldDefect = true

    return Effect.gen(function* () {
      const testContext = yield* TestContext

      yield* testContext.pushEncoded(
        testContext.eventFactory.todoCreated.next({ id: 'push-after-defect', text: 'retried', completed: false }),
      )

      const pushed = yield* testContext.mockSyncBackend.pushedEvents.pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.timeout(4000),
      )
      expect(pushed[0]?.args.id).toEqual('push-after-defect')
    }).pipe(
      withTestCtx({
        syncOptions: { livePull: false, onSyncError: 'ignore' },
        mockBackendOverride: (mockBackend) => () =>
          Effect.gen(function* () {
            const syncBackend = yield* mockBackend.makeSyncBackend
            return {
              ...syncBackend,
              push: (batch) => {
                if (shouldDefect === true) {
                  shouldDefect = false
                  return Effect.die(new Error('Simulated provider push defect'))
                }
                return syncBackend.push(batch)
              },
            }
          }),
      })(test),
    )
  })

  Vitest.live('provider push defects follow the configured shutdown path', (test) =>
    Effect.gen(function* () {
      const testContext = yield* TestContext

      yield* testContext.pushEncoded(
        testContext.eventFactory.todoCreated.next({ id: 'push-defect', text: 'defect', completed: false }),
      )

      const shutdownError = yield* Deferred.await(testContext.shutdownDeferred).pipe(Effect.flip, Effect.timeout(3000))
      expect(shutdownError._tag).toEqual('UnknownError')
    }).pipe(
      withTestCtx({
        syncOptions: { livePull: false, onSyncError: 'shutdown' },
        captureShutdown: true,
        mockBackendOverride: (mockBackend) => () =>
          Effect.gen(function* () {
            const syncBackend = yield* mockBackend.makeSyncBackend
            return {
              ...syncBackend,
              push: () => Effect.die(new Error('Simulated provider push defect')),
            }
          }),
      })(test),
    ),
  )

  Vitest.live('provider pull defects follow the configured shutdown path', (test) =>
    Effect.gen(function* () {
      const testContext = yield* TestContext

      const shutdownError = yield* Deferred.await(testContext.shutdownDeferred).pipe(Effect.flip, Effect.timeout(3000))
      expect(shutdownError._tag).toEqual('UnknownError')
    }).pipe(
      withTestCtx({
        syncOptions: { livePull: false, onSyncError: 'shutdown' },
        captureShutdown: true,
        mockBackendOverride: (mockBackend) => () =>
          Effect.gen(function* () {
            const syncBackend = yield* mockBackend.makeSyncBackend
            return {
              ...syncBackend,
              pull: () => Stream.fromEffect(Effect.die(new Error('Simulated provider pull defect'))),
            }
          }),
      })(test),
    ),
  )

  Vitest.live('local push old-gen items fail promptly with StaleRebaseGenerationError', (test) =>
    Effect.gen(function* () {
      const leaderThreadCtx = yield* LeaderThreadCtx
      const testContext = yield* TestContext

      const syncStateBefore = yield* leaderThreadCtx.syncProcessor.syncState.get

      // Create an event with a stale rebase generation to mimic a client that cached an outdated head.
      const baseEvent = testContext.eventFactory.todoCreated.next({
        id: 'local-old-gen',
        text: 'y',
        completed: false,
      })

      const staleSeq = EventSequenceNumber.Client.Composite.make({
        global: (syncStateBefore.localHead.global + 1) as any,
        client: EventSequenceNumber.Client.DEFAULT,
        rebaseGeneration: syncStateBefore.localHead.rebaseGeneration - 1,
      })

      const staleParent = EventSequenceNumber.Client.Composite.make({
        ...syncStateBefore.localHead,
        rebaseGeneration: syncStateBefore.localHead.rebaseGeneration - 1,
      })

      // push waits on the deferred, so we observe the rejection path.
      const staleEvent = LiveStoreEvent.Client.Encoded.make({
        ...LiveStoreEvent.Global.toClientEncoded(baseEvent),
        seqNum: staleSeq,
        parentSeqNum: staleParent,
      })

      const error = yield* leaderThreadCtx.syncProcessor.push([staleEvent]).pipe(Effect.flip)

      expect(error._tag).toBe('StaleRebaseGenerationError')
      assert(error instanceof StaleRebaseGenerationError)

      expect(error.currentRebaseGeneration).toBe(syncStateBefore.localHead.rebaseGeneration)
      expect(error.providedRebaseGeneration).toBe(staleSeq.rebaseGeneration)
    }).pipe(withTestCtx()(test)),
  )

  // TODO property based testing to test following cases:
  // push first, then pull + latency in between (need to adjust the backend id accordingly)
  // pull first, then push + latency in between

  // In this test we're simulating a client leader that is behind the backend
  Vitest.live('invalid push', (test) =>
    Effect.gen(function* () {
      const leaderThreadCtx = yield* LeaderThreadCtx
      const testContext = yield* TestContext

      const eventFactory = testContext.eventFactory
      const backendFactory = makeEventFactory({
        client: EventFactory.clientIdentity('mock-backend', 'static-session-id'),
      })

      yield* testContext.mockSyncBackend.disconnect

      yield* testContext.mockSyncBackend.advance(
        backendFactory.todoCreated.next({ id: '1', text: 't1', completed: false }),
      )

      yield* testContext.pushEncoded(eventFactory.todoCreated.next({ id: '2', text: 't2', completed: false }))

      yield* Effect.sleep(20).pipe(Effect.withSpan('@livestore/common-tests:sync:sleep'))

      const result = (yield* StateSqliteDb.StateSqliteDb).select(tables.todos.asSql().query)
      expect(result).toEqual([{ id: '2', text: 't2', completed: 0, deletedAt: null }])

      // This will cause a rebase given mismatch: local insert(id: '2') vs remote insert(id: '1')
      yield* testContext.mockSyncBackend.connect

      yield* testContext.mockSyncBackend.pushedEvents.pipe(Stream.take(1), Stream.runDrain)

      const rebasedResult = (yield* StateSqliteDb.StateSqliteDb).select(tables.todos.asSql().query)
      expect(rebasedResult).toEqual([
        { id: '1', text: 't1', completed: 0, deletedAt: null },
        { id: '2', text: 't2', completed: 0, deletedAt: null },
      ])

      const syncState = yield* leaderThreadCtx.syncProcessor.syncState.get
      expect(yield* getStateHead(yield* StateSqliteDb.StateSqliteDb)).toEqual(syncState.localHead)

      const queueResults = yield* Queue.clear(testContext.pullQueue)
      expect(queueResults[0]!.payload._tag).toEqual('upstream-advance')
      expect(queueResults[1]!.payload._tag).toEqual('upstream-rebase')
    }).pipe(withTestCtx()(test)),
  )

  // The backend confirms events without their local rebase generation. A pending event that the leader rebased
  // before the backend accepted it must still be confirmed, even though the persisted state head keeps the local
  // generation (e2 with generation 1) while the backend reports e2 (generation 0).
  Vitest.live('confirms a pending event that was rebased before the backend accepted it', (test) =>
    Effect.gen(function* () {
      const leaderThreadCtx = yield* LeaderThreadCtx
      const testContext = yield* TestContext
      const backendFactory = makeEventFactory({
        client: EventFactory.clientIdentity('mock-backend', 'static-session-id'),
      })

      // Commit a local event at e1 while the leader cannot see the remote e1 yet.
      yield* testContext.mockSyncBackend.disconnect
      yield* testContext.mockSyncBackend.advance(
        backendFactory.todoCreated.next({ id: 'remote', text: 'remote', completed: false }),
      )
      yield* testContext.pushEncoded(
        testContext.eventFactory.todoCreated.next({ id: 'local', text: 'local', completed: false }),
      )

      // Reconnecting rebases the local event onto the remote e1 (as e2, generation 1). It is then pushed and the
      // backend confirms it as e2.
      yield* testContext.mockSyncBackend.connect
      const confirmedState = yield* leaderThreadCtx.syncProcessor.syncState.changes.pipe(
        Stream.filter((state) => state.upstreamHead.global === 2 && state.pending.length === 0),
        Stream.runHead,
        Effect.timeout(3000),
      )

      assert(confirmedState._tag === 'Some')
      expect(yield* Deferred.isDone(testContext.shutdownDeferred)).toBe(false)

      const dbState = yield* StateSqliteDb.StateSqliteDb
      const stateHead = yield* getStateHead(dbState)
      expect({ global: stateHead.global, client: stateHead.client }).toEqual({ global: 2, client: 0 })
      expect(stateHead.rebaseGeneration).toBe(1)
      expect(
        (yield* EventlogSqliteDb.EventlogSqliteDb)
          .select(SystemTables.eventlogMetaTable)
          .map(({ seqNumGlobal, seqNumRebaseGeneration, name }) => ({ seqNumGlobal, seqNumRebaseGeneration, name })),
      ).toEqual([
        { seqNumGlobal: 1, seqNumRebaseGeneration: 0, name: 'todoCreated' },
        { seqNumGlobal: 2, seqNumRebaseGeneration: 1, name: 'todoCreated' },
      ])
      expect(
        dbState
          .select<{ id: string }>(tables.todos.asSql().query)
          .map(({ id }) => id)
          .toSorted(),
      ).toEqual(['local', 'remote'])
      // Confirmation prunes the journal although the confirmed key keeps its local rebase generation.
      expect(dbState.select(SystemTables.materializationJournalMetaTable)).toEqual([])
    }).pipe(withTestCtx({ syncOptions: { onSyncError: 'shutdown' }, captureShutdown: true })(test)),
  )

  // A client-only event in front of the pending chain must not shift where the leader sees the divergence. Otherwise
  // the leader rolls back an event the backend already accepted and applies and pushes it a second time.
  Vitest.live('applies an accepted event once when a client-only event is pending in front of it', (test) =>
    Effect.gen(function* () {
      const leaderThreadCtx = yield* LeaderThreadCtx
      const testContext = yield* TestContext

      yield* testContext.mockSyncBackend.disconnect

      const clientOnlyPair = EventSequenceNumber.Client.nextPair({
        seqNum: EventSequenceNumber.Client.ROOT,
        isClientOnly: true,
      })
      const clientOnlyEvent = LiveStoreEvent.Client.Encoded.make({
        name: 'app_configSet',
        args: { id: 'static-session-id', value: { theme: 'dark' } },
        seqNum: clientOnlyPair.seqNum,
        parentSeqNum: clientOnlyPair.parentSeqNum,
        clientId: leaderThreadCtx.clientId,
        sessionId: 'static-session-id',
      })
      const accepted = testContext.eventFactory.todoCreated.next({ id: 'accepted', text: 'a', completed: false })
      const divergent = testContext.eventFactory.todoCreated.next({ id: 'divergent', text: 'b', completed: false })
      yield* leaderThreadCtx.syncProcessor.push([clientOnlyEvent])
      yield* testContext.pushEncoded(accepted, divergent)

      const remoteFactory = makeEventFactory({
        client: EventFactory.clientIdentity('other-client', 'static-session-id'),
      })
      remoteFactory.todoCreated.advanceTo(2, 1)
      const remote = remoteFactory.todoCreated.next({ id: 'remote', text: 'x', completed: false })
      yield* testContext.mockSyncBackend.advance(accepted, remote)

      yield* testContext.mockSyncBackend.connect
      const [firstPushed] = yield* testContext.mockSyncBackend.pushedEvents.pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.timeout(3000),
      )

      expect({ seqNum: firstPushed?.seqNum, args: firstPushed?.args }).toEqual({ seqNum: 3, args: divergent.args })
      expect(yield* Deferred.isDone(testContext.shutdownDeferred)).toBe(false)
      expect(
        (yield* StateSqliteDb.StateSqliteDb)
          .select<{ id: string }>(tables.todos.asSql().query)
          .map(({ id }) => id)
          .toSorted(),
      ).toEqual(['accepted', 'divergent', 'remote'])
    }).pipe(withTestCtx({ syncOptions: { onSyncError: 'shutdown' }, captureShutdown: true })(test)),
  )

  Vitest.live('many local pushes', (test) =>
    Effect.gen(function* () {
      const leaderThreadCtx = yield* LeaderThreadCtx
      const testContext = yield* TestContext
      const eventFactory = testContext.eventFactory

      const numberOfPushes = 100

      yield* Effect.forEach(
        Array.from({ length: numberOfPushes }, (_, i) => i),
        (i) =>
          testContext.pushEncoded(
            eventFactory.todoCreated.next({ id: `local-push-${i}`, text: `local-push-${i}`, completed: false }),
          ),
        { concurrency: 'unbounded' },
      ).pipe(Effect.withSpan(`@livestore/common-tests:sync:events(${numberOfPushes})`))

      yield* leaderThreadCtx.syncProcessor.syncState.changes.pipe(
        Stream.takeUntil((_) => _.localHead.global === numberOfPushes),
        Stream.runDrain,
      )

      const result = (yield* StateSqliteDb.StateSqliteDb).select(tables.todos.asSql().query)
      expect(result.length).toEqual(numberOfPushes)

      const queueResults = yield* Queue.clear(testContext.pullQueue)
      expect(queueResults.every((result) => result.payload._tag === 'upstream-advance')).toBe(true)
    }).pipe(withTestCtx()(test)),
  )

  // Duplicate local push events could e.g. caused by multiple client sessions
  Vitest.live('handles duplicate local push events', (test) =>
    Effect.gen(function* () {
      const testContext = yield* TestContext
      const eventFactory = testContext.eventFactory

      for (let i = 0; i < 10; i++) {
        const event = eventFactory.todoCreated.next({ id: `session_1_${i}`, text: '', completed: false })
        yield* testContext.pushEncoded(event).pipe(Effect.repeat({ times: 1 }), Effect.ignore)
      }

      yield* testContext.mockSyncBackend.pushedEvents.pipe(Stream.take(10), Stream.runDrain)
    }).pipe(
      withTestCtx({
        testing: { syncProcessor: { delays: { localPushProcessing: Effect.sleep(10) } } },
        params: { localPushBatchSize: 2 },
      })(test),
    ),
  )

  /**
   * Session A pushes e1…e6 through the public `push` API while session B (same
   * client, different session) wakes with stale state and enqueues [e2, e7, e8]. The leader should
   * reject the batch with `LeaderAheadError`, forcing session B to rebase locally.
   */
  Vitest.live('leader push API rejects stale batch from secondary session', (test) =>
    Effect.gen(function* () {
      const testContext = yield* TestContext

      const sessionAFactory = makeEventFactory({
        client: EventFactory.clientIdentity('client-shared', 'session-A'),
        startSeq: 1,
        initialParent: 'root',
      })

      const sessionBFactory = makeEventFactory({
        client: EventFactory.clientIdentity('client-shared', 'session-B'),
        startSeq: 2,
        initialParent: 1,
      })

      const sessionAEvents = [
        sessionAFactory.todoCreated.next({ id: 'A-1', text: 'A-1', completed: false }),
        sessionAFactory.todoCreated.next({ id: 'A-2', text: 'A-2', completed: false }),
        sessionAFactory.todoCreated.next({ id: 'A-3', text: 'A-3', completed: false }),
        sessionAFactory.todoCreated.next({ id: 'A-4', text: 'A-4', completed: false }),
        sessionAFactory.todoCreated.next({ id: 'A-5', text: 'A-5', completed: false }),
        sessionAFactory.todoCreated.next({ id: 'A-6', text: 'A-6', completed: false }),
      ]

      // Session A floods the leader with six optimistic events (e1…e6)
      yield* testContext.pushEncoded(...sessionAEvents)

      const staleEventB = sessionBFactory.todoCreated.next({ id: 'B-stale', text: 'B-stale', completed: false })
      sessionBFactory.todoCreated.advanceTo(7, 6) // Make sure we rebase to e7
      const followUpB1 = sessionBFactory.todoCreated.next({ id: 'B-follow-7', text: 'B-follow-7', completed: false })
      const followUpB2 = sessionBFactory.todoCreated.next({ id: 'B-follow-8', text: 'B-follow-8', completed: false })

      // Session B resumes with a stale pending mutation followed by two fresh events
      const pushResult = yield* testContext
        .pushEncoded(staleEventB, followUpB1, followUpB2)
        .pipe(Effect.result, Effect.timeout(Duration.seconds(5)))

      expect(Result.isFailure(pushResult)).toBe(true)
      if (Result.isSuccess(pushResult) === true) {
        return
      }

      const error = pushResult.failure
      expect(error._tag).toBe('LeaderAheadError')
      if (error._tag !== 'LeaderAheadError') {
        return
      }

      expect(EventSequenceNumber.Client.toString(error.minimumExpectedNum)).toBe('e6')
      expect(EventSequenceNumber.Client.toString(error.providedNum)).toBe('e2')
    }).pipe(withTestCtx()(test)),
  )

  Vitest.live('leader push API rejects a batch that skips its pending prefix', (test) =>
    Effect.gen(function* () {
      const testContext = yield* TestContext
      const skippedPrefixFactory = makeEventFactory({
        client: EventFactory.clientIdentity('client-skipped-prefix', 'session-skipped-prefix'),
        startSeq: 2,
        initialParent: 1,
      })

      const eventAfterMissingPrefix = skippedPrefixFactory.todoCreated.next({
        id: 'after-missing-prefix',
        text: 'after-missing-prefix',
        completed: false,
      })
      const result = yield* testContext.pushEncoded(eventAfterMissingPrefix).pipe(Effect.result)

      expect(Result.isFailure(result)).toBe(true)
      if (Result.isSuccess(result) === true) return

      expect(result.failure).toBeInstanceOf(NonContiguousBatchError)
      expect(result.failure._tag).toBe('NonContiguousBatchError')
      if (result.failure._tag !== 'NonContiguousBatchError') return

      expect(EventSequenceNumber.Client.toString(result.failure.expectedSeqNum)).toBe('e1')
      expect(EventSequenceNumber.Client.toString(result.failure.providedSeqNum)).toBe('e2')
      expect(result.failure.violationIndex).toBe(0)
    }).pipe(withTestCtx()(test)),
  )

  Vitest.live('releases rejected queue reservations before admitting a rebased session retry', (test) => {
    const localProcessingStarted = Deferred.makeUnsafe<void>()
    const allowLocalProcessing = Deferred.makeUnsafe<void>()
    const localPushAdmitted = Deferred.makeUnsafe<void>()

    return Effect.gen(function* () {
      const leaderThreadCtx = yield* LeaderThreadCtx
      const testContext = yield* TestContext
      const queuedFactory = makeEventFactory({
        client: EventFactory.clientIdentity('shared-client', 'queued-session'),
        startSeq: 1,
        initialParent: 'root',
      })
      const backendFactory = makeEventFactory({
        client: EventFactory.clientIdentity('remote-client', 'remote-session'),
        startSeq: 1,
        initialParent: 'root',
      })

      yield* Deferred.await(localProcessingStarted)

      const queuedPush = yield* testContext
        .pushEncoded(
          ...Array.from({ length: 6 }, (_, index) =>
            queuedFactory.todoCreated.next({ id: `queued-${index}`, text: `queued-${index}`, completed: false }),
          ),
        )
        .pipe(Effect.result, Effect.forkChild)
      yield* Deferred.await(localPushAdmitted)

      // Advance the authoritative head while e1…e6 are reserved but not yet processed.
      yield* testContext.mockSyncBackend.advance(
        backendFactory.todoCreated.next({ id: 'remote-1', text: 'remote-1', completed: false }),
      )
      yield* leaderThreadCtx.syncProcessor.syncState.changes.pipe(
        Stream.filter((state) => state.upstreamHead.global === 1),
        Stream.runFirstUnsafe,
      )

      yield* Deferred.succeed(allowLocalProcessing, undefined)
      const queuedResult = yield* Fiber.join(queuedPush)
      expect(Result.isFailure(queuedResult)).toBe(true)

      const retryBase = backendFactory.todoCreated.next({ id: 'retry-2', text: 'retry-2', completed: false })
      const retryPair = EventSequenceNumber.Client.nextPair({
        seqNum: EventSequenceNumber.Client.fromString('e1r1'),
        isClientOnly: false,
        rebaseGeneration: 1,
      })
      const rebasedRetry = LiveStoreEvent.Client.Encoded.make({
        ...LiveStoreEvent.Global.toClientEncoded(retryBase),
        ...retryPair,
        clientId: 'shared-client',
        sessionId: 'retry-session',
      })

      yield* leaderThreadCtx.syncProcessor.push([rebasedRetry])
      yield* testContext.mockSyncBackend.pushedEvents.pipe(Stream.take(1), Stream.runDrain, Effect.timeout(5000))
    }).pipe(
      withTestCtx({
        mockBackendOptions: { startConnected: true },
        testing: {
          syncProcessor: {
            delays: {
              localPushProcessing: Effect.gen(function* () {
                yield* Deferred.succeed(localProcessingStarted, undefined)
                yield* Deferred.await(allowLocalProcessing)
              }),
            },
            hooks: {
              localPushAdmitted: () => Deferred.succeed(localPushAdmitted, undefined),
            },
          },
        },
      })(test),
    )
  })

  // TODO tests for
  // - aborting local pushes
  // - processHead works properly

  Vitest.live('simulate ServerAheadError push error', (test) =>
    Effect.gen(function* () {
      const testContext = yield* TestContext
      const eventFactory = testContext.eventFactory
      const backendFactory = makeEventFactory({
        client: EventFactory.clientIdentity('mock-backend', 'static-session-id'),
      })

      // Cause the next push to fail with ServerAheadError so the pushing fiber parks (Effect.never)
      yield* testContext.mockSyncBackend.failNextPushes(
        1,
        () =>
          new ServerAheadError({
            minimumExpectedNum: EventSequenceNumber.Global.make(2),
            providedNum: EventSequenceNumber.Global.make(1),
          }),
      )

      // Enqueue one local event which will attempt a push and hit the simulated error
      yield* testContext.pushEncoded(eventFactory.todoCreated.next({ id: 'stall', text: 'stall', completed: false }))

      // Waiting a bit to make sure we've already attempted to push to the backend
      // TODO replace this sleep with a an API that allows us to wait until the push was processed by the sync backend
      yield* Effect.sleep(50)

      // Sync protocol requires that the sync backend emits a new pull chunk alongside the ServerAheadError
      yield* testContext.mockSyncBackend.advance(
        backendFactory.todoCreated.next({ id: '1', text: 't1', completed: false }),
      )

      yield* testContext.mockSyncBackend.pushedEvents.pipe(Stream.take(1), Stream.runDrain, Effect.timeout(5000))
    }).pipe(withTestCtx()(test)),
  )

  // - test for filtering out local push queue items with an older rebase generation
  //   this can happen in a scenario like this
  //   1) local push events are queued (rebase generation 0) + queue is not yet processed (probably requires delay to simulate)
  //   2) pulling from backend -> causes rebase (rebase generation 1)
  //   3) new local push events are queued (rebase generation 1)
  //   4) queue is processed -> old local push events should be filtered out because they have an older rebase generation

  Vitest.live('accepts rebased client events when generation increases', (test) =>
    Effect.gen(function* () {
      const leaderThreadCtx = yield* LeaderThreadCtx

      const syncStateBefore = yield* leaderThreadCtx.syncProcessor.syncState.get
      const nextPair = EventSequenceNumber.Client.nextPair({
        seqNum: syncStateBefore.localHead,
        isClientOnly: true,
        rebaseGeneration: syncStateBefore.localHead.rebaseGeneration + 1,
      })

      const rebasedClientEvent = LiveStoreEvent.Client.Encoded.make({
        name: 'app_configSet',
        args: { id: 'session-a', value: { theme: 'dark' } },
        seqNum: nextPair.seqNum,
        parentSeqNum: nextPair.parentSeqNum,
        clientId: leaderThreadCtx.clientId,
        sessionId: 'session-a',
      })

      yield* leaderThreadCtx.syncProcessor.push([rebasedClientEvent])

      const pendingStateOption = yield* leaderThreadCtx.syncProcessor.syncState.changes.pipe(
        Stream.filter((state) => state.pending.some((event) => event.name === 'app_configSet')),
        Stream.take(1),
        Stream.runHead,
        Effect.timeout('1 seconds'),
      )

      expect(pendingStateOption._tag).toBe('Some')
      if (pendingStateOption._tag !== 'Some') {
        return
      }

      expect(pendingStateOption.value.pending.some((event) => event.name === 'app_configSet')).toBe(true)
    }).pipe(withTestCtx()(test)),
  )

  // Regression test for push fiber stalling when livePull=false and backend push errors occur
  Vitest.live('recovers from backend push errors without live pull', (test) =>
    Effect.gen(function* () {
      const leaderThreadCtx = yield* LeaderThreadCtx
      const testContext = yield* TestContext
      const eventFactory = testContext.eventFactory

      // Make next few pushes fail at the mock backend level
      yield* testContext.mockSyncBackend.failNextPushes(2)

      // Push a few local events; initial push attempts will fail
      yield* testContext.pushEncoded(
        eventFactory.todoCreated.next({ id: 'p1', text: 'a', completed: false }),
        eventFactory.todoCreated.next({ id: 'p2', text: 'b', completed: false }),
        eventFactory.todoCreated.next({ id: 'p3', text: 'c', completed: false }),
        eventFactory.todoCreated.next({ id: 'p4', text: 'd', completed: false }),
      )

      // Expect all 4 to eventually be pushed to the backend (with timeout to catch stalls)
      yield* testContext.mockSyncBackend.pushedEvents.pipe(Stream.take(4), Stream.runDrain, Effect.timeout(7000))

      // Verify they have been materialized locally as well
      const result = (yield* StateSqliteDb.StateSqliteDb).select(tables.todos.asSql().query)
      expect(result.length).toEqual(4)
    }).pipe(
      withTestCtx({ params: { backendPushBatchSize: 2 }, syncOptions: { livePull: false, onSyncError: 'ignore' } })(
        test,
      ),
    ),
  )

  // Should escalate and shutdown on BackendIdMismatchError when onBackendIdMismatch='shutdown' (legacy behavior)
  Vitest.live('shutdowns on BackendIdMismatchError push', (test) =>
    Effect.gen(function* () {
      const testContext = yield* TestContext
      const eventFactory = testContext.eventFactory

      // Fail the next push due to backend id mismatch
      yield* testContext.mockSyncBackend.failNextPushes(1, () =>
        Effect.fail(new BackendIdMismatchError({ expected: 'a', received: 'b' })),
      )

      // Trigger a local push
      yield* testContext.pushEncoded(eventFactory.todoCreated.next({ id: 'mismatch', text: 'x', completed: false }))

      // Expect a shutdown message to be sent with BackendIdMismatchError
      const shutdownMsg = yield* Deferred.await(testContext.shutdownDeferred).pipe(Effect.flip, Effect.timeout(3000))

      expect(shutdownMsg._tag).toEqual('BackendIdMismatchError')
    }).pipe(
      withTestCtx({
        syncOptions: { onBackendIdMismatch: 'shutdown', livePull: false },
        captureShutdown: true,
      })(test),
    ),
  )

  // Tests for onBackendIdMismatch option

  // Should clear databases and shutdown with IntentionalShutdownCause when onBackendIdMismatch='reset'
  Vitest.live('clears databases on BackendIdMismatchError push with reset', (test) =>
    Effect.gen(function* () {
      const testContext = yield* TestContext
      const leaderThreadCtx = yield* LeaderThreadCtx
      const eventFactory = testContext.eventFactory

      // First create some data
      yield* testContext.pushEncoded(eventFactory.todoCreated.next({ id: '1', text: 't1', completed: false }))

      // Wait for local processing and backend sync to complete before arming the next push failure.
      yield* leaderThreadCtx.syncProcessor.syncState.changes.pipe(
        Stream.takeUntil((_) => _.localHead.global === 1),
        Stream.runDrain,
      )
      yield* testContext.mockSyncBackend.pushedEvents.pipe(Stream.take(1), Stream.runDrain, Effect.timeout(3000))

      // Verify data exists in eventlog before the error
      const beforeRows = (yield* EventlogSqliteDb.EventlogSqliteDb).select<{ name: string }>(
        `SELECT name FROM eventlog`,
      )
      expect(beforeRows.length).toBeGreaterThan(0)

      // Fail the next push due to backend id mismatch
      yield* testContext.mockSyncBackend.failNextPushes(1, () =>
        Effect.fail(new BackendIdMismatchError({ expected: 'new-id', received: 'old-id' })),
      )

      // Trigger another push that will fail
      yield* testContext.pushEncoded(eventFactory.todoCreated.next({ id: '2', text: 't2', completed: false }))

      // Expect a shutdown message with IntentionalShutdownCause and reason 'backend-id-mismatch'
      const shutdownMsg = yield* Deferred.await(testContext.shutdownDeferred).pipe(Effect.flip, Effect.timeout(3000))

      expect(shutdownMsg._tag).toEqual('IntentionalShutdownCause')
      expect((shutdownMsg as IntentionalShutdownCause).reason).toEqual('backend-id-mismatch')

      // Verify databases were cleared
      const dbEventlog = yield* EventlogSqliteDb.EventlogSqliteDb
      const afterEventlogRows = dbEventlog.select<{ name: string }>(`SELECT name FROM eventlog`)
      expect(afterEventlogRows.length).toBe(0)

      const afterSyncStatusRows = dbEventlog.select<{ head: number }>(`SELECT head FROM __livestore_sync_status`)
      expect(afterSyncStatusRows.length).toBe(0)
    }).pipe(
      withTestCtx({ syncOptions: { onBackendIdMismatch: 'reset', livePull: false }, captureShutdown: true })(test),
    ),
  )

  // Should shutdown without clearing databases when onBackendIdMismatch='shutdown'
  Vitest.live('shutdowns without clearing on BackendIdMismatchError push with shutdown', (test) =>
    Effect.gen(function* () {
      const testContext = yield* TestContext
      const leaderThreadCtx = yield* LeaderThreadCtx
      const eventFactory = testContext.eventFactory

      // First create some data
      yield* testContext.pushEncoded(eventFactory.todoCreated.next({ id: '1', text: 't1', completed: false }))

      // Wait for sync to complete
      yield* leaderThreadCtx.syncProcessor.syncState.changes.pipe(
        Stream.takeUntil((_) => _.localHead.global === 1),
        Stream.runDrain,
      )

      // Verify data exists
      const beforeRows = (yield* EventlogSqliteDb.EventlogSqliteDb).select<{ name: string }>(
        `SELECT name FROM eventlog`,
      )
      expect(beforeRows.length).toBeGreaterThan(0)

      // Fail the next push due to backend id mismatch
      yield* testContext.mockSyncBackend.failNextPushes(1, () =>
        Effect.fail(new BackendIdMismatchError({ expected: 'new-id', received: 'old-id' })),
      )

      // Trigger another push that will fail
      yield* testContext.pushEncoded(eventFactory.todoCreated.next({ id: '2', text: 't2', completed: false }))

      // Expect a shutdown message with BackendIdMismatchError (not IntentionalShutdownCause)
      const shutdownMsg = yield* Deferred.await(testContext.shutdownDeferred).pipe(Effect.flip, Effect.timeout(3000))

      expect(shutdownMsg._tag).toEqual('BackendIdMismatchError')

      // Verify databases were NOT cleared
      const afterRows = (yield* EventlogSqliteDb.EventlogSqliteDb).select<{ name: string }>(`SELECT name FROM eventlog`)
      expect(afterRows.length).toBeGreaterThan(0)
    }).pipe(
      withTestCtx({ syncOptions: { onBackendIdMismatch: 'shutdown', livePull: false }, captureShutdown: true })(test),
    ),
  )

  // Should ignore BackendIdMismatchError and continue when onBackendIdMismatch='ignore'
  Vitest.live('ignores BackendIdMismatchError push when ignore', (test) =>
    Effect.gen(function* () {
      const testContext = yield* TestContext
      const leaderThreadCtx = yield* LeaderThreadCtx
      const eventFactory = testContext.eventFactory

      // First create some data
      yield* testContext.pushEncoded(eventFactory.todoCreated.next({ id: '1', text: 't1', completed: false }))

      // Wait for sync to complete
      yield* leaderThreadCtx.syncProcessor.syncState.changes.pipe(
        Stream.takeUntil((_) => _.localHead.global === 1),
        Stream.runDrain,
      )

      // Fail the next push due to backend id mismatch
      yield* testContext.mockSyncBackend.failNextPushes(1, () =>
        Effect.fail(new BackendIdMismatchError({ expected: 'new-id', received: 'old-id' })),
      )

      // Trigger another push that will fail
      yield* testContext.pushEncoded(eventFactory.todoCreated.next({ id: '2', text: 't2', completed: false }))

      // Give some time for the error to be processed
      yield* Effect.sleep(Duration.millis(500))

      // Verify data still exists (not cleared)
      const afterRows = (yield* EventlogSqliteDb.EventlogSqliteDb).select<{ name: string }>(`SELECT name FROM eventlog`)
      expect(afterRows.length).toBeGreaterThan(0)

      // Verify no shutdown happened (deferred should still be pending)
      // We use race with a small timeout to check if deferred is still pending
      const result = yield* Effect.race(
        Deferred.await(testContext.shutdownDeferred).pipe(
          Effect.flip,
          Effect.map(() => 'shutdown' as const),
        ),
        Effect.sleep(Duration.millis(100)).pipe(Effect.map(() => 'no-shutdown' as const)),
      )

      expect(result).toEqual('no-shutdown')
    }).pipe(
      withTestCtx({ syncOptions: { onBackendIdMismatch: 'ignore', livePull: false }, captureShutdown: true })(test),
    ),
  )

  // NOTE: Pull path test is skipped because the MockSyncBackend's failNextPulls works on the
  // initial pull, not on live pulls after advance. The core functionality for handling
  // BackendIdMismatchError is shared with the push path via maybeShutdownOnError.
  // The real pull scenario is tested in integration tests with actual sync providers.
  Vitest.live.skip('clears databases on BackendIdMismatchError pull with reset', (test) =>
    Effect.gen(function* () {
      // This test would require more complex mocking of the pull stream to inject errors
      // during live pulls. For now, we rely on push tests and integration tests.
    }).pipe(
      withTestCtx({ syncOptions: { onBackendIdMismatch: 'reset', livePull: true }, captureShutdown: true })(test),
    ),
  )
})

type LeaderEventFactory = ReturnType<typeof makeEventFactory>

class TestContext extends Context.Service<
  TestContext,
  {
    mockSyncBackend: MockSyncBackend
    shutdownDeferred: Deferred.Deferred<void, typeof Shutdown.All.Type>
    pullQueue: Queue.Queue<typeof ClientSessionLeaderThreadProxy.PullItem.Type>
    eventFactory: LeaderEventFactory
    /** Equivalent to the ClientSessionSyncProcessor calling `.push` on the LeaderThreadCtx */
    pushEncoded: (
      ...events: ReadonlyArray<LiveStoreEvent.Global.Encoded>
    ) => Effect.Effect<void, RejectedPushError, Scope.Scope | LeaderThreadCtx>
  }
>()('TestContext') {}

const LeaderThreadCtxLive = ({
  syncProcessor,
  params,
  syncOptions,
  captureShutdown,
  mockBackendOptions,
  seedMockBackend,
  mockBackendOverride,
}: {
  syncProcessor?: NonNullable<MakeLeaderThreadLayerParams['testing']>['syncProcessor']
  params?: MakeLeaderThreadLayerParams['params']
  /** Optional overrides for sync options (e.g. custom backend, livePull flag) */
  syncOptions?: Partial<SyncOptions>
  captureShutdown?: boolean
  mockBackendOptions?: MockSyncBackendOptions
  seedMockBackend?: (mockBackend: MockSyncBackend) => Effect.Effect<void>
  mockBackendOverride?: (mock: MockSyncBackend) => SyncBackend.SyncBackendConstructor
}) =>
  Effect.gen(function* () {
    const mockSyncBackend = yield* makeMockSyncBackend(mockBackendOptions)

    if (seedMockBackend !== undefined) {
      yield* seedMockBackend(mockSyncBackend)
    }

    const sqlite3 = yield* Effect.promise(() => loadSqlite3Wasm()).pipe(
      Effect.withSpan('@livestore/sqlite-wasm:loadSqlite3Wasm'),
    )

    const makeSqliteDb = yield* sqliteDbFactory({ sqlite3 })

    const shutdownProxy =
      captureShutdown === true ? yield* WebChannel.queueChannelProxy({ schema: Shutdown.All }) : undefined

    const dbState = yield* makeSqliteDb({ _tag: 'in-memory' })
    const dbEventlog = yield* makeSqliteDb({ _tag: 'in-memory' })
    const sqliteServicesLayer = makeSqliteServicesLayer({ dbState, dbEventlog })
    const leaderContextLayer = makeLeaderThreadLayer({
      schema,
      storeId: 'test',
      clientId: 'test',
      syncPayloadEncoded: undefined,
      syncPayloadSchema: undefined,
      makeSqliteDb,
      syncOptions: {
        backend:
          mockBackendOverride?.(mockSyncBackend) ?? syncOptions?.backend ?? (() => mockSyncBackend.makeSyncBackend),
        ...omitUndefineds({
          livePull: syncOptions?.livePull,
          onSyncError: syncOptions?.onSyncError,
          onBackendIdMismatch: syncOptions?.onBackendIdMismatch,
          initialSyncOptions: syncOptions?.initialSyncOptions,
        }),
      },
      devtoolsOptions: { enabled: false },
      shutdownChannel: shutdownProxy?.webChannel ?? (yield* WebChannel.noopChannel<any, any>()),
      testing: {
        ...omitUndefineds({ syncProcessor }),
      },
      ...omitUndefineds({ params }),
    }).pipe(Layer.provide(Layer.mergeAll(sqliteServicesLayer, FetchHttpClient.layer)))

    const runtimeLayer = Layer.mergeAll(leaderContextLayer, sqliteServicesLayer)

    const testContextLayer = Effect.gen(function* () {
      const leaderThreadCtx = yield* LeaderThreadCtx

      const eventFactory = makeEventFactory({
        client: EventFactory.clientIdentity(leaderThreadCtx.clientId, 'static-session-id'),
      })

      const toEncoded = (event: LiveStoreEvent.Global.Encoded) =>
        LiveStoreEvent.Client.Encoded.make({
          ...LiveStoreEvent.Global.toClientEncoded(event),
        })

      const pushEncoded = (...events: ReadonlyArray<LiveStoreEvent.Global.Encoded>) =>
        leaderThreadCtx.syncProcessor.push(events.map((event) => toEncoded(event)))

      const pullQueue = yield* leaderThreadCtx.syncProcessor.pullQueue({
        cursor: EventSequenceNumber.Client.ROOT,
      })

      const shutdownDeferred = yield* Deferred.make<void, typeof Shutdown.All.Type>()

      if (shutdownProxy !== undefined) {
        yield* Queue.take(shutdownProxy.sendQueue).pipe(
          Effect.flip,
          Effect.exit,
          Effect.flatMap((exit) => Deferred.done(shutdownDeferred, exit)),
          Effect.forkScoped,
        )
      }

      return Layer.succeed(
        TestContext,
        TestContext.of({
          mockSyncBackend,
          shutdownDeferred,
          pullQueue,
          eventFactory,
          pushEncoded,
        }),
      )
    }).pipe(Layer.unwrap, Layer.provide(runtimeLayer))

    return runtimeLayer.pipe(Layer.merge(testContextLayer))
  }).pipe(Layer.unwrap)
