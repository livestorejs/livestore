/**
 * Minimal YAML stringifier for the subset used by pnpm-workspace.yaml and GitHub workflows.
 * Output is post-formatted by oxfmt, so this only needs to be valid and stable.
 *
 * Adapted from effect-utils (Apache-2.0). A `$comment` key on an object renders as a YAML comment
 * before its content (used to annotate SHA-pinned actions with their release tag).
 */

/** Object key rendered as a YAML comment instead of a mapping entry. */
export const COMMENT_KEY = '$comment'

/** Stringify a top-level mapping; top-level entries are separated by blank lines. */
export const stringify = (value: object): string => {
  const entries = visibleEntries(value)
  const lines = entries.map(([key, entry]) => renderEntry({ key: quoteKey(key), value: entry, indent: 0 }))
  return commentLines(value, 0) + lines.join('\n\n') + '\n'
}

const INDENT = '  '
/** Inline arrays longer than this are wrapped (oxfmt re-wraps anyway; this keeps output parseable). */
const MAX_LINE_WIDTH = 100

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Array.isArray(value) === false

const visibleEntries = (value: object) =>
  Object.entries(value).filter(([key, entry]) => entry !== undefined && key !== COMMENT_KEY)

const commentLines = (value: object, indent: number) => {
  const comment = (value as Record<string, unknown>)[COMMENT_KEY]
  if (typeof comment !== 'string') return ''
  return `${comment
    .split('\n')
    .map((line) => `${INDENT.repeat(indent)}# ${line}`)
    .join('\n')}\n`
}

/** A string consisting of exactly one `${{ … }}` expression can stay unquoted in block context. */
const isPureExpression = (str: string) => {
  const trimmed = str.trim()
  return trimmed.startsWith('${{') && trimmed.endsWith('}}') && trimmed.indexOf('${{', 3) === -1
}

const needsQuoting = (str: string, flow = false) =>
  str === '' ||
  str === 'true' ||
  str === 'false' ||
  str === 'null' ||
  /^\d+(\.\d+)?$/.test(str) ||
  // In flow sequences `{{` would start a nested flow mapping.
  str.includes('${{') ||
  /^[{[\]!@#%&*|>?]/.test(str) ||
  /[:#]/.test(str) ||
  str.includes('\n') ||
  // In flow context `{}[],` are structural delimiters.
  (flow === true && /[{}[\],]/.test(str))

const quoteKey = (key: string) => (needsQuoting(key) === true ? `"${key}"` : key)

const quoteString = (str: string, indent: number, flow = false): string => {
  if (str.includes('\n') === true) {
    const prefix = INDENT.repeat(indent)
    return `|\n${str
      .split('\n')
      .map((line) => (line === '' ? '' : prefix + line))
      .join('\n')}`
  }
  if (needsQuoting(str, flow) === false) return str
  return str.includes("'") === true ? `"${str.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : `'${str}'`
}

const isScalar = (item: unknown) => typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean'
const isInlineArray = (arr: readonly unknown[]) => arr.length <= 5 && arr.every(isScalar)
const flowItem = (item: unknown, indent: number) =>
  typeof item === 'string' ? quoteString(item, indent, true) : String(item)
const inlineArrayLength = (arr: readonly unknown[]) => 2 + arr.map((item) => flowItem(item, 0)).join(', ').length

const stringifyValue = (value: unknown, indent: number): string => {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  if (typeof value === 'string') return isPureExpression(value) === true ? value : quoteString(value, indent)
  if (Array.isArray(value) === true) {
    if (value.length === 0) return '[]'
    if (isInlineArray(value) === true) return `[${value.map((item) => flowItem(item, indent)).join(', ')}]`
    const prefix = INDENT.repeat(indent)
    return value.map((item) => `\n${prefix}- ${stringifyValue(item, indent + 1).trimStart()}`).join('')
  }
  if (isRecord(value) === true) {
    const entries = visibleEntries(value)
    if (entries.length === 0) return '{}'
    const lines = entries.map(([key, entry]) => renderEntry({ key: quoteKey(key), value: entry, indent }))
    return commentLines(value, indent) + lines.join('\n')
  }
  return JSON.stringify(value) ?? 'null'
}

/** Render `key: value` at `indent`, choosing block, dash-list or (wrapped) inline-array layout. */
const renderEntry = ({ key, value, indent }: { key: string; value: unknown; indent: number }): string => {
  const prefix = INDENT.repeat(indent)
  const rendered = stringifyValue(value, indent + 1)
  if (isRecord(value) === true && Object.keys(value).length > 0) return `${prefix}${key}:\n${rendered}`
  if (Array.isArray(value) === true && value.length > 0) {
    if (isInlineArray(value) === false) return `${prefix}${key}:${rendered}`
    if (indent * INDENT.length + key.length + 2 + inlineArrayLength(value) > MAX_LINE_WIDTH) {
      if ((indent + 2) * INDENT.length + inlineArrayLength(value) > MAX_LINE_WIDTH) {
        const itemIndent = INDENT.repeat(indent + 2)
        const items = value.map((item) => `${itemIndent}${flowItem(item, indent + 2)},`).join('\n')
        return `${prefix}${key}:\n${prefix}${INDENT}[\n${items}\n${prefix}${INDENT}]`
      }
      return `${prefix}${key}:\n${prefix}${INDENT}${rendered}`
    }
  }
  return `${prefix}${key}: ${rendered}`
}
