/**
 * Tests for websocket-edge.ts
 *
 * These tests verify basic WebSocket edge functionality.
 */

import { expect } from 'vitest'

import { Vitest } from '@livestore/utils-dev/node-vitest'
import { Effect, Option, Result, Schema, SchemaBinary, WebChannel } from '@livestore/utils/effect'

import * as MeshSchema from './mesh-schema.ts'
import { MessageBinary, WSEdgeInit, WSEdgeMessage, WSEdgePayload } from './websocket-edge.ts'

const roundtrip = Effect.fn(function* (payload: unknown) {
  const encoded = yield* Schema.encodeEffect(MessageBinary)({ _tag: 'WSEdgePayload', from: 'test-node', payload })
  const decoded = yield* Schema.decodeEffect(MessageBinary)(encoded)
  return decoded._tag === 'WSEdgePayload' ? decoded.payload : expect.fail('Expected a payload message')
})

Vitest.describe('websocket-edge', () => {
  /**
   * Test that WSEdgeInit messages can be encoded/decoded via MessageBinary.
   */
  Vitest.live('should encode/decode WSEdgeInit', (test) =>
    Effect.gen(function* () {
      const initMessage = WSEdgeInit.make({ from: 'test-node' })

      // Encode to binary
      const encoded = yield* Schema.encodeEffect(MessageBinary)(initMessage)

      // Decode back
      const decoded = yield* Schema.decodeEffect(MessageBinary)(encoded)

      expect(decoded._tag).toBe('WSEdgeInit')
      if (decoded._tag === 'WSEdgeInit') {
        expect(decoded.from).toBe('test-node')
      }
    }).pipe(Vitest.withTestCtx(test)),
  )

  /**
   * Test that WSEdgePayload messages with valid Packet payloads work correctly.
   */
  Vitest.live('should encode/decode WSEdgePayload with Packet', (test) =>
    Effect.gen(function* () {
      const packet = {
        _tag: 'NetworkEdgeAdded' as const,
        id: 'test-id',
        source: 'node-a',
        target: 'node-b',
      }
      const wsMessage = WSEdgePayload.make({ from: 'test-node', payload: packet })

      // Encode to binary
      const encoded = yield* Schema.encodeEffect(MessageBinary)(wsMessage)

      // Decode back
      const decoded = yield* Schema.decodeEffect(MessageBinary)(encoded)

      expect(decoded._tag).toBe('WSEdgePayload')
      if (decoded._tag === 'WSEdgePayload') {
        expect(decoded.from).toBe('test-node')
        expect(decoded.payload).toEqual(packet)
      }
    }).pipe(Vitest.withTestCtx(test)),
  )

  Vitest.live.each([
    ['undefined', undefined],
    ['own key with undefined', { origin: undefined }],
    ['undefined in array', [1, undefined, 2]],
    ['Uint8Array', { snapshot: new Uint8Array([0, 1, 255]) }],
    ['large Uint8Array', { snapshot: new Uint8Array(100_000).fill(7) }],
    ['Set', { refs: new Set(['a', 'b']) }],
    ['Map', { byKey: new Map([['a', { value: undefined }]]) }],
    ['Option.some', { metadata: Option.some({ createdAt: 'now' }) }],
    ['Option.some(undefined)', { metadata: Option.some(undefined) }],
    ['Option.none', { metadata: Option.none() }],
    ['Date', { at: new Date(0) }],
    ['bigint', { id: 12345678901234567890n }],
    ['non-finite numbers', [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]],
    ['nested collections', new Set([new Map([['k', [new Set([undefined, new Uint8Array([1])])]]])])],
    ['key with lone surrogate', { '\ud800': { value: undefined, bytes: new Uint8Array([1]) } }],
    ['plain JSON', { a: [1, 'b', null, { c: true }] }],
  ])('should preserve payload: %s', ([, payload], test) =>
    Effect.gen(function* () {
      expect(yield* roundtrip(payload)).toStrictEqual(payload)
    }).pipe(Vitest.withTestCtx(test)),
  )

  Vitest.live('should give received bytes their own buffer so they can be transferred', (test) =>
    Effect.gen(function* () {
      const { bytes } = yield* roundtrip({ bytes: new Uint8Array([1, 2, 3]) })
      expect(bytes.buffer.byteLength).toBe(3)
    }).pipe(Vitest.withTestCtx(test)),
  )

  Vitest.live('should keep `__proto__` keys as data', (test) =>
    Effect.gen(function* () {
      const payload = Object.fromEntries([
        ['__proto__', { polluted: true }],
        ['other', undefined],
      ])
      const received = yield* roundtrip(payload)
      expect(Object.keys(received).toSorted()).toEqual(['__proto__', 'other'])
      expect(received.polluted).toBeUndefined()
    }).pipe(Vitest.withTestCtx(test)),
  )

  /** DevTools ships its own copy of webmesh, so both ends of an edge can have different versions. */
  Vitest.describe('peers from before `nonJson` (up to 0.5.1)', () => {
    const LegacyMessageBinary = SchemaBinary.toCodec(WSEdgeMessage)
    const message = (payload: unknown) => WSEdgePayload.make({ from: 'test-node', payload })

    Vitest.live('should send the same bytes for JSON payloads and init messages', (test) =>
      Effect.gen(function* () {
        for (const msg of [message({ a: [1, 'b', null] }), WSEdgeInit.make({ from: 'test-node' })]) {
          const current = yield* Schema.encodeEffect(MessageBinary)(msg)
          const legacy = yield* Schema.encodeEffect(LegacyMessageBinary)(msg)
          expect([...current]).toEqual([...legacy])
        }
      }).pipe(Vitest.withTestCtx(test)),
    )

    Vitest.live('should be able to read the JSON part of frames with non-JSON values', (test) =>
      Effect.gen(function* () {
        const encoded = yield* Schema.encodeEffect(MessageBinary)(
          message({ a: 1, batchId: undefined, metadata: Option.some(1) }),
        )
        expect(yield* Schema.decodeEffect(LegacyMessageBinary)(encoded)).toStrictEqual(
          message({ a: 1, metadata: { _id: 'Option', _tag: 'Some', value: 1 } }),
        )
      }).pipe(Vitest.withTestCtx(test)),
    )

    Vitest.live('should be able to send frames to us', (test) =>
      Effect.gen(function* () {
        const encoded = yield* Schema.encodeEffect(LegacyMessageBinary)(message({ a: 1 }))
        expect(yield* Schema.decodeEffect(MessageBinary)(encoded)).toStrictEqual(message({ a: 1 }))
      }).pipe(Vitest.withTestCtx(test)),
    )
  })

  /**
   * Test that mapSchema(Packet) includes WebChannel internal messages.
   * This is important because channels can send/receive WebChannel.Ping/Pong/DebugPing.
   */
  Vitest.live('mapSchema should include WebChannel messages in schema', (test) =>
    Effect.gen(function* () {
      const schema = WebChannel.mapSchema(MeshSchema.Packet)

      // WebChannel.Ping should be decodable via the wrapped listen schema
      const pingPayload = { _tag: 'WebChannel.Ping' as const, requestId: 'test-123' }
      const result = Schema.decodeUnknownResult(schema.listen)(pingPayload)

      // mapSchema adds WebChannel messages to the schema
      expect(Result.isSuccess(result)).toBe(true)
    }).pipe(Vitest.withTestCtx(test)),
  )

  /**
   * Test that valid webmesh packets can be decoded.
   */
  Vitest.live('should decode valid webmesh packets', (test) =>
    Effect.gen(function* () {
      const schema = WebChannel.mapSchema(MeshSchema.Packet)

      const packet = {
        _tag: 'NetworkEdgeAdded' as const,
        id: 'test-id',
        source: 'node-a',
        target: 'node-b',
      }

      const result = yield* Schema.decodeEffect(schema.listen)(packet)
      expect(result._tag).toBe('NetworkEdgeAdded')
    }).pipe(Vitest.withTestCtx(test)),
  )
})
