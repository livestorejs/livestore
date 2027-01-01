/**
 * LiveStore monorepo generator configuration: the shared catalog, package and tsconfig defaults,
 * pnpm policy and CI setup used by the `*.genie.ts` sources (rendered by `genie/generate.ts`).
 *
 * ## Design Decisions
 *
 * ### Examples are not managed by genie
 * The `examples/` directory is intentionally excluded from genie management.
 * Examples must remain standalone and self-contained so users can copy them
 * directly without any genie dependencies or monorepo-specific configuration.
 * Each example has its own package.json, tsconfig.json, etc. that are manually
 * maintained to reflect what a real user project would look like.
 */

import { readFileSync } from 'node:fs'

import { effectV4Catalog, livestoreOnlyCatalog, livestoreWorkspaceCatalog } from './external.ts'
import {
  cachixCliBuildStep,
  cachixStep,
  checkoutStep,
  installNixStep,
  namespaceRunner as namespaceRunnerLabels,
} from './lib/ci-steps.ts'
import { denoStep, playwrightSteps, pnpmInstallSteps, toolchainSteps, workspacePathStep } from './lib/ci-toolchain.ts'
import { defineCatalog, type PnpmPackageClosureConfig, type WorkspaceIdentity } from './lib/package-json.ts'
import type { PnpmSettings } from './lib/pnpm-workspace.ts'
import { livestoreCurrentPackageNames, type LivestorePackageName } from './repo-topology.ts'

export { githubRuleset, oxfmtConfig, oxlintConfig, tsconfigJson } from './lib/config-files.ts'
export { runTask } from './lib/ci-toolchain.ts'
export { bashShellDefaults, githubWorkflow } from './lib/github-workflow.ts'
export { packageJson } from './lib/package-json.ts'
export { pnpmWorkspaceYaml } from './lib/pnpm-workspace.ts'

// =============================================================================
// TypeScript Configuration
// =============================================================================

/** Browser lib set. TypeScript 6 folds the DOM iterable and async-iterable declarations into DOM. */
export const domLib = ['ES2024', 'DOM'] as const

/** React JSX configuration */
export const reactJsx = { jsx: 'react-jsx' as const }

/**
 * Shared compiler options. Options that match TypeScript defaults are omitted so generated
 * tsconfigs only carry LiveStore-specific intent.
 */
export const baseTsconfigCompilerOptions = {
  target: 'ES2024',
  lib: ['ES2024'],
  module: 'NodeNext',
  allowImportingTsExtensions: true,
  rewriteRelativeImportExtensions: true,
  resolveJsonModule: true,
  declaration: true,
  declarationMap: true,
  sourceMap: true,
  outDir: 'dist',
  noUncheckedIndexedAccess: true,
  exactOptionalPropertyTypes: true,
  noImplicitReturns: true,
  noFallthroughCasesInSwitch: true,
  noImplicitOverride: true,
  isolatedModules: true,
  erasableSyntaxOnly: true,
  verbatimModuleSyntax: true,
  skipLibCheck: true,
  // Full-strict Effect-LSP gate: Effect warnings AND suggestions fail `tsgo --build`, not just errors.
  // The internal @livestore/utils duplicate-package diagnostics are an LSP workspace-resolution
  // artifact (not real duplication), so they are allowed.
  plugins: [
    {
      name: '@effect/language-service',
      ignoreEffectWarningsInTscExitCode: false,
      ignoreEffectSuggestionsInTscExitCode: false,
      ignoreEffectErrorsInTscExitCode: false,
      includeSuggestionsInTsc: true,
      pipeableMinArgCount: 2,
      diagnosticSeverity: {
        missedPipeableOpportunity: 'warning',
        schemaUnionOfLiterals: 'warning',
        anyUnknownInErrorContext: 'warning',
        preferSchemaOverJson: 'warning',
      },
      allowedDuplicatedPackages: ['@livestore/utils'],
    },
  ],
} as const

/** Package tsconfig compiler options: sources live in `src/`, build output in `dist/`. */
export const packageTsconfigCompilerOptions = {
  composite: true,
  rootDir: './src',
  outDir: './dist',
  tsBuildInfoFile: './dist/.tsbuildinfo',
} as const

/** Standard package tsconfig exclude patterns.
 * Excludes node_modules and dist to avoid type-checking copied local packages.
 * Also excludes *.genie.ts files which are only used by the generator, not tsc.
 */
export const packageTsconfigExclude = ['node_modules', '**/dist', '**/node_modules/.pnpm', '**/*.genie.ts'] as const

// =============================================================================
// Catalog & Workspace
// =============================================================================

const releaseVersion: { readonly version: string } = JSON.parse(
  readFileSync(new URL('../release/version.json', import.meta.url), 'utf8'),
)

/**
 * External npm versions shared across LiveStore packages. Effect v4 and LiveStore-specific pins
 * live in `./external.ts` and take precedence.
 */
const sharedCatalog = {
  '@standard-schema/spec': '1.1.0',
  '@types/react-dom': '19.2.7',
  typescript: '7.0.2',
  '@playwright/test': '1.64.1',
  playwright: '1.64.1',
} as const

/** Composed catalog: shared versions + Effect v4 + workspace packages + LiveStore-specific pins */
export const catalog = defineCatalog({
  ...sharedCatalog,
  ...effectV4Catalog,
  ...livestoreWorkspaceCatalog,
  ...livestoreOnlyCatalog,
})

const WORKSPACE_REPO_NAME = 'livestore'

/**
 * Workspace identity of a package. The repo-root pnpm workspace is the authoritative install owner
 * and lockfile source of truth; package closures are derived from this metadata at build time.
 */
export const workspaceMember = (
  memberPath: string,
  pnpmPackageClosure: PnpmPackageClosureConfig = {},
): WorkspaceIdentity => ({
  repoName: WORKSPACE_REPO_NAME,
  memberPath,
  pnpmPackageClosure,
})

/** Install policy: strict peers, no lifecycle scripts unless allow-listed, verified store content. */
export const commonPnpmPolicySettings = {
  dedupePeerDependents: true,
  strictPeerDependencies: true,
  peerDependencyRules: {
    allowedVersions: {
      typescript: '>=6.0.0',
      vitest: '>=4.0.0',
      unplugin: '>=3.0.0',
    },
  },
  packageImportMethod: 'auto',
  sideEffectsCache: false,
  verifyStoreIntegrity: true,
  strictStorePkgContentCheck: true,
  ignoreScripts: true,
  minimumReleaseAgeExclude: ['@types/node'],
  pmOnFail: 'ignore',
  optimisticRepeatInstall: false,
  verifyDepsBeforeRun: false,
  supportedArchitectures: {
    os: ['linux', 'darwin'],
    cpu: ['x64', 'arm64'],
    libc: ['glibc', 'musl'],
  },
  allowBuilds: {
    '@myobie/pty': false,
    esbuild: false,
    fsevents: false,
    'msgpackr-extract': false,
    'node-pty': false,
    sharp: false,
    'unix-dgram': false,
  },
} as const satisfies PnpmSettings

export const repoPnpmAllowBuilds = {
  ...commonPnpmPolicySettings.allowBuilds,
  '@parcel/watcher': true,
  '@mixedbread/cli': true,
  'cbor-extract': true,
  'dtrace-provider': true,
  protobufjs: true,
  puppeteer: true,
  workerd: true,
} as const

export const repoPnpmOnlyBuiltDependencies = Object.entries(repoPnpmAllowBuilds)
  .filter(([, isAllowed]) => isAllowed === true)
  .map(([name]) => name)
  .toSorted()

/** Repo-specific pnpm packageExtensions for starlight/typedoc peer resolution */
export const repoPackageExtensions = {
  '@livestore/devtools-vite': {
    dependencies: {
      '@parcel/watcher': '^2.5.6',
    },
  },
  'starlight-auto-sidebar': { dependencies: { astro: '>=5.0.0' } },
  'starlight-links-validator': { dependencies: { astro: '>=5.0.0' } },
  'starlight-sidebar-topics': { dependencies: { astro: '>=5.0.0' } },
  typedoc: { dependencies: { 'typedoc-plugin-markdown': '^4.8.1' } },
} as const

// =============================================================================
// Package Config Exports
// =============================================================================

/** Common fields for published @livestore packages */
export const livestorePackageDefaults = {
  version: process.env.LIVESTORE_RELEASE_VERSION ?? releaseVersion.version,
  type: 'module' as const,
  sideEffects: false as const,
  license: 'Apache-2.0' as const,
  files: ['dist', 'package.json', 'src'],
  repository: { type: 'git', url: 'git+https://github.com/livestorejs/livestore.git' },
}

/** Common fields for private @local packages (internal tooling) */
export const localPackageDefaults = {
  version: '0.0.0',
  type: 'module' as const,
  private: true as const,
}

// =============================================================================
// Effect Peer Dependency Helpers
// =============================================================================

/**
 * Peer dependencies for the public @livestore/utils surface.
 * These are the packages that utils exposes types or values from and consumers need.
 * Effect v4 consolidated the old auxiliary Effect packages, so only surviving
 * platform/provider packages remain public peers here.
 *
 * Usage pattern:
 * - Include in devDependencies via catalog.pick() for local development
 * - Include in peerDependencies via catalog.peers() for consumers
 */
export const utilsEffectPeerDeps = [
  'effect',
  '@effect/platform-browser',
  '@effect/platform-bun',
  '@effect/platform-node',
  '@effect/platform-node-shared',
  '@effect/opentelemetry',
  '@effect/vitest',
  '@opentelemetry/api',
  '@opentelemetry/resources',
  '@standard-schema/spec',
] as const

/**
 * Helper to get peer dependencies object from utils package.
 * Used by packages that depend on @livestore/utils to re-expose its peer deps.
 */
export const getUtilsPeerDeps = () => catalog.peers(...utilsEffectPeerDeps)

/**
 * Helper to get dev dependencies for packages using Effect types.
 * Combines peer deps (for local dev) with additional dev-only deps.
 */
export const effectDevDeps = (...additionalDeps: Parameters<typeof catalog.pick>) =>
  catalog.pick(...utilsEffectPeerDeps, ...additionalDeps)

// =============================================================================
// CI
// =============================================================================

/** LiveStore delivery is priority 3; optional background work is priority 6. */
export const namespaceRunner = (runId: string, priority: 3 | 6 = 3) =>
  namespaceRunnerLabels({ profile: 'namespace-profile-linux-x86-64', runId, priority })

/**
 * Toolchain CI installs. `.bun-version` is the repository's single Bun pin (the Dockerfile and
 * `scripts/bootstrap.sh` check against it); Node 24 runs vitest, Playwright, wrangler and npm publishing.
 */
export const ciToolchain = {
  node: '24',
  bun: readFileSync(new URL('../.bun-version', import.meta.url), 'utf8').trim(),
} as const

/**
 * Setup steps for LiveStore CI jobs after checkout: Node, Bun, the exact pnpm, the cached pnpm store,
 * a frozen install and the workspace binaries on PATH. No Nix: jobs run root package.json scripts.
 */
export const livestoreSetupStepsAfterCheckout = [
  ...toolchainSteps(ciToolchain),
  ...pnpmInstallSteps({ lockfiles: ['pnpm-lock.yaml', 'examples/pnpm-lock.yaml'] }),
  workspacePathStep(['scripts/bin', 'scripts/node_modules/.bin', 'node_modules/.bin']),
] as const

/**
 * Full setup steps for LiveStore CI jobs (includes checkout).
 * Use livestoreSetupStepsAfterCheckout if you need a custom checkout step.
 */
export const livestoreSetupSteps = [checkoutStep(), ...livestoreSetupStepsAfterCheckout] as const

/** Chromium for jobs that drive a browser (Playwright suites, examples, perf, docs diagrams). */
export const livestorePlaywrightSteps = playwrightSteps({
  playwrightVersion: sharedCatalog.playwright,
  installFrom: 'docs',
})

/** Deno for jobs that deploy docs (the Netlify CLI bundles edge functions with it). */
export const livestoreDenoStep = denoStep('2.9.8')

/**
 * Nix with the read-only `livestore` Cachix cache, for the one build that still needs it: wa-sqlite's
 * Emscripten toolchain (`packages/@livestore/wa-sqlite/flake.nix`).
 */
export const livestoreNixSteps = [
  installNixStep({
    extraConf:
      'extra-substituters = https://cache.nixos.org\nextra-trusted-public-keys = cache.nixos.org-1:6NCHdD59X431o0gWypbMrAURkbJ16ZPMQFGspcDShjY=',
  }),
  cachixCliBuildStep,
  cachixStep({ name: 'livestore' }),
] as const

/**
 * OTEL configuration step for Grafana Cloud.
 * Sets up authorization headers and endpoint URLs for trace export.
 */
export const otelSetupStep = {
  name: 'Set OTEL_EXPORTER_OTLP_HEADERS environment variable',
  env: {
    GRAFANA_CLOUD_OTLP_INSTANCE_ID: '1227256',
    GRAFANA_CLOUD_OTLP_API_KEY: '${{ secrets.GRAFANA_CLOUD_OTLP_API_KEY }}',
  },
  run: `echo "OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic $(echo -n "$GRAFANA_CLOUD_OTLP_INSTANCE_ID:$GRAFANA_CLOUD_OTLP_API_KEY" | base64 -w 0)" >> $GITHUB_ENV
echo "GRAFANA_ENDPOINT=https://livestore.grafana.net" >> $GITHUB_ENV
echo "OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp-gateway-prod-us-east-2.grafana.net/otlp" >> $GITHUB_ENV
# Disable in Vite (otherwise CORS issues)
echo "VITE_OTEL_EXPORTER_OTLP_ENDPOINT=" >> $GITHUB_ENV`,
}

// =============================================================================
// TypeScript Reference Helpers
// =============================================================================

type LivestoreRefKey = {
  [K in LivestorePackageName]: K extends `${infer A}-${infer B}`
    ? `${A}${Capitalize<B>}` extends `${infer A2}-${infer B2}`
      ? `${A2}${Capitalize<B2>}`
      : `${A}${Capitalize<B>}`
    : K
}[LivestorePackageName]

/** Convert kebab-case to camelCase */
const toCamelCase = (s: string) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase())

/**
 * Internal refs for use within LiveStore repo.
 * All packages are siblings, so paths are simple relative refs.
 */
export const refs = Object.fromEntries(
  livestoreCurrentPackageNames.map((name) => [toCamelCase(name), { path: `../${name}` }]),
) as { [K in LivestoreRefKey]: { path: string } }
