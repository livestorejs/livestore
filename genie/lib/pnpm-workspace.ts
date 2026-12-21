/**
 * Root pnpm-workspace.yaml generation.
 *
 * Adapted from effect-utils (Apache-2.0): members are derived from the workspace packages' metadata
 * and settings are emitted in a fixed order, so the file layout is independent of source order.
 */

import type { GenieOutput } from './core.ts'
import { orderKeys } from './core.ts'
import { rootWorkspaceMembers, type WorkspacePackageLike } from './package-json.ts'
import { stringify } from './yaml.ts'

/** pnpm settings LiveStore sets (see https://pnpm.io/settings). */
export type PnpmSettings = {
  readonly overrides?: Readonly<Record<string, string>>
  readonly packageExtensions?: Readonly<Record<string, { readonly dependencies?: Readonly<Record<string, string>> }>>
  readonly peerDependencyRules?: { readonly allowedVersions?: Readonly<Record<string, string>> }
  readonly allowBuilds?: Readonly<Record<string, boolean>>
  readonly minimumReleaseAgeExclude?: readonly string[]
  readonly supportedArchitectures?: {
    readonly os?: readonly string[]
    readonly cpu?: readonly string[]
    readonly libc?: readonly string[]
  }
  readonly dedupePeerDependents?: boolean
  readonly strictPeerDependencies?: boolean
  readonly injectWorkspacePackages?: boolean
  readonly packageImportMethod?: 'auto' | 'hardlink' | 'copy' | 'clone' | 'clone-or-copy'
  readonly optimisticRepeatInstall?: boolean
  readonly verifyDepsBeforeRun?: boolean | 'install' | 'warn' | 'error' | 'prompt'
  readonly linkWorkspacePackages?: boolean
  readonly ignoreScripts?: boolean
  readonly sideEffectsCache?: boolean
  readonly verifyStoreIntegrity?: boolean
  readonly strictStorePkgContentCheck?: boolean
  readonly pmOnFail?: 'download' | 'error' | 'warn' | 'ignore'
}

/** Full pnpm-workspace.yaml data. */
export type PnpmWorkspaceData = PnpmSettings & { readonly packages: readonly string[] }

/** pnpm-workspace.yaml generators. */
export const pnpmWorkspaceYaml = {
  /** Root workspace: members derived from `packages` (plus `extraMembers` globs such as examples). */
  root: ({
    packages,
    extraMembers = [],
    repoName: _repoName,
    ...settings
  }: PnpmSettings & {
    packages: readonly WorkspacePackageLike[]
    repoName: string
    extraMembers?: readonly string[]
  }): GenieOutput<PnpmWorkspaceData> => {
    const data: PnpmWorkspaceData = { ...settings, packages: rootWorkspaceMembers({ packages, extraMembers }) }
    return { data, stringify: () => stringify(orderKeys(data, KEY_ORDER)) }
  },
}

/** Emitted key order (the order effect-utils' generator used). */
const KEY_ORDER = [
  'packages',
  'catalog',
  'catalogs',
  'overrides',
  'patchedDependencies',
  'allowUnusedPatches',
  'packageExtensions',
  'peerDependencyRules',
  'neverBuiltDependencies',
  'allowBuilds',
  'ignoredBuiltDependencies',
  'blockExoticSubdeps',
  'minimumReleaseAge',
  'minimumReleaseAgeExclude',
  'allowedDeprecatedVersions',
  'settings',
  'supportedArchitectures',
  'dedupePeerDependents',
  'autoInstallPeers',
  'strictPeerDependencies',
  'resolvePeersFromWorkspaceRoot',
  'hoist',
  'shamefullyHoist',
  'hoistPattern',
  'publicHoistPattern',
  'hoistingLimits',
  'nodeLinker',
  'enableGlobalVirtualStore',
  'injectWorkspacePackages',
  'storeDir',
  'packageImportMethod',
  'optimisticRepeatInstall',
  'verifyDepsBeforeRun',
  'linkWorkspacePackages',
  'preferWorkspacePackages',
  'ignoreDepScripts',
  'ignoreScripts',
  'sideEffectsCache',
  'sideEffectsCacheReadonly',
  'verifyStoreIntegrity',
  'strictStorePkgContentCheck',
  'scriptMissing',
  'pmOnFail',
  'saveWorkspaceProtocol',
  'sharedWorkspaceLockfile',
]
