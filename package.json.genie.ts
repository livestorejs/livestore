import docsPkg from './docs/package.json.genie.ts'
import docsCodeSnippetsPkg from './docs/src/content/_assets/code/package.json.genie.ts'
import { catalog, packageJson } from './genie/repo.ts'
import adapterCloudflarePkg from './packages/@livestore/adapter-cloudflare/package.json.genie.ts'
import adapterWebPkg from './packages/@livestore/adapter-web/package.json.genie.ts'
import commonCfPkg from './packages/@livestore/common-cf/package.json.genie.ts'
import commonPkg from './packages/@livestore/common/package.json.genie.ts'
import effectPlaywrightPkg from './packages/@livestore/effect-playwright/package.json.genie.ts'
import frameworkToolkitPkg from './packages/@livestore/framework-toolkit/package.json.genie.ts'
import livestorePkg from './packages/@livestore/livestore/package.json.genie.ts'
import peerDepsPkg from './packages/@livestore/peer-deps/package.json.genie.ts'
import reactPkg from './packages/@livestore/react/package.json.genie.ts'
import sqliteWasmPkg from './packages/@livestore/sqlite-wasm/package.json.genie.ts'
import syncCfPkg from './packages/@livestore/sync-cf/package.json.genie.ts'
import utilsDevPkg from './packages/@livestore/utils-dev/package.json.genie.ts'
import utilsPkg from './packages/@livestore/utils/package.json.genie.ts'
import waSqlitePkg from './packages/@livestore/wa-sqlite/package.json.genie.ts'
import webmeshPkg from './packages/@livestore/webmesh/package.json.genie.ts'
import astroTldrawPkg from './packages/@local/astro-tldraw/package.json.genie.ts'
import astroTwoslashCodeExamplePkg from './packages/@local/astro-twoslash-code/example/package.json.genie.ts'
import astroTwoslashCodePkg from './packages/@local/astro-twoslash-code/package.json.genie.ts'
import localSharedPkg from './packages/@local/shared/package.json.genie.ts'
import scriptsPkg from './scripts/package.json.genie.ts'
import testsIntegrationPkg from './tests/integration/package.json.genie.ts'
import testsPackageCommonPkg from './tests/package-common/package.json.genie.ts'
import testsPerfEventlogPkg from './tests/perf-eventlog/package.json.genie.ts'
import testsPerfPkg from './tests/perf/package.json.genie.ts'
import testsSyncProviderPkg from './tests/sync-provider/package.json.genie.ts'
import testsWaSqlitePkg from './tests/wa-sqlite/package.json.genie.ts'

export const rootWorkspacePackages = [
  docsPkg,
  docsCodeSnippetsPkg,
  adapterCloudflarePkg,
  adapterWebPkg,
  commonCfPkg,
  commonPkg,
  effectPlaywrightPkg,
  frameworkToolkitPkg,
  livestorePkg,
  peerDepsPkg,
  reactPkg,
  sqliteWasmPkg,
  syncCfPkg,
  utilsDevPkg,
  utilsPkg,
  waSqlitePkg,
  webmeshPkg,
  astroTldrawPkg,
  astroTwoslashCodeExamplePkg,
  astroTwoslashCodePkg,
  localSharedPkg,
  scriptsPkg,
  testsIntegrationPkg,
  testsPackageCommonPkg,
  testsPerfEventlogPkg,
  testsPerfPkg,
  testsSyncProviderPkg,
  testsWaSqlitePkg,
] as const

const rootWorkspaceBase = packageJson.aggregateFromPackages({
  packages: rootWorkspacePackages,
  name: 'livestore-workspace',
  repoName: 'livestore',
  extraMembers: ['examples/*'],
})

const rootWorkspaceExtraFields = {
  /**
   * The repository's task registry: contributors and CI run the same `pnpm run <task>`. Logic longer
   * than one line lives in `scripts/tasks/*.sh`; `mono` holds the TypeScript workflows.
   */
  scripts: {
    mono: 'scripts/bin/mono',
    'setup:browsers': 'pnpm --dir docs exec playwright install chromium',
    check: 'pnpm run ts:check && pnpm run lint',
    'ts:check': '"$(effect-tsgo get-exe-path)" --build tsconfig.dev.json',
    lint: 'scripts/tasks/lint.sh',
    'lint:fix': 'scripts/tasks/lint.sh --fix',
    genie: 'bun genie/generate.ts',
    'build:clean': 'scripts/tasks/build-clean.sh',
    'test:unit': 'scripts/bin/mono test unit',
    'test:perf': 'scripts/bin/mono test perf',
    'test:integration': 'scripts/bin/mono test integration',
    'test:sync-provider': 'scripts/bin/mono test integration sync-provider --provider',
    'test:playwright': 'scripts/tasks/playwright-suite.sh',
    'test:playwright:upload-trace': 'scripts/tasks/playwright-upload-trace.sh',
    'wa-sqlite:build': 'cd packages/@livestore/wa-sqlite && nix run .#build',
    'docs:dev': 'scripts/bin/mono docs dev',
    'docs:build': 'scripts/bin/mono docs build',
    'docs:deploy': 'scripts/bin/mono docs deploy',
    'docs:search:sync': 'scripts/tasks/docs-search-sync.sh',
    'docs:screenshots': 'cd docs && bun scripts/screenshots.ts',
    'examples:install': 'scripts/tasks/examples.sh install',
    'examples:build': 'scripts/tasks/examples.sh build',
    'examples:test': 'scripts/bin/mono examples test',
    'examples:deploy': 'scripts/bin/mono examples deploy',
    'examples:validate-links': 'scripts/bin/mono examples validate-links',
    'meetings:check':
      'node scripts/src/meetings/publish.ts --validate && vitest run --config scripts/vitest.config.ts src/meetings',
    'meetings:verify-site': 'node docs/src/utils/verify-contributor-meeting.ts',
    'meetings:publish': 'node scripts/src/meetings/publish.ts --apply',
    changeset: 'changeset',
    'changeset:status': 'changeset status --since "${CHANGESET_BASE_REF:-origin/main}"',
    'changeset:version': 'scripts/tasks/changeset-version.sh',
    'changeset:check-pr': 'bun scripts/src/commands/changesets.ts check-pr --base "${CHANGESET_BASE_REF:-origin/main}"',
    'changeset:check-bodies': 'bun scripts/src/commands/changesets.ts check-bodies',
    'changeset:verify-baseline': 'bun scripts/src/commands/changesets.ts verify-baseline-changelog',
    'release:plan':
      'scripts/bin/mono release plan --release-version "${LIVESTORE_RELEASE_VERSION:?Set LIVESTORE_RELEASE_VERSION}" --npm-tag "${LIVESTORE_NPM_TAG:-latest}"',
    'release:notes': 'scripts/bin/mono release extract-release-notes',
    'release:snapshot': 'scripts/bin/mono release snapshot',
    'release:snapshot:pack':
      'scripts/bin/mono release snapshot-pack --git-sha="${GIT_SHA:?}" --pr-number="${PR_NUMBER:?}" --out-dir="${SNAPSHOT_OUT_DIR:?}"',
    'release:artifact:pack':
      'scripts/bin/mono release artifact-pack --version "${RELEASE_CANDIDATE_VERSION:?}" --npm-tag "${RELEASE_CANDIDATE_NPM_TAG:?}" --out-dir "${RELEASE_ARTIFACT_DIR:?}"',
    'release:stable:dryrun': 'scripts/bin/mono release stable --dry-run --yes',
    'release:stable:publish': 'scripts/bin/mono release stable --yes --allow-existing',
    'infra:netlify': 'scripts/tasks/netlify-iac.sh',
    'devtools-artifact:verify': 'scripts/tasks/devtools-artifact-verify.sh',
    'devtools-artifact:repack': 'scripts/tasks/devtools-artifact-repack.sh',
    'devtools-artifact:certify-liveness': 'scripts/tasks/devtools-artifact-certify-liveness.sh',
  },
  devDependencies: {
    '@changesets/cli': '^2.31.0',
    /**
     * Repo-wide CLI tools are plain npm devDependencies so the Nix dev shell and the
     * Minimal Setup run the exact same lockfile-pinned binaries.
     */
    '@effect/tsgo': '0.46.0',
    ...catalog.pick('@types/node'),
    oxfmt: '0.75.0',
    oxlint: '1.82.0',
    'oxlint-tsgolint': '7.0.2001',
    ...catalog.pick('typescript', 'vitest'),
  },
} as const

const rootWorkspace = {
  ...rootWorkspaceBase,
  data: {
    ...rootWorkspaceBase.data,
    ...rootWorkspaceExtraFields,
  },
  stringify: (ctx: Parameters<typeof rootWorkspaceBase.stringify>[0]) => {
    const generated = JSON.parse(rootWorkspaceBase.stringify(ctx))
    return `${JSON.stringify(
      {
        ...generated,
        scripts: {
          ...generated.scripts,
          ...rootWorkspaceExtraFields.scripts,
        },
        devDependencies: {
          ...generated.devDependencies,
          ...rootWorkspaceExtraFields.devDependencies,
        },
      },
      null,
      2,
    )}\n`
  },
} satisfies typeof rootWorkspaceBase

export const rootWorkspaceMemberPaths = rootWorkspace.data.workspaces

export default rootWorkspace
