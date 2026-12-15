import { vi } from 'vitest'

import type { CfTypes } from '@livestore/common-cf'
import { Vitest } from '@livestore/utils-dev/node-vitest'
import { Effect, Schema } from '@livestore/utils/effect'

import type { MakeDurableObjectClassOptions } from '../shared.ts'
import { WebSocketAttachmentSchema } from '../shared.ts'
import { makeDurableObject } from './durable-object.ts'

// The Durable Object base class only exists in the Workers runtime. The sync Durable Object needs nothing
// from it beyond `ctx` and `env`.
vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    ctx: unknown
    env: unknown
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx
      this.env = env
    }
  },
}))

const nodeSqlite = 'node:sqlite'
const { DatabaseSync }: { DatabaseSync: new (path: string) => SqliteDatabase } = await import(nodeSqlite)

const storeId = 'store'
const pullId = '1'

Vitest.describe('sync-cf live WebSocket pull gets each event once, in order', () => {
  Vitest.live('when a push lands while onPull awaits', () =>
    Effect.gen(function* () {
      const onPullStarted = Promise.withResolvers<void>()
      const releasePull = Promise.withResolvers<void>()
      const backend = makeBackend({
        onPull: async () => {
          onPullStarted.resolve()
          await releasePull.promise
        },
      })
      const puller = backend.connect()
      const pusher = backend.connect()

      yield* puller.send(livePull(pullId))
      yield* Effect.promise(() => onPullStarted.promise)

      yield* pusher.request(push('2', [1, 2, 3]))

      const releasedAt = puller.messages.length
      releasePull.resolve()
      yield* puller.waitFor((message) => isChunkFor(pullId, message), releasedAt)

      yield* pusher.request(push('3', [4]))
      yield* puller.waitFor((message) => pulledSeqNums(pullId, [message]).includes(4))

      Vitest.expect(pulledSeqNums(pullId, puller.messages)).toEqual([1, 2, 3, 4])
    }),
  )

  Vitest.live('when a push lands between two pages of the log read', () =>
    Effect.gen(function* () {
      const backend = makeBackend({})
      const puller = backend.connect()
      const pusher = backend.connect()

      // More events than one page of the log read (256 rows).
      yield* pusher.request(push('2', range(1, 100)))
      yield* pusher.request(push('3', range(101, 200)))
      yield* pusher.request(push('4', range(201, 300)))

      // Withholding the client's ack pauses the pull's stream after the last event of its first page.
      const endOfFirstPage = (message: Message) => pulledSeqNums(pullId, [message]).includes(256)
      puller.holdAcksFrom(endOfFirstPage)
      yield* puller.send(livePull(pullId))
      yield* puller.waitFor(endOfFirstPage)

      yield* pusher.request(push('5', [301]))
      yield* puller.releaseAcks()
      yield* puller.waitForListed(pullId)

      yield* pusher.request(push('6', [302]))
      yield* puller.waitFor((message) => pulledSeqNums(pullId, [message]).includes(302))

      Vitest.expect(pulledSeqNums(pullId, puller.messages)).toEqual(range(1, 302))
    }),
  )

  Vitest.live('when a push lands before the final catch-up read', () =>
    Effect.gen(function* () {
      const backend = makeBackend({})
      const puller = backend.connect()
      const pusher = backend.connect()

      // Withholding the client's ack of the empty first response holds the pull before its final read of the log.
      const emptyResponse = (message: Message) => isChunkFor(pullId, message)
      puller.holdAcksFrom(emptyResponse)
      yield* puller.send(livePull(pullId))
      yield* puller.waitFor(emptyResponse)

      // The pull is not listed for the fan-out yet, so only its final catch-up read can send event 1.
      yield* pusher.request(push('2', [1]))
      yield* puller.releaseAcks()
      yield* puller.waitForListed(pullId)

      // Once listed, the pull gets event 2 from the fan-out alone.
      yield* pusher.request(push('3', [2]))
      yield* puller.waitFor((message) => pulledSeqNums(pullId, [message]).includes(2))

      Vitest.expect(pulledSeqNums(pullId, puller.messages)).toEqual([1, 2])
    }),
  )
})

Vitest.describe('sync-cf live WebSocket pull ended by a protocol defect', () => {
  Vitest.live('stays out of the fan-out when its ack arrives after the defect', () =>
    Effect.gen(function* () {
      const backend = makeBackend({})
      const reader = backend.connect()
      const writer = backend.connect()
      const endedPullId = '1'
      const freshPullId = '2'

      // Withholding the client's ack of the empty first response holds the pull before its final read of the log.
      const emptyResponse = (message: Message) => isChunkFor(endedPullId, message)
      reader.holdAcksFrom(emptyResponse)
      yield* reader.send(livePull(endedPullId))
      yield* reader.waitFor(emptyResponse)

      // A frame the server cannot parse is a protocol defect, on which the client fails every request it has open.
      yield* reader.sendRaw('{')
      const defect = yield* reader.waitFor((message) => message._tag === 'Defect')
      const defectAt = reader.messages.indexOf(defect)

      // The late ack lets the ended pull make its final read of the log, after which it would list itself.
      yield* reader.releaseAcks()
      yield* reader.send(livePull(freshPullId))
      yield* reader.waitForListed(freshPullId)

      yield* writer.request(push('3', [1]))
      yield* writer.request(push('4', [2]))
      yield* reader.waitFor((message) => pulledSeqNums(freshPullId, [message]).includes(2))

      Vitest.expect(reader.pullRequestIds()).toEqual([freshPullId])
      Vitest.expect(reader.messages.slice(defectAt).filter((message) => isChunkFor(endedPullId, message))).toEqual([])
      Vitest.expect(pulledSeqNums(freshPullId, reader.messages)).toEqual([1, 2])
    }),
  )
})

/** The Effect RPC messages the Durable Object sends, as far as the test reads them. */
type Message = {
  readonly _tag: string
  readonly requestId?: string
  readonly values?: ReadonlyArray<{
    readonly batch: ReadonlyArray<{ readonly eventEncoded: { readonly seqNum: number } }>
  }>
  readonly exit?: unknown
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index)

const event = (seqNum: number) => ({
  name: 'v1.NoteWritten',
  args: { seqNum },
  seqNum,
  parentSeqNum: seqNum - 1,
  clientId: 'pusher',
  sessionId: 'session',
})

const livePull = (id: string) => ({
  _tag: 'Request',
  id,
  tag: 'SyncWsRpc.Pull',
  payload: { storeId, live: true, cursor: { _tag: 'None' } },
  headers: [],
})

const push = (id: string, seqNums: ReadonlyArray<number>) => ({
  _tag: 'Request',
  id,
  tag: 'SyncWsRpc.Push',
  payload: { storeId, batch: seqNums.map(event), backendId: { _tag: 'None' } },
  headers: [],
})

const isChunkFor = (requestId: string, message: Message) => message._tag === 'Chunk' && message.requestId === requestId

/** The sequence numbers a pull received, in the order its chunks arrived on the socket. */
const pulledSeqNums = (requestId: string, messages: ReadonlyArray<Message>) =>
  messages
    .filter((message) => isChunkFor(requestId, message))
    .flatMap((message) => message.values ?? [])
    .flatMap((response) => response.batch.map((item) => item.eventEncoded.seqNum))

/** Runs the production sync Durable Object in memory, with an in-memory SQLite database as its storage. */
const makeBackend = (options: MakeDurableObjectClassOptions) => {
  const db = new DatabaseSync(':memory:')
  const sockets: CfTypes.WebSocket[] = []
  const kv = new Map<string, unknown>()

  const exec = (sql: string, ...params: SqlParam[]) => {
    const statement = db.prepare(sql)
    const rows = /^\s*SELECT/i.test(sql) === true ? statement.all(...params) : (statement.run(...params), [])
    return Object.assign(rows, { toArray: () => rows })
  }

  const ctx = {
    storage: {
      sql: { exec },
      kv: {
        get: (key: string) => kv.get(key),
        put: (key: string, value: unknown) => kv.set(key, value),
        delete: (key: string) => kv.delete(key),
        list: ({ prefix }: { prefix: string }) => [...kv].filter(([key]) => key.startsWith(prefix)),
      },
      deleteAll: async () => undefined,
    },
    getWebSockets: () => sockets,
    blockConcurrencyWhile: <T>(callback: () => Promise<T>) => callback(),
  }

  const SyncBackendDO = makeDurableObject(options)
  // oxlint-disable-next-line typescript-eslint(no-unsafe-type-assertion) -- The test stubs the narrow Durable Object state the sync backend reaches.
  const durableObject = new SyncBackendDO(ctx as unknown as CfTypes.DurableObjectState, {})

  const connect = () => {
    const socket = makeTestSocket(async (ws, data) => {
      await durableObject.webSocketMessage!(ws, data)
    })
    sockets.push(socket.ws)
    return socket
  }

  return { connect }
}

/**
 * A client's WebSocket to the sync Durable Object. It records every frame the Durable Object sends and answers each
 * chunk with an ack on a later task, as the Effect RPC client does, unless the test holds the acks. It keeps the
 * attachment the Durable Object writes, as the Workers runtime does, so a test can wait for a pull to be listed in it.
 */
const makeTestSocket = (receive: (ws: CfTypes.WebSocket, data: string) => Promise<void>) => {
  const messages: Message[] = []
  const waiters = new Set<{
    from: number
    matches: (message: Message) => boolean
    resolve: (message: Message) => void
  }>()
  const listingWaiters = new Set<{ requestId: string; resolve: () => void }>()
  let attachment: unknown = Schema.encodeSync(WebSocketAttachmentSchema)({ storeId, pullRequestIds: [] })
  let holdFrom: ((message: Message) => boolean) | undefined
  let heldAcks: string[] | undefined

  const deliver = (message: unknown) => receive(ws, JSON.stringify(message))
  const ack = (requestId: string) => setTimeout(() => void deliver({ _tag: 'Ack', requestId }), 0)

  const socket = {
    serializeAttachment: (value: unknown) => {
      attachment = value
      for (const waiter of listingWaiters) {
        if (pullRequestIds().includes(waiter.requestId) === true) {
          listingWaiters.delete(waiter)
          waiter.resolve()
        }
      }
    },
    deserializeAttachment: () => attachment,
    close: () => undefined,
    send: (data: string) => {
      // oxlint-disable-next-line typescript-eslint(no-unsafe-type-assertion) -- Effect RPC writes JSON-encoded protocol messages.
      const message = JSON.parse(data) as Message
      messages.push(message)
      for (const waiter of waiters) {
        if (messages.indexOf(message) >= waiter.from && waiter.matches(message) === true) {
          waiters.delete(waiter)
          waiter.resolve(message)
        }
      }
      if (message._tag === 'Chunk' && message.requestId !== undefined) {
        if (holdFrom?.(message) === true) {
          holdFrom = undefined
          heldAcks = []
        }
        if (heldAcks === undefined) ack(message.requestId)
        else heldAcks.push(message.requestId)
      }
    },
  }
  // oxlint-disable-next-line typescript-eslint(no-unsafe-type-assertion) -- The test stubs the narrow WebSocket API the RPC server and fan-out use.
  const ws = socket as unknown as CfTypes.WebSocket

  /** Waits for the first frame at or after index `from` that matches, and returns it. */
  const waitFor = (matches: (message: Message) => boolean, from = 0) =>
    Effect.promise(
      () =>
        new Promise<Message>((resolve) => {
          const sent = messages.slice(from).find(matches)
          if (sent !== undefined) return resolve(sent)
          waiters.add({ from, matches, resolve })
        }),
    ).pipe(Effect.timeout('5 seconds'), Effect.orDie)

  /** The request ids of the pulls that the push fan-out sends to on this socket. */
  const pullRequestIds = () => Schema.decodeUnknownSync(WebSocketAttachmentSchema)(attachment).pullRequestIds

  /** Waits until the attachment lists the pull, which a live pull does once it has caught up with the log. */
  const waitForListed = (requestId: string) =>
    Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          if (pullRequestIds().includes(requestId) === true) return resolve()
          listingWaiters.add({ requestId, resolve })
        }),
    ).pipe(Effect.timeout('5 seconds'), Effect.orDie)

  return {
    ws,
    messages,
    waitFor,
    pullRequestIds,
    waitForListed,
    send: (message: unknown) => Effect.promise(() => deliver(message)),
    /** Sends a frame as is, such as one that is not valid JSON. */
    sendRaw: (data: string) => Effect.promise(() => receive(ws, data)),
    /** Sends a request and waits for its successful exit. */
    request: (message: { id: string }) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => deliver(message))
        const exit = yield* waitFor((response) => response._tag === 'Exit' && response.requestId === message.id)
        Vitest.expect(exit.exit).toMatchObject({ _tag: 'Success' })
      }),
    /** Withholds the acks of the first chunk that matches and of every chunk after it. */
    holdAcksFrom: (matches: (message: Message) => boolean) => {
      holdFrom = matches
    },
    /** Sends the withheld acks, in order, and answers later chunks again as they arrive. */
    releaseAcks: () =>
      Effect.promise(async () => {
        const held = heldAcks ?? []
        heldAcks = undefined
        for (const requestId of held) await deliver({ _tag: 'Ack', requestId })
      }),
  }
}

/** The part of Node's built-in SQLite that the test uses. This package's types are the Workers runtime's, not Node's. */
type SqliteDatabase = {
  prepare: (sql: string) => {
    all: (...params: SqlParam[]) => unknown[]
    run: (...params: SqlParam[]) => unknown
  }
}

type SqlParam = string | number | null
