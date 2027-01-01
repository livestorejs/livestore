import {
  type HttpClient,
  Deferred,
  Duration,
  Effect,
  Result,
  Exit,
  Latch,
  Queue,
  Schedule,
  Schema,
  SchemaBinary,
  SchemaTransformation,
  Scope,
  Socket,
  Stream,
  WebChannel,
} from '@livestore/utils/effect'

import * as WebmeshSchema from './mesh-schema.ts'
import type { MeshNode } from './node.ts'
import { joinPayload, NonJsonValue, splitPayload } from './websocket-payload.ts'

export const WSEdgeInit = Schema.TaggedStruct('WSEdgeInit', {
  from: Schema.String,
})

export const WSEdgePayload = Schema.TaggedStruct('WSEdgePayload', {
  from: Schema.String,
  payload: Schema.Any,
})

export const WSEdgeMessage = Schema.Union([WSEdgeInit, WSEdgePayload])

/** `nonJson` is only set when needed, so other frames stay the same for peers which don't know it. */
const WSEdgePayloadFrame = Schema.TaggedStruct('WSEdgePayload', {
  from: Schema.String,
  payload: Schema.Any,
  nonJson: Schema.optional(Schema.Array(NonJsonValue)),
})

export const MessageBinary = SchemaBinary.toCodec(Schema.Union([WSEdgeInit, WSEdgePayloadFrame])).pipe(
  Schema.decodeTo(
    Schema.toType(WSEdgeMessage),
    SchemaTransformation.transform({
      decode: (frame) =>
        frame._tag === 'WSEdgeInit'
          ? frame
          : { _tag: frame._tag, from: frame.from, payload: joinPayload(frame.payload, frame.nonJson ?? []) },
      encode: (message) => {
        if (message._tag === 'WSEdgeInit') return message
        const { json, nonJson } = splitPayload(message.payload)
        return { ...message, payload: json, ...(nonJson.length > 0 ? { nonJson } : {}) }
      },
    }),
  ),
)

export type SocketType =
  | {
      _tag: 'leaf'
      from: string
    }
  | {
      _tag: 'relay'
    }

export const connectViaWebSocket = ({
  node,
  url,
  openTimeout,
}: {
  node: MeshNode
  url: string
  openTimeout?: number
}): Effect.Effect<void, never, Scope.Scope | HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const socket = yield* Socket.makeWebSocket(url, openTimeout !== undefined ? { openTimeout } : undefined)

    const edgeChannel = yield* makeWebSocketEdge({
      socket,
      socketType: { _tag: 'leaf', from: node.nodeName },
      debug: { id: `node:${node.nodeName}` },
    })

    yield* Effect.acquireRelease(
      node.addEdge({ target: 'ws', edgeChannel: edgeChannel.webChannel, replaceIfExists: true }),
      () => node.removeEdge('ws').pipe(Effect.orDie),
    )

    yield* Deferred.await(edgeChannel.webChannel.closedDeferred)
  }).pipe(Effect.scoped, Effect.forever, Effect.interruptible, Effect.provide(Socket.layerWebSocketConstructorGlobal))

export const makeWebSocketEdge = ({
  socket,
  socketType,
  debug: debugInfo,
}: {
  socket: Socket.Socket
  socketType: SocketType
  debug?: { id?: string | undefined } | undefined
}): Effect.Effect<
  {
    webChannel: WebChannel.WebChannel<typeof WebmeshSchema.Packet.Type, typeof WebmeshSchema.Packet.Type>
    from: string
  },
  never,
  Scope.Scope | HttpClient.HttpClient
> =>
  Effect.scopeWithCloseable((scope) =>
    Effect.gen(function* () {
      const fromDeferred = yield* Deferred.make<string>()

      const listenQueue = yield* Effect.acquireRelease(
        Queue.unbounded<typeof WebmeshSchema.Packet.Type>(),
        Queue.shutdown,
      )

      const schema = WebChannel.mapSchema(WebmeshSchema.Packet)

      const isConnectedLatch = yield* Latch.make(true)

      const closedDeferred = yield* Effect.acquireRelease(Deferred.make<void>(), Deferred.done(Exit.void))

      const retryOpenErrorSchedule = Schedule.exponential(100).pipe(
        Schedule.modifyDelay(({ duration }) => Effect.succeed(Duration.min(duration, Duration.millis(5000)))),
        Schedule.setInputType<Socket.SocketError>(),
        Schedule.while(({ input }) => input.reason._tag === 'SocketOpenError'),
      )

      const sendToSocket = yield* socket.writer

      yield* Stream.never.pipe(
        Stream.pipeThroughChannel(Socket.toChannel(socket)),
        Stream.catchTag('SocketError', (error) => {
          // In the case of the socket being closed, close the WebChannel
          // which can be observed from the outside.
          if (error.reason._tag === 'SocketCloseError') {
            return Stream.fromEffectDrain(
              Effect.gen(function* () {
                yield* Deferred.succeed(closedDeferred, undefined)
                yield* isConnectedLatch.close
              }),
            )
          }

          return Stream.fail(error)
        }),
        Stream.retry(retryOpenErrorSchedule),
        Stream.tap(
          Effect.fn(function* (bytes) {
            const msg = yield* Schema.decodeEffect(MessageBinary)(new Uint8Array(bytes))
            if (msg._tag === 'WSEdgeInit') {
              yield* Deferred.succeed(fromDeferred, msg.from)
            } else {
              const decodedPayload = yield* Schema.decodeEffect(schema.listen)(msg.payload)
              yield* Queue.offer(listenQueue, decodedPayload)
            }
          }),
        ),
        Stream.runDrain,
        Effect.tap(
          Effect.fnUntraced(function* () {
            yield* Deferred.succeed(closedDeferred, undefined)
            yield* isConnectedLatch.close
          }),
        ),
        Effect.interruptible,
        Effect.withSpan('makeWebSocketEdge:listen'),
        Effect.tapCauseLogPretty,
        Effect.forkScoped,
      )

      const initHandshake = (from: string) =>
        sendToSocket.write(Schema.encodeSync(MessageBinary)({ _tag: 'WSEdgeInit', from }))

      if (socketType._tag === 'leaf') {
        yield* initHandshake(socketType.from)
      }

      const deferredResult = yield* Deferred.await(fromDeferred)
      const from = socketType._tag === 'leaf' ? socketType.from : deferredResult

      if (socketType._tag === 'relay') {
        yield* initHandshake(from)
      }

      const send = (message: typeof WebmeshSchema.Packet.Type) =>
        Effect.gen(function* () {
          yield* isConnectedLatch.await
          const payload = yield* Schema.encodeEffect(schema.send)(message)
          yield* sendToSocket.write(yield* Schema.encodeEffect(MessageBinary)({ _tag: 'WSEdgePayload', payload, from }))
        }).pipe(Effect.orDie)

      const listen = Stream.fromQueue(listenQueue).pipe(
        Stream.map(Result.succeed),
        WebChannel.listenToDebugPing('websocket-edge'),
      )

      const webChannel = {
        [WebChannel.WebChannelSymbol]: WebChannel.WebChannelSymbol,
        send,
        listen,
        closedDeferred,
        schema,
        supportsTransferables: false,
        shutdown: Scope.close(scope, Exit.void),
        ...(debugInfo !== undefined ? { debugInfo } : {}),
      } satisfies WebChannel.WebChannel<typeof WebmeshSchema.Packet.Type, typeof WebmeshSchema.Packet.Type>

      return { webChannel, from }
    }).pipe(Effect.withSpanScoped('makeWebSocketEdge'), Effect.orDie),
  )
