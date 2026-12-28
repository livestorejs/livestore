/**
 * LiveStore config generator runner.
 *
 *   bun genie/generate.ts          regenerate every `*.genie.ts` target
 *   bun genie/generate.ts --check  fail (listing stale files) if any target is out of date
 *
 * Each `<target>.genie.ts` default-exports a `GenieOutput` (see `genie/lib/core.ts`); rendering,
 * oxfmt formatting and the generated-file header live in `genie/lib/runner.ts`.
 */

import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { runGenie } from './lib/runner.ts'

await runGenie({
  root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  check: process.argv.includes('--check'),
  regenerateHint: 'dt genie:run',
})
