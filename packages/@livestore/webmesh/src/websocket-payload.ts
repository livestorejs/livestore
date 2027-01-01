import { Option, Schema } from '@livestore/utils/effect'

/**
 * `SchemaBinary` writes untyped fields as JSON, which silently drops or changes values such as
 * `undefined` keys, `Uint8Array` or `Set`. Packets carry payloads which are only known to the
 * channel endpoints, so the WebSocket edge can't use a more specific schema for them.
 *
 * Instead we send those values next to the JSON payload and put them back on the receiving side.
 * Keeping them in a separate field (rather than marking them inside of the payload) means payloads
 * can't collide with markers, and peers which don't know the field yet still read the JSON payload.
 */
const path = Schema.Array(Schema.String)

export const NonJsonValue = Schema.Union([
  Schema.TaggedStruct('Undefined', { path }),
  Schema.TaggedStruct('Bytes', { path, bytes: Schema.Uint8Array }),
  Schema.TaggedStruct('Set', { path }),
  Schema.TaggedStruct('Map', { path }),
  Schema.TaggedStruct('Some', { path }),
  Schema.TaggedStruct('None', { path }),
  Schema.TaggedStruct('Date', { path }),
  Schema.TaggedStruct('BigInt', { path }),
  /** `NaN`, `Infinity` and `-Infinity` */
  Schema.TaggedStruct('NonFinite', { path, value: Schema.Number }),
])
export type NonJsonValue = typeof NonJsonValue.Type

/** Splits a value into its JSON part and the values JSON can't represent (parents before children). */
export const splitPayload = (value: unknown): { json: unknown; nonJson: ReadonlyArray<NonJsonValue> } => {
  const nonJson: NonJsonValue[] = []

  const visit = (value: unknown, path: ReadonlyArray<string>): unknown => {
    const visitItems = (items: ReadonlyArray<unknown>) => items.map((item, index) => visit(item, [...path, `${index}`]))

    if (value === undefined) {
      nonJson.push({ _tag: 'Undefined', path })
      return null
    }
    if (typeof value === 'bigint') {
      nonJson.push({ _tag: 'BigInt', path })
      return value.toString()
    }
    if (typeof value === 'number' && Number.isFinite(value) === false) {
      nonJson.push({ _tag: 'NonFinite', path, value })
      return null
    }
    if (typeof value !== 'object' || value === null) return value
    if (value instanceof Uint8Array) {
      nonJson.push({ _tag: 'Bytes', path, bytes: value })
      return null
    }
    if (value instanceof Date) {
      nonJson.push({ _tag: 'Date', path })
      return value.toJSON()
    }
    if (value instanceof Set) {
      nonJson.push({ _tag: 'Set', path })
      return visitItems([...value])
    }
    if (value instanceof Map) {
      nonJson.push({ _tag: 'Map', path })
      return visitItems([...value])
    }
    if (Option.isOption(value) === true) {
      if (Option.isNone(value) === true) {
        nonJson.push({ _tag: 'None', path })
        return null
      }
      nonJson.push({ _tag: 'Some', path })
      return visit(value.value, path)
    }
    if (Array.isArray(value) === true) return visitItems(value)
    // Objects with their own JSON representation keep it
    if ('toJSON' in value && typeof value.toJSON === 'function') return value

    const entries: [string, unknown][] = []
    for (const [key, child] of Object.entries(value)) {
      const json = visit(child, [...path, key])
      // Same as JSON: Peers which don't know about `nonJson` should see a missing key, not `null`
      if (child !== undefined) entries.push([key, json])
    }
    return Object.fromEntries(entries)
  }

  return { json: visit(value, []), nonJson }
}

/** Inverse of {@link splitPayload}. Takes ownership of `json`. */
export const joinPayload = (json: unknown, nonJson: ReadonlyArray<NonJsonValue>): unknown => {
  const root = { json }

  // Children come after their parents, so going backwards completes a collection before it's converted
  for (const entry of nonJson.toReversed()) {
    const keys = ['json', ...entry.path]
    const key = keys.pop()!
    const parent = keys.reduce<object>((container, key) => {
      const child = getOwn(container, key)
      if (typeof child !== 'object' || child === null) {
        throw new Error(`Invalid WebSocket payload: nothing at ${entry.path.join('.')}`)
      }
      return child
    }, root)

    // Not using an assignment as the path comes from the peer and could contain `__proto__`
    Object.defineProperty(parent, key, {
      value: restoreValue(entry, getOwn(parent, key)),
      configurable: true,
      enumerable: true,
      writable: true,
    })
  }

  return root.json
}

const getOwn = (container: object, key: string): unknown => Object.getOwnPropertyDescriptor(container, key)?.value

const restoreValue = (entry: NonJsonValue, json: any): unknown => {
  switch (entry._tag) {
    case 'Undefined':
      return undefined
    case 'Bytes':
      // Copied as the decoded bytes can be a view into the frame, but receivers might transfer the buffer
      return new Uint8Array(entry.bytes)
    case 'Set':
      return new Set(json)
    case 'Map':
      return new Map(json)
    case 'Some':
      return Option.some(json)
    case 'None':
      return Option.none()
    case 'Date':
      return new Date(json ?? Number.NaN)
    case 'BigInt':
      return BigInt(json)
    case 'NonFinite':
      return entry.value
  }
}
