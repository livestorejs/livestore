import * as Vitest from '@effect/vitest'
import { Effect, Fiber, Layer, Schedule, Schema, Stream } from 'effect'
import { Rpc, RpcGroup, RpcSerialization } from 'effect/rpc'
import { Socket } from 'effect/socket'
import { TestClock } from 'effect/testing'

import * as RpcClient from './RpcClient.ts'
import * as SubscriptionRef from './SubscriptionRef.ts'

class TestRpcs extends RpcGroup.make(
  Rpc.make('Save', { payload: { id: Schema.String }, success: Schema.String }),
  Rpc.make('Watch', { success: Schema.String, stream: true }),
) {}

type Frame = { _tag: string; id?: string; tag?: string }

/** A server that answers pings, `Save` and the first value of `Watch`, on sockets whose network can go silent. */
const makeServer = ({ opens = () => true }: { opens?: (socketNumber: number) => boolean } = {}) => {
  const sockets: FakeWebSocket[] = []

  class FakeWebSocket extends EventTarget {
    readyState = 0
    /** The network carries no more frames in either direction, and neither side is told. */
    silent = false
    readonly requests: string[] = []

    constructor() {
      super()
      sockets.push(this)
      if (opens(sockets.length) === false) return
      queueMicrotask(() => {
        this.readyState = 1
        this.dispatchEvent(new Event('open'))
      })
    }

    send(data: string) {
      if (this.silent === true) return
      const frame = JSON.parse(data) as Frame
      if (frame._tag === 'Ping') {
        this.reply({ _tag: 'Pong' })
      } else if (frame._tag === 'Request') {
        this.requests.push(frame.tag!)
        const value = `${frame.tag} on socket ${sockets.indexOf(this) + 1}`
        this.reply(
          frame.tag === 'Watch'
            ? { _tag: 'Chunk', requestId: frame.id, values: [value] }
            : { _tag: 'Exit', requestId: frame.id, exit: { _tag: 'Success', value } },
        )
      }
    }

    close() {
      this.readyState = 3
    }

    private reply(frame: unknown) {
      queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(frame) })))
    }
  }

  return { sockets, open: () => new FakeWebSocket() as unknown as globalThis.WebSocket }
}

const makeClient = Effect.fn(function* (server: ReturnType<typeof makeServer>) {
  const isConnected = yield* SubscriptionRef.make(false)
  const protocol = yield* Layer.build(
    RpcClient.layerProtocolSocketWithIsConnected({
      url: 'ws://sync.test',
      isConnected,
      retryTransientErrors: Schedule.spaced('1 second'),
      pingSchedule: Schedule.spaced('10 seconds'),
    }).pipe(
      Layer.provide(Layer.effect(Socket.Socket, Socket.fromWebSocket(Effect.sync(server.open)))),
      Layer.provide(RpcSerialization.layerJson),
    ),
  )
  return yield* RpcClient.make(TestRpcs).pipe(Effect.provide(protocol))
})

/** Moves the clock a second at a time, letting the sockets' own events arrive in between. */
const advance = (seconds: number) =>
  Effect.promise(() => new Promise((resolve) => setImmediate(resolve))).pipe(
    Effect.andThen(TestClock.adjust('1 second')),
    Effect.repeat({ times: seconds }),
  )

/** One ping goes out within 10 seconds and is found unanswered 10 seconds later; the socket reopens a second after. */
const PAST_A_MISSED_PING = 25

Vitest.describe('makeProtocolSocketWithIsConnected', () => {
  Vitest.it.effect(
    'fails the requests open on a socket whose ping goes unanswered',
    Effect.fnUntraced(function* () {
      const server = makeServer()
      const client = yield* makeClient(server)

      const received: string[] = []
      const watch = yield* client.Watch().pipe(
        Stream.runForEach((value) => Effect.sync(() => received.push(value))),
        Effect.flip,
        Effect.forkChild,
      )
      yield* advance(1)
      Vitest.expect(received).toEqual(['Watch on socket 1'])

      server.sockets[0]!.silent = true
      const save = yield* client.Save({ id: 'a' }).pipe(Effect.flip, Effect.forkChild)
      yield* advance(PAST_A_MISSED_PING)

      // Polled rather than joined, so that a request left waiting fails the assertion instead of hanging the test.
      for (const request of [watch, save]) {
        Vitest.expect(request.pollUnsafe()).toMatchObject({
          _tag: 'Success',
          value: { _tag: 'RpcClientError', reason: { _tag: 'SocketReadError' } },
        })
      }

      // The caller can now ask again, and the socket that replaced the silent one answers.
      const retried = yield* client.Watch().pipe(Stream.runHead, Effect.forkChild)
      yield* advance(1)
      Vitest.expect(yield* Fiber.join(retried)).toMatchObject({ value: 'Watch on socket 2' })
    }),
  )

  Vitest.it.effect(
    'keeps a request waiting while no socket has opened yet',
    Effect.fnUntraced(function* () {
      const server = makeServer({ opens: (socketNumber) => socketNumber === 3 })
      const client = yield* makeClient(server)

      const save = yield* client.Save({ id: 'a' }).pipe(Effect.forkChild)
      // Long enough for the first two sockets to time out while opening, and for several pings to have been due.
      yield* advance(60)

      Vitest.expect(save.pollUnsafe()).toMatchObject({ _tag: 'Success', value: 'Save on socket 3' })
    }),
  )
})
