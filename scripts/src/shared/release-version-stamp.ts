import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import semver from 'semver'

import { Effect } from '@livestore/utils/effect'

/**
 * Runs `use` with every generated package manifest stamped to the release `version`, then
 * restores the manifests byte-for-byte, even when `use` fails.
 *
 * The committed manifests are generated from `release/version.json`. Publishing a snapshot or
 * release needs them to carry the version being published, so the manifests are stamped in
 * place for the duration of packing rather than regenerated.
 */
export const withReleaseVersionStamp = <A, E, R>(
  { cwd, version }: { cwd: string; version: string },
  use: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => stampReleaseVersion({ cwd, version })),
    () => use,
    (originals) =>
      Effect.sync(() => {
        for (const [file, content] of originals) {
          if (fs.readFileSync(file, 'utf8') !== content) fs.writeFileSync(file, content)
        }
      }),
  )

/**
 * Stamps `version` into the generated manifests and returns the original contents of all of
 * them, so later in-place edits (e.g. snapshot dependency pinning) are restored too.
 *
 * Two fields carry the release version:
 * - `version` of every published `@livestore/*` package still on the development version
 * - exact `@livestore/devtools-vite` specs, since DevTools is repacked to the release version
 */
export const stampReleaseVersion = ({ cwd, version }: { cwd: string; version: string }): Map<string, string> => {
  const developmentVersion = readDevelopmentVersion(cwd)
  const originals = new Map<string, string>()

  for (const file of listGeneratedManifests(cwd)) {
    const content = fs.readFileSync(file, 'utf8')
    originals.set(file, content)

    const manifest = JSON.parse(content) as Manifest
    let changed = false

    if (
      manifest.private !== true &&
      manifest.name?.startsWith('@livestore/') === true &&
      manifest.version === developmentVersion
    ) {
      manifest.version = version
      changed = true
    }

    for (const field of dependencyFields) {
      const dependencies = manifest[field]
      const spec = dependencies?.['@livestore/devtools-vite']
      if (dependencies === undefined || spec === undefined || semver.valid(spec) === null) continue
      dependencies['@livestore/devtools-vite'] = version
      changed = true
    }

    if (changed === true) fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
  }

  return originals
}

const dependencyFields = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const

type Manifest = {
  name?: string
  version?: string
  private?: boolean
  $genie?: unknown
} & Partial<Record<(typeof dependencyFields)[number], Record<string, string>>>

const readDevelopmentVersion = (cwd: string): string =>
  (JSON.parse(fs.readFileSync(path.join(cwd, 'release/version.json'), 'utf8')) as { version: string }).version

/** Tracked `package.json` files that carry the generator marker. */
const listGeneratedManifests = (cwd: string): string[] =>
  execFileSync('git', ['ls-files', '-z', '--', ':(glob)**/package.json'], { cwd, encoding: 'utf8' })
    .split('\0')
    .filter((file) => file !== '')
    .map((file) => path.join(cwd, file))
    .filter((file) => (JSON.parse(fs.readFileSync(file, 'utf8')) as Manifest).$genie !== undefined)
