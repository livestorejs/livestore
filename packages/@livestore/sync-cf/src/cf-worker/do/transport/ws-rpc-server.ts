import { UnknownError } from '@livestore/common'
import { type CfTypes, WsContext } from '@livestore/common-cf'
import { Effect, identity, Layer, Result, RpcServer, Schema, Stream } from '@livestore/utils/effect'

import { SyncWsRpc } from '../../../common/ws-rpc-schema.ts'
import { headersRecordToMap, WebSocketAttachmentSchema } from '../../shared.ts'
import * as DoCtx from '../layer.ts'
import { type makeObservability, rpcSpanOptions, withRpcSpan, withRpcStreamSpan } from '../observability.ts'
import { makeEndingPullStream } from '../pull.ts'
import { makePush } from '../push.ts'

export const makeRpcServer = ({
  doSelf,
  doOptions,
  observability,
}: Omit<DoCtx.DoCtxInput, 'from'> & { observability: ReturnType<typeof makeObservability> }) => {
  const handlersLayer = makeRpcHandlers({ doSelf, doOptions, observability })

  return RpcServer.layer(SyncWsRpc).pipe(Layer.provide(handlersLayer))
}

/** Production handler layer, exported so transport tests can exercise the exact RPC composition in memory. */
export const makeRpcHandlers = ({
  doSelf,
  doOptions,
  observability,
}: Omit<DoCtx.DoCtxInput, 'from'> & { observability: ReturnType<typeof makeObservability> }) =>
  SyncWsRpc.toLayer({
    'SyncWsRpc.Pull': (req, { requestId }) =>
      Effect.gen(function* () {
        const { ws } = yield* WsContext
        const generation = pullGeneration(ws)
        const spanOptions = yield* rpcSpanOptions
        const headers = yield* getForwardedHeaders
        return makeEndingPullStream({
          req,
          payload: req.payload,
          headers,
          // `push.ts` sends later events to the request ids in the socket's attachment, which survives hibernation.
          ...(req.live === true ? { subscribe: () => addPullRequestId(ws, requestId, generation) } : {}),
        }).pipe(
          Stream.provide(DoCtx.layer({ doSelf, doOptions, from: { storeId: req.storeId } })),
          Stream.mapError((cause) =>
            cause._tag === 'UnknownError' || cause._tag === 'BackendIdMismatchError'
              ? cause
              : new UnknownError({ cause }),
          ),
          (_) => withRpcStreamSpan(_, 'RpcServer.SyncWsRpc.Pull', spanOptions),
        )
      }).pipe(
        Stream.unwrap,
        // Drain finite history before entering the live phase, which survives DO hibernation.
        observability.stream,
        // Keep the client subscription open without retaining an exporter scope or timer.
        req.live === true ? Stream.concat(Stream.never) : identity,
      ),
    'SyncWsRpc.Push': (req) =>
      Effect.flatMap(rpcSpanOptions, (spanOptions) =>
        Effect.gen(function* () {
          const { doOptions, storeId, ctx, env } = yield* DoCtx.DoCtx
          const headers = yield* getForwardedHeaders

          const push = makePush({ options: doOptions, storeId, payload: req.payload, headers, ctx, env })

          return yield* push(req)
        }).pipe(
          Effect.provide(DoCtx.layer({ doSelf, doOptions, from: { storeId: req.storeId } })),
          Effect.mapError((cause) =>
            cause._tag === 'UnknownError' ||
            cause._tag === 'ServerAheadError' ||
            cause._tag === 'BackendIdMismatchError'
              ? cause
              : new UnknownError({ cause }),
          ),
          Effect.tapCauseLogPretty,
          (_) => withRpcSpan(_, 'RpcServer.SyncWsRpc.Push', spanOptions),
        ),
      ).pipe(observability.effect),
  })

/**
 * Starts a new pull generation on the socket. Called on a connection-level RPC defect, after which the client has
 * failed every request it had open: a pull from an earlier generation that is still catching up never lists itself.
 */
export const advancePullGeneration = (ws: CfTypes.WebSocket) => {
  pullGenerations.set(ws, pullGeneration(ws) + 1)
}

/**
 * Each socket's pull generation. A pull that has not listed itself yet exists only in memory, so its generation can
 * too: hibernation ends the pull along with the map.
 */
const pullGenerations = new WeakMap<CfTypes.WebSocket, number>()

const pullGeneration = (ws: CfTypes.WebSocket) => pullGenerations.get(ws) ?? 0

/** Lists a live pull in the socket's attachment, unless a protocol defect has ended it since its request arrived. */
const addPullRequestId = (ws: CfTypes.WebSocket, requestId: string | number, generation: number) => {
  if (pullGeneration(ws) !== generation) return
  const { pullRequestIds, ...rest } = Schema.decodeUnknownSync(WebSocketAttachmentSchema)(ws.deserializeAttachment())
  ws.serializeAttachment(
    Schema.encodeSync(WebSocketAttachmentSchema)({ ...rest, pullRequestIds: [...pullRequestIds, requestId] }),
  )
}

/** Extracts forwarded headers from the WebSocket attachment */
const getForwardedHeaders = Effect.gen(function* () {
  const { ws } = yield* WsContext
  const attachment = ws.deserializeAttachment()
  const decoded = Schema.decodeUnknownResult(WebSocketAttachmentSchema)(attachment)
  if (Result.isFailure(decoded) === true) {
    yield* Effect.logError('Failed to decode WebSocket attachment for forwarded headers', { error: decoded.failure })
    ws.close(1011, 'invalid-attachment')
    return yield* Effect.die('Invalid WebSocket attachment (headers decode failed)')
  }

  const headers = headersRecordToMap(decoded.success.headers)
  return headers
})
