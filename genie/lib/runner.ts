/**
 * Config generator runner, shared by core's `genie/generate.ts` and by repositories that consume
 * core's generator through a checkout (livestore-contrib's `genie/generate.ts`).
 *
 * Each `<target>.genie.ts` under `root` default-exports a {@link GenieOutput}. The runner renders
 * it, formats JSON/YAML with the root's oxfmt config (so generated files match what `oxfmt` would
 * write) and prepends the generated-file header. In check mode it only reports stale targets.
 */

import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import type { GenieOutput } from './core.ts'

/** Options for {@link runGenie}. */
export type GenieRunOptions = {
  /** Absolute repository root: sources are discovered below it and targets are written relative to it. */
  readonly root: string
  /** Report stale targets and exit non-zero instead of writing them. */
  readonly check: boolean
  /** Command printed when check mode finds stale targets, e.g. `dt genie:run`. */
  readonly regenerateHint: string
  /**
   * Directory names skipped during source discovery, on top of the defaults (`node_modules`,
   * `.git`, `.devenv`, `.direnv`, `repos`, `dist`, `tmp`). `repos` is always skipped because it
   * holds checkouts of other repositories, whose sources they render themselves.
   */
  readonly extraSkippedDirs?: readonly string[]
}

/** Render every `*.genie.ts` target below `root`, writing stale ones (or failing on them in check mode). */
export const runGenie = async ({ root, check, regenerateHint, extraSkippedDirs = [] }: GenieRunOptions) => {
  const skippedDirs = new Set([...defaultSkippedDirs, ...extraSkippedDirs])
  const sources = findGenieSources({ root, skippedDirs })
  const results = await mapConcurrent(sources, 8, async (source) => {
    const target = source.slice(0, -'.genie.ts'.length)
    const content = await renderTarget(root, source)
    const current = existsSync(path.join(root, target)) === true ? readFileSync(path.join(root, target), 'utf8') : ''
    return { target, content, stale: current !== content }
  })
  const stale = results.filter((result) => result.stale === true)

  if (check === true) {
    if (stale.length > 0) {
      console.error(`Generated files are out of date:\n${stale.map((r) => `  - ${r.target}`).join('\n')}`)
      console.error(`Edit the \`.genie.ts\` source, then run: ${regenerateHint}`)
      process.exit(1)
    }
    console.log(`genie: ${results.length} generated files up to date`)
    return
  }

  for (const { target, content } of stale) {
    // Shell scripts are executed directly by CI, so keep them executable.
    writeFileSync(path.join(root, target), content, target.endsWith('.sh') === true ? { mode: 0o755 } : {})
    console.log(`genie: wrote ${target}`)
  }
  console.log(`genie: ${results.length} generated files (${stale.length} updated)`)
}

/** Directories never containing generator sources of the repository being rendered. */
const defaultSkippedDirs = ['node_modules', '.git', '.devenv', '.direnv', 'repos', 'dist', 'tmp'] as const

/** Render one target: stringify, format with oxfmt where applicable, then add the header. */
const renderTarget = async (root: string, source: string): Promise<string> => {
  const module: { default?: GenieOutput<unknown> } = await import(pathToFileURL(path.join(root, source)).href)
  const output = module.default
  if (output === undefined || typeof output.stringify !== 'function') {
    throw new Error(`${source} must default-export a GenieOutput (an object with \`stringify\`)`)
  }
  const target = source.slice(0, -'.genie.ts'.length)
  const raw = output.stringify({ cwd: root, location: path.dirname(source) })
  const formatted = /\.(json|jsonc|ya?ml)$/.test(target) === true ? await formatWithOxfmt(root, target, raw) : raw
  return addHeader(formatted, headerFor(target, path.basename(source)))
}

/**
 * Header convention of the committed outputs. Strict JSON cannot carry comments, so JSON files are
 * marked through their content instead (e.g. the `$genie` key of package.json files).
 */
const headerFor = (target: string, sourceFile: string): string => {
  const basename = path.basename(target)
  const ext = path.extname(target)
  if (ext === '.json' && basename.startsWith('tsconfig') === false) return ''
  if (ext === '.yml' || ext === '.yaml' || ext === '.sh') {
    return `# Generated file - DO NOT EDIT\n# Source: ${sourceFile}\n\n`
  }
  return `// Generated file - DO NOT EDIT\n// Source: ${sourceFile}\n`
}

/** Prepend the header, keeping a `#!` line first (a shebang is only valid as the first bytes). */
const addHeader = (content: string, header: string): string => {
  if (content.startsWith('#!') === false) return header + content
  const newline = content.indexOf('\n')
  return newline < 0 ? `${content}\n${header}` : content.slice(0, newline + 1) + header + content.slice(newline + 1)
}

/** Format via oxfmt's stdin mode so the root `.oxfmtrc.json` (incl. its ignore patterns) applies to `target`. */
const formatWithOxfmt = (root: string, target: string, content: string) =>
  new Promise<string>((resolve, reject) => {
    const child = spawn(
      path.join(root, 'node_modules/.bin/oxfmt'),
      ['-c', path.join(root, '.oxfmtrc.json'), '--stdin-filepath', path.join(root, target)],
      { stdio: ['pipe', 'pipe', 'inherit'] },
    )
    let stdout = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) reject(new Error(`oxfmt failed (exit ${code}) for ${target}`))
      // oxfmt echoes ignored files unchanged; empty output means it could not parse the input.
      else resolve(stdout === '' ? content : stdout)
    })
    child.stdin.end(content)
  })

/** Repo-relative paths of all `*.genie.ts` sources, in a stable (sorted) order. */
const findGenieSources = ({
  root,
  skippedDirs,
  rel = '',
}: {
  root: string
  skippedDirs: ReadonlySet<string>
  rel?: string
}): string[] =>
  readdirSync(rel === '' ? root : path.join(root, rel), { withFileTypes: true })
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.isDirectory() === true) {
        return skippedDirs.has(entry.name) === true ? [] : findGenieSources({ root, skippedDirs, rel: relPath })
      }
      return entry.isFile() === true && entry.name.endsWith('.genie.ts') === true ? [relPath] : []
    })

const mapConcurrent = async <A, B>(items: readonly A[], limit: number, fn: (item: A) => Promise<B>) => {
  const results: B[] = Array.from({ length: items.length })
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await fn(items[index]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}
