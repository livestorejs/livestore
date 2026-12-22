/**
 * Core types and generic artifact kinds of LiveStore's config generator.
 *
 * Every `*.genie.ts` file default-exports a {@link GenieOutput}: typed `data` (so other generator
 * files can compose with it) plus a `stringify` that renders the target file's body. The runner
 * (`genie/generate.ts`) formats that body and adds the generated-file header.
 */

import { readFileSync } from 'node:fs'

/** Context passed to {@link GenieOutput.stringify}. */
export type GenieContext = {
  /** Absolute path of the repository root. */
  readonly cwd: string
  /** Repo-relative directory of the `.genie.ts` file (`.` for the root). */
  readonly location: string
}

/** What a `.genie.ts` file default-exports. */
export type GenieOutput<TData> = {
  /** Structured source data, available to other generator files. */
  readonly data: TData
  /** Renders the target file body (without the generated-file header). */
  readonly stringify: (ctx: GenieContext) => string
}

/** A JSON file rendered from plain data. */
export const jsonArtifact = <const TData>({ data }: { data: TData }): GenieOutput<TData> => ({
  data,
  stringify: () => `${JSON.stringify(data, null, 2)}\n`,
})

/**
 * A text file whose body is kept verbatim in a template (used for CI helper scripts that are
 * content, not data). Read lazily so importing a generator has no filesystem side effects.
 */
export const textFileArtifact = (templateUrl: URL): GenieOutput<string> => {
  const read = () => {
    const content = readFileSync(templateUrl, 'utf8')
    return content.endsWith('\n') === true ? content : `${content}\n`
  }
  return {
    get data() {
      return read()
    },
    stringify: read,
  }
}

/**
 * Render a JSON object whose known keys come first in `keyOrder`, followed by any other keys in
 * insertion order. Config generators use this so the file layout does not depend on how a
 * `.genie.ts` source happens to order its object literal.
 */
export const orderedJson = (value: object, keyOrder: readonly string[]): string =>
  `${JSON.stringify(orderKeys(value, keyOrder), null, 2)}\n`

/** Reorder an object's keys: `keyOrder` first (when present), then the rest in insertion order. */
export const orderKeys = (value: object, keyOrder: readonly string[]): Record<string, unknown> => {
  const entries = Object.entries(value).filter(([, entry]) => entry !== undefined)
  const known = new Set(keyOrder)
  const byKey = new Map(entries)
  return Object.fromEntries([
    ...keyOrder.filter((key) => byKey.has(key)).map((key) => [key, byKey.get(key)] as const),
    ...entries.filter(([key]) => known.has(key) === false),
  ])
}

/** Sort, deduplicate strings with `localeCompare` (the ordering all committed outputs use). */
export const sortStrings = (values: Iterable<string>): string[] =>
  [...new Set(values)].toSorted((a, b) => a.localeCompare(b))

/** Sort an object's entries by key with `localeCompare`. */
export const sortByKey = <T>(record: Readonly<Record<string, T>>): Record<string, T> =>
  Object.fromEntries(Object.entries(record).toSorted(([a], [b]) => a.localeCompare(b)))
