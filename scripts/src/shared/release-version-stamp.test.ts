import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { Effect } from '@livestore/utils/effect'

import { stampReleaseVersion, withReleaseVersionStamp } from './release-version-stamp.ts'

const genie = { source: 'package.json.genie.ts' }

const setupRepo = () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'release-version-stamp-'))
  const write = (file: string, data: unknown) => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
    fs.writeFileSync(path.join(cwd, file), `${JSON.stringify(data, null, 2)}\n`)
  }
  write('release/version.json', { version: '0.5.1' })
  write('packages/a/package.json', { $genie: genie, name: '@livestore/a', version: '0.5.1' })
  write('packages/private/package.json', { $genie: genie, name: '@livestore/private', version: '0.5.1', private: true })
  write('tests/x/package.json', {
    $genie: genie,
    name: '@local/x',
    version: '0.0.0',
    devDependencies: { '@livestore/devtools-vite': '0.5.1', '@livestore/a': 'workspace:*' },
  })
  write('examples/y/package.json', { name: 'y', dependencies: { '@livestore/devtools-vite': '0.5.1' } })
  execFileSync('git', ['init', '-q'], { cwd })
  execFileSync('git', ['add', '-A'], { cwd })
  const read = (file: string) => JSON.parse(fs.readFileSync(path.join(cwd, file), 'utf8'))
  return { cwd, read }
}

describe('stampReleaseVersion', () => {
  it('stamps published packages and DevTools specs in generated manifests only', () => {
    const { cwd, read } = setupRepo()
    stampReleaseVersion({ cwd, version: '0.6.0-dev.1' })

    expect(read('packages/a/package.json').version).toBe('0.6.0-dev.1')
    expect(read('packages/private/package.json').version).toBe('0.5.1')
    expect(read('tests/x/package.json').devDependencies).toEqual({
      '@livestore/devtools-vite': '0.6.0-dev.1',
      '@livestore/a': 'workspace:*',
    })
    expect(read('examples/y/package.json').dependencies['@livestore/devtools-vite']).toBe('0.5.1')
  })

  it('restores every generated manifest byte-for-byte, also after a failure', async () => {
    const { cwd } = setupRepo()
    const manifest = path.join(cwd, 'packages/a/package.json')
    const before = fs.readFileSync(manifest, 'utf8')

    const exit = await Effect.runPromiseExit(
      withReleaseVersionStamp(
        { cwd, version: '0.6.0' },
        Effect.gen(function* () {
          expect(fs.readFileSync(manifest, 'utf8')).toContain('"version": "0.6.0"')
          return yield* Effect.fail('pack failed')
        }),
      ),
    )

    expect(exit._tag).toBe('Failure')
    expect(fs.readFileSync(manifest, 'utf8')).toBe(before)
  })
})
