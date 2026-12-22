/**
 * LiveStore config generator runner.
 *
 *   bun genie/generate.ts          regenerate every `*.genie.ts` target
 *   bun genie/generate.ts --check  fail (listing stale files) if any target is out of date
 *
 * Each `<target>.genie.ts` default-exports a `GenieOutput` (see `genie/lib/core.ts`). The runner
 * renders it, formats JSON/YAML with the repo's oxfmt config (so generated files match what
 * `oxfmt` would write) and prepends the generated-file header.
 */

import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import type { GenieOutput } from './lib/core.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const checkOnly = process.argv.includes('--check')

const main = async () => {
  const sources = findGenieSources(root)
  const results = await mapConcurrent(sources, 8, async (source) => {
    const target = source.slice(0, -'.genie.ts'.length)
    const content = await renderTarget(source)
    const current = existsSync(path.join(root, target)) === true ? readFileSync(path.join(root, target), 'utf8') : ''
    return { target, content, stale: current !== content }
  })
  const stale = results.filter((result) => result.stale === true)

  if (checkOnly === true) {
    if (stale.length > 0) {
      console.error(`Generated files are out of date:\n${stale.map((r) => `  - ${r.target}`).join('\n')}`)
      console.error('Edit the `.genie.ts` source, then run: dt genie:run')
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

/** Render one target: stringify, format with oxfmt where applicable, then add the header. */
const renderTarget = async (source: string): Promise<string> => {
  const module: { default?: GenieOutput<unknown> } = await import(pathToFileURL(path.join(root, source)).href)
  const output = module.default
  if (output === undefined || typeof output.stringify !== 'function') {
    throw new Error(`${source} must default-export a GenieOutput (an object with \`stringify\`)`)
  }
  const target = source.slice(0, -'.genie.ts'.length)
  const raw = output.stringify({ cwd: root, location: path.dirname(source) })
  const formatted = /\.(json|jsonc|ya?ml)$/.test(target) === true ? await formatWithOxfmt(target, raw) : raw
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

/** Format via oxfmt's stdin mode so `.oxfmtrc.json` (incl. its ignore patterns) applies to `target`. */
const formatWithOxfmt = (target: string, content: string) =>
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

/** Directories never containing generator sources. */
const SKIPPED_DIRS = new Set(['node_modules', '.git', '.devenv', '.direnv', 'repos', 'dist', 'tmp'])

const findGenieSources = (dir: string, rel = ''): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.isDirectory() === true) {
        return SKIPPED_DIRS.has(entry.name) === true ? [] : findGenieSources(path.join(dir, entry.name), relPath)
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

await main()
