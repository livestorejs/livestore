/**
 * package.json generation with workspace-aware dependency composition.
 *
 * Adapted from effect-utils (Apache-2.0): keeps the emitted format (`$genie` marker with the
 * workspace closure, syncpack-style field order, sorted exports and dependencies) and the
 * catalog `pick`/`peers`/`compose` helpers; drops the cross-repo and validation machinery.
 */

import { type GenieOutput, orderKeys, sortByKey, sortStrings } from './core.ts'

/** Version catalog: package name -> exact version, plus the composition helpers. */
export type Catalog<T extends Record<string, string>> = Readonly<T> & {
  /** Pick exact versions (for `dependencies` / `devDependencies`). */
  readonly pick: <K extends keyof T>(...keys: K[]) => { [P in K]: T[P] }
  /** Pick caret ranges (for `peerDependencies`). */
  readonly peers: <K extends keyof T>(...keys: K[]) => { [P in K]: string }
  /** Compose a package's dependencies from workspace packages and catalog entries. */
  readonly compose: (args: ComposeArgs) => PackageJsonComposition
}

/** Package exports entry: a path or a condition map. */
export type ExportsEntry = string | Readonly<Record<string, string>>

/** The package.json fields LiveStore generates. */
export type PackageJsonData = {
  readonly name?: string
  readonly version?: string
  readonly type?: 'module' | 'commonjs'
  readonly sideEffects?: boolean | readonly string[]
  readonly private?: boolean
  readonly description?: string
  readonly keywords?: readonly string[]
  readonly homepage?: string
  readonly license?: string
  readonly author?: string
  readonly repository?: { readonly type: string; readonly url: string; readonly directory?: string }
  readonly exports?: Readonly<Record<string, ExportsEntry>>
  readonly imports?: Readonly<Record<string, string>>
  readonly main?: string
  readonly module?: string
  readonly types?: string
  readonly bin?: string | Readonly<Record<string, string>>
  readonly files?: readonly string[]
  readonly scripts?: Readonly<Record<string, string>>
  readonly dependencies?: Readonly<Record<string, string>>
  readonly devDependencies?: Readonly<Record<string, string>>
  readonly peerDependencies?: Readonly<Record<string, string>>
  readonly peerDependenciesMeta?: Readonly<Record<string, { readonly optional?: boolean }>>
  readonly optionalDependencies?: Readonly<Record<string, string>>
  readonly engines?: Readonly<Record<string, string>>
  readonly publishConfig?: {
    readonly access?: 'public' | 'restricted'
    readonly exports?: Readonly<Record<string, ExportsEntry>>
    readonly [key: string]: unknown
  }
  readonly workspaces?: readonly string[]
  readonly packageManager?: string
}

/** Per-package extra members of its pnpm workspace closure (e.g. docs snippets). */
export type PnpmPackageClosureConfig = { readonly extraMemberPaths?: readonly string[] }

/** Where a package lives in the workspace. */
export type WorkspaceIdentity = {
  readonly repoName: string
  readonly memberPath: string
  readonly pnpmPackageClosure?: PnpmPackageClosureConfig
}

/** Workspace identity plus the workspace packages it depends on (recursively walkable). */
export type WorkspaceMetadata = WorkspaceIdentity & { readonly deps: readonly WorkspacePackageLike[] }

/** Non-emitted metadata of a composed package. */
export type WorkspaceMeta = { readonly workspace: WorkspaceMetadata }

/** Anything usable as a workspace dependency. */
export type WorkspacePackageLike = { readonly data: PackageJsonData; readonly meta: WorkspaceMeta }

/** A generated workspace package.json. */
export type WorkspacePackage<TData extends PackageJsonData = PackageJsonData> = GenieOutput<TData> & {
  readonly meta: WorkspaceMeta
}

type DependencyBucket = {
  readonly workspace?: readonly WorkspacePackageLike[]
  readonly external?: Readonly<Record<string, string>>
}

type ComposeArgs = {
  readonly workspace: WorkspaceIdentity
  readonly dependencies?: DependencyBucket
  readonly devDependencies?: DependencyBucket
  readonly peerDependencies?: DependencyBucket
  /**
   * `install` additionally installs the (non-optional) peer dependencies of every workspace
   * dependency at catalog versions, for leaf apps such as the docs site.
   */
  readonly mode?: 'manifest' | 'install'
}

/** Result of {@link Catalog.compose}; passed as the second argument of {@link packageJson}. */
export type PackageJsonComposition = {
  readonly dependencies: Readonly<Record<string, string>>
  readonly devDependencies: Readonly<Record<string, string>>
  readonly peerDependencies: Readonly<Record<string, string>>
  readonly workspace: WorkspaceMetadata
}

/** Define a version catalog. Later spreads win, as in a plain object literal. */
export const defineCatalog = <const T extends Record<string, string>>(versions: T): Catalog<T> => {
  const catalog: Record<string, string> = { ...versions }
  const helpers = {
    pick: (...keys: string[]) => Object.fromEntries(keys.map((key) => [key, catalog[key]])),
    peers: (...keys: string[]) => Object.fromEntries(keys.map((key) => [key, peerRange(`${catalog[key]}`)])),
    compose: (args: ComposeArgs) => compose(catalog, args),
  }
  // Non-enumerable so spreading or iterating a catalog only yields versions.
  for (const [key, value] of Object.entries(helpers)) Object.defineProperty(catalog, key, { value })
  return Object.freeze(catalog) as unknown as Catalog<T>
}

const genieMarker = { source: 'package.json.genie.ts', warning: 'DO NOT EDIT - changes will be overwritten' }

/**
 * Generate a workspace package's package.json from its fields and a {@link Catalog.compose} result.
 * The marker records the package's workspace closure, which Nix package preparation reads.
 */
export const packageJson = Object.assign(
  <const TData extends PackageJsonData>(
    data: TData,
    composition: PackageJsonComposition,
  ): WorkspacePackage<TData & PackageJsonData> => {
    const effectiveData = {
      ...data,
      ...nonEmpty('dependencies', composition.dependencies),
      ...nonEmpty('devDependencies', composition.devDependencies),
      ...nonEmpty('peerDependencies', composition.peerDependencies),
    }
    const meta: WorkspaceMeta = { workspace: composition.workspace }
    return {
      data: effectiveData,
      meta,
      stringify: () =>
        renderPackageJson(effectiveData, {
          ...genieMarker,
          workspaceClosureDirs: workspaceClosureDirs(composition.workspace),
        }),
    }
  },
  {
    /** Root package.json listing the workspace members derived from the given packages. */
    aggregateFromPackages: (args: AggregateArgs) => aggregateFromPackages(args),
  },
)

/** Repo-relative directories a package needs to install: itself plus its transitive workspace deps. */
export const workspaceClosureDirs = (workspace: WorkspaceMetadata): string[] =>
  sortStrings([
    workspace.memberPath,
    ...collectMembers(workspace.deps),
    ...(workspace.pnpmPackageClosure?.extraMemberPaths ?? []),
  ])

/** Root workspace member paths reachable from `packages`, plus `extraMembers`, sorted. */
export const rootWorkspaceMembers = ({
  packages,
  extraMembers = [],
}: {
  packages: readonly WorkspacePackageLike[]
  extraMembers?: readonly string[]
}): string[] => sortStrings([...collectMembers(packages), ...extraMembers])

/** Arguments of {@link packageJson.aggregateFromPackages}. */
type AggregateArgs = {
  readonly packages: readonly WorkspacePackageLike[]
  readonly name: string
  readonly repoName: string
  readonly extraMembers?: readonly string[]
  readonly packageManager?: string
}

const aggregateFromPackages = ({
  packages,
  name,
  extraMembers = [],
  packageManager = 'pnpm@12.17.0',
}: AggregateArgs): GenieOutput<AggregateData> => {
  const data = {
    name,
    private: true as const,
    packageManager,
    workspaces: rootWorkspaceMembers({ packages, extraMembers }),
  }
  return { data, stringify: () => renderPackageJson(data, genieMarker) }
}

/** Root package.json emitted by {@link aggregateFromPackages}. */
type AggregateData = {
  readonly name: string
  readonly private: true
  readonly packageManager: string
  readonly workspaces: readonly string[]
}

/** Field order of emitted manifests (syncpack `sortFirst` convention); other fields follow sorted. */
const FIELD_ORDER = [
  '$genie',
  'name',
  'version',
  'type',
  'sideEffects',
  'private',
  'description',
  'keywords',
  'homepage',
  'bugs',
  'license',
  'author',
  'contributors',
  'repository',
  'exports',
  'imports',
  'main',
  'module',
  'types',
  'typings',
  'bin',
  'files',
  'scripts',
  'dependencies',
  'dependenciesMeta',
  'devDependencies',
  'peerDependencies',
  'peerDependenciesMeta',
  'optionalDependencies',
  'bundledDependencies',
  'engines',
  'os',
  'cpu',
  'publishConfig',
  'workspaces',
  'pnpm',
  'patchedDependencies',
  'resolutions',
]

/** Export condition order (syncpack `sortExports` convention). */
const EXPORT_CONDITION_ORDER = [
  'types',
  'workerd',
  'browser',
  'worker',
  'node-addons',
  'node',
  'bun',
  'react-native',
  'import',
  'require',
  'development',
  'production',
  'default',
]

const renderPackageJson = (data: PackageJsonData, marker: Record<string, unknown>): string => {
  const normalized = {
    $genie: marker,
    ...data,
    exports: data.exports === undefined ? undefined : sortExports(data.exports),
    dependencies: data.dependencies === undefined ? undefined : sortByKey(data.dependencies),
    devDependencies: data.devDependencies === undefined ? undefined : sortByKey(data.devDependencies),
    peerDependencies: data.peerDependencies === undefined ? undefined : sortByKey(data.peerDependencies),
    optionalDependencies: data.optionalDependencies === undefined ? undefined : sortByKey(data.optionalDependencies),
  }
  const known = new Set(FIELD_ORDER)
  const rest = Object.keys(normalized)
    .filter((key) => known.has(key) === false)
    .toSorted()
  return `${JSON.stringify(orderKeys(normalized, [...FIELD_ORDER, ...rest]), null, 2)}\n`
}

/** `.` first, then subpaths alphabetically; conditions in {@link EXPORT_CONDITION_ORDER}. */
const sortExports = (exports: Readonly<Record<string, ExportsEntry>>): Record<string, ExportsEntry> =>
  Object.fromEntries(
    Object.keys(exports)
      .toSorted((a, b) => (a === '.' ? -1 : b === '.' ? 1 : a.localeCompare(b)))
      .map((key) => {
        const entry = exports[key]!
        if (typeof entry === 'string') return [key, entry]
        const known = new Set(EXPORT_CONDITION_ORDER)
        const rest = Object.keys(entry)
          .filter((condition) => known.has(condition) === false)
          .toSorted()
        return [key, orderKeys(entry, [...EXPORT_CONDITION_ORDER, ...rest])]
      }),
  )

/** A prerelease peer is pinned exactly: caret ranges do not match other prereleases. */
const singlePrereleasePeer = /^\^?(\d+\.\d+\.\d+-[0-9A-Za-z.-]+(?:\+[0-9A-Za-z.-]+)?)$/

const peerRange = (version: string) => {
  const prerelease = singlePrereleasePeer.exec(version)?.[1]
  if (prerelease !== undefined) return prerelease
  return version.startsWith('^') === true ? version : `^${version}`
}

const compose = (catalog: Readonly<Record<string, string>>, args: ComposeArgs): PackageJsonComposition => {
  const runtimeWorkspace = args.dependencies?.workspace ?? []
  const devWorkspace = args.devDependencies?.workspace ?? []
  const peerWorkspace = args.peerDependencies?.workspace ?? []
  const workspaceDeps = (packages: readonly WorkspacePackageLike[]) =>
    Object.fromEntries(packages.flatMap((pkg) => (pkg.data.name === undefined ? [] : [[pkg.data.name, 'workspace:^']])))
  const runtimeWorkspaceDeps = workspaceDeps(runtimeWorkspace)
  const devWorkspaceDeps = workspaceDeps(devWorkspace)
  const inheritedPeers =
    args.mode === 'install'
      ? inheritedPeerInstalls({
          catalog,
          packages: [...runtimeWorkspace, ...devWorkspace, ...peerWorkspace],
          workspaceDepNames: new Set([...Object.keys(runtimeWorkspaceDeps), ...Object.keys(devWorkspaceDeps)]),
        })
      : {}

  return {
    dependencies: { ...args.dependencies?.external, ...inheritedPeers, ...runtimeWorkspaceDeps },
    devDependencies: { ...args.devDependencies?.external, ...devWorkspaceDeps },
    peerDependencies: Object.fromEntries(
      [
        ...peerWorkspace.flatMap((pkg) =>
          Object.entries(pkg.data.peerDependencies ?? {}).map(
            ([name, range]) => [name, singlePrereleasePeer.exec(range)?.[1] ?? range] as const,
          ),
        ),
        ...Object.entries(args.peerDependencies?.external ?? {}).map(
          ([name, version]) => [name, peerRange(version)] as const,
        ),
      ].toSorted(([a], [b]) => a.localeCompare(b)),
    ),
    workspace: { ...args.workspace, deps: [...runtimeWorkspace, ...devWorkspace, ...peerWorkspace] },
  }
}

/** Non-optional peers of all transitive workspace deps, installed at catalog versions. */
const inheritedPeerInstalls = ({
  catalog,
  packages,
  workspaceDepNames,
}: {
  catalog: Readonly<Record<string, string>>
  packages: readonly WorkspacePackageLike[]
  workspaceDepNames: ReadonlySet<string>
}): Record<string, string> => {
  const installs = new Map<string, string>()
  const visited = new Set<string>()
  const visit = (pkgs: readonly WorkspacePackageLike[]) => {
    for (const pkg of pkgs) {
      if (visited.has(pkg.meta.workspace.memberPath) === true) continue
      visited.add(pkg.meta.workspace.memberPath)
      for (const name of Object.keys(pkg.data.peerDependencies ?? {})) {
        if (workspaceDepNames.has(name) === true || pkg.data.peerDependenciesMeta?.[name]?.optional === true) continue
        const version = catalog[name]
        if (version === undefined) throw new Error(`Catalog is missing an install version for inherited peer "${name}"`)
        installs.set(name, version)
      }
      visit(pkg.meta.workspace.deps)
    }
  }
  visit(packages)
  return Object.fromEntries([...installs].toSorted(([a], [b]) => a.localeCompare(b)))
}

/** Member paths of all transitive workspace dependencies (each package visited once). */
const collectMembers = (deps: readonly WorkspacePackageLike[], visited = new Set<string>()): string[] =>
  deps.flatMap((dep) => {
    if (visited.has(dep.meta.workspace.memberPath) === true) return []
    visited.add(dep.meta.workspace.memberPath)
    return [dep.meta.workspace.memberPath, ...collectMembers(dep.meta.workspace.deps, visited)]
  })

const nonEmpty = <K extends string>(key: K, value: Readonly<Record<string, string>>) =>
  Object.keys(value).length === 0 ? {} : ({ [key]: value } as { [P in K]: Readonly<Record<string, string>> })
