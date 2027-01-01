import { playwrightSuites, syncProviderMatrix } from '../../genie/ci.ts'
import { prReviewsResolvedJob, prReviewsResolvedJobId } from '../../genie/lib/pr-reviews.ts'
import { prSnapshotPackJob } from '../../genie/lib/pr-snapshot.ts'
import { releaseTopologyPath } from '../../genie/pr-snapshot-paths.ts'
import {
  bashShellDefaults,
  githubWorkflow,
  livestoreDenoStep,
  livestoreNixSteps,
  livestorePlaywrightSteps,
  livestoreSetupSteps,
  livestoreSetupStepsAfterCheckout,
  namespaceRunner,
  otelSetupStep,
  repoPnpmOnlyBuiltDependencies,
  runTask,
} from '../../genie/repo.ts'

// =============================================================================
// Shared Constants
// =============================================================================

const GITHUB_RUN_ID = '${{ github.run_id }}'
const PR_HEAD_SHA = '${{ github.event.pull_request.head.sha || github.sha }}'
// Deploy credentials are never available to pull-request or manual-dispatch runs.
const DEPLOY_MAIN_IF = "github.event_name == 'push' && github.ref == 'refs/heads/main'"
const DOCS_LOG_DIR = 'tmp/ci-docs'
/** Run a docs build phase with a hard timeout, a teed log and a heartbeat under DOCS_LOG_DIR. */
const ciPhase = (name: string, limit: string, command: string): string =>
  `scripts/tasks/ci-phase.sh ${DOCS_LOG_DIR} ${name} ${limit} -- ${command}`
const DLX_ALLOW_BUILD_FLAGS = repoPnpmOnlyBuiltDependencies.map((name) => `--allow-build=${name}`).join(' ')
const PNPM_ADD_ALLOW_BUILD_FLAGS = repoPnpmOnlyBuiltDependencies.map((name) => `--allow-build=${name}`).join(' ')

// =============================================================================
// Job Helpers
// =============================================================================

/**
 * Standard namespace runner with run ID-based affinity.
 *
 * By default, any runner with matching labels can pick up any waiting job, even from different
 * workflow runs. This causes jobs from newer runs to "jump the queue" ahead of older runs when
 * hitting concurrency limits, resulting in longer workflow run times. Adding the run ID as a
 * label creates runner affinity: runners spawned for this workflow run can only execute jobs
 * from this same run, ensuring older workflow runs finish before newer ones consume runner
 * capacity.
 */
const namespaceRunnerConfig = {
  'runs-on': namespaceRunner(GITHUB_RUN_ID),
}

/** Standard CI job configuration (namespace runner + bash shell) */
const standardCIJob = (config: { env?: Record<string, string>; if?: string; steps: unknown[]; priority?: 3 | 6 }) => ({
  'runs-on': namespaceRunner(GITHUB_RUN_ID, config.priority),
  if: config.if,
  env: config.env,
  defaults: bashShellDefaults,
  steps: config.steps,
})

/** OTEL-enabled CI job with Grafana Cloud export */
const otelCIJob = (config: { env?: Record<string, string>; steps: unknown[] }) =>
  standardCIJob({
    ...config,
    steps: [...livestoreSetupSteps, otelSetupStep, ...config.steps],
  })

// =============================================================================
// Workflow Definition
// =============================================================================

/**
 * Required status checks are managed by `.github/repo-settings.json.genie.ts`.
 * Keep matrix values aligned with `genie/ci.ts` so rulesets and workflow stay in sync.
 */
export default githubWorkflow({
  name: 'ci',
  'run-name': `\${{ github.event.pull_request.title || format('Push to {0}', github.ref_name) }} (${PR_HEAD_SHA})`,

  permissions: {
    contents: 'read',
  },

  on: {
    push: {
      // Only main is an integration branch. Regular pushes deploy dev docs/examples surfaces.
      branches: ['main'],
    },
    workflow_dispatch: {},
    pull_request: {},
  },

  concurrency: {
    group: '${{ github.workflow }}-${{ github.event_name }}-${{ github.event.pull_request.number || github.run_id }}',
    'cancel-in-progress': "${{ github.event_name == 'pull_request' }}",
  },

  env: {
    GITHUB_BRANCH_NAME: '${{ github.head_ref || github.ref_name }}',
    FORCE_SETUP: '1',
    CI: 'true',
  },

  jobs: {
    [prReviewsResolvedJobId]: prReviewsResolvedJob({
      // Q415: hosted under the Q423 exception until 2026-12-31; moves to a fleet profile on admission.
      runsOn: 'ubuntu-latest',
    }),
    'minimal-dev': {
      if: "github.event_name == 'pull_request'",
      'runs-on': 'ubuntu-latest',
      steps: [
        {
          name: 'Checkout code',
          uses: 'actions/checkout@v4',
          with: { ref: PR_HEAD_SHA },
        },
        {
          name: 'Verify minimal development setup',
          /**
           * The gate is the build's outcome; nothing consumes the image. `cacheonly` still runs every
           * Dockerfile step but skips compressing and unpacking the multi-GB node_modules layer, which
           * took ~150-225s of the ~260s job and made it the PR critical path.
           */
          run: 'docker build --output type=cacheonly .',
        },
      ],
    },
    ...prSnapshotPackJob({
      // Q415: hosted under the Q423 exception until 2026-12-31; moves to a fleet profile on admission.
      runsOn: 'ubuntu-24.04',
      topologyPath: releaseTopologyPath,
      setupStepsAfterCheckout: livestoreSetupStepsAfterCheckout,
      packCommand: runTask('release:snapshot:pack'),
    }),
    lint: standardCIJob({
      steps: [...livestoreSetupSteps, { name: 'Run lint checks', run: runTask('lint') }],
    }),

    'changeset-check': standardCIJob({
      if: "github.event_name == 'pull_request'",
      steps: [
        ...livestoreSetupSteps,
        {
          name: 'Fetch changeset comparison base',
          run: 'git fetch origin "${{ github.base_ref }}" --depth=1',
        },
        {
          name: 'Check release intent',
          run: runTask('changeset:check-pr'),
          env: {
            CHANGESET_BASE_REF: 'origin/${{ github.base_ref }}',
          },
        },
        {
          name: 'Check changeset bodies',
          run: runTask('changeset:check-bodies'),
        },
      ],
    }),

    'type-check': standardCIJob({
      steps: [...livestoreSetupSteps, { name: 'Run type-check', run: runTask('ts:check') }],
    }),

    'test-unit': standardCIJob({
      steps: [...livestoreSetupSteps, { name: 'Run unit tests', run: runTask('test:unit') }],
    }),

    // TODO: Remove Cloudflare workaround once upstream issues are resolved:
    // - Upstream: https://github.com/cloudflare/workers-sdk/issues/11122 (Durable object hanging tests)
    // - LiveStore tracking: https://github.com/livestorejs/livestore/issues/625
    'test-integration-sync-provider': {
      strategy: {
        matrix: {
          provider: [...syncProviderMatrix],
        },
      },
      ...namespaceRunnerConfig,
      defaults: bashShellDefaults,
      steps: [
        ...livestoreSetupSteps,
        otelSetupStep,
        {
          name: 'Run sync-provider tests for ${{ matrix.provider }}',
          run: runTask('test:sync-provider', '${{ matrix.provider }}'),
          env: { OTEL_STATE_DIR: '' },
        },
      ],
    },

    'test-integration-playwright': {
      strategy: {
        matrix: {
          suite: [...playwrightSuites],
        },
      },
      ...namespaceRunnerConfig,
      defaults: bashShellDefaults,
      steps: [
        ...livestoreSetupSteps,
        ...livestorePlaywrightSteps,
        otelSetupStep,
        {
          name: 'Run integration tests',
          run: runTask('test:playwright', '${{ matrix.suite }}'),
        },
        {
          uses: 'actions/upload-artifact@v4',
          if: '${{ !cancelled() }}',
          with: {
            name: 'playwright-report-${{ matrix.suite }}',
            path: 'tests/integration/playwright-report/',
            'retention-days': 30,
          },
        },
        {
          // TODO: surface deploy url in github UI via environments
          name: 'Upload trace',
          if: `\${{ !cancelled() && ${DEPLOY_MAIN_IF} }}`,
          env: {
            NETLIFY_AUTH_TOKEN: '${{ secrets.NETLIFY_AUTH_TOKEN }}',
          },
          run: runTask('test:playwright:upload-trace', '${{ matrix.suite }}'),
        },
      ],
    },

    // Run on namespace runners to align CI environment with the rest of the test matrix.
    'perf-test': {
      'runs-on': namespaceRunner(GITHUB_RUN_ID, 6),
      defaults: bashShellDefaults,
      steps: [
        {
          // See https://github.com/orgs/community/discussions/26325
          name: 'Checkout code',
          uses: 'actions/checkout@v4',
          with: { ref: PR_HEAD_SHA },
        },
        ...livestoreSetupStepsAfterCheckout,
        ...livestorePlaywrightSteps,
        otelSetupStep,
        {
          name: 'Run performance tests',
          run: runTask('test:perf'),
          env: {
            COMMIT_SHA: PR_HEAD_SHA,
            GRAFANA_ENDPOINT: 'https://livestore.grafana.net',
            OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otlp-gateway-prod-us-east-2.grafana.net/otlp',
          },
        },
      ],
    },

    // Run on namespace runners to align CI environment with the rest of the test matrix.
    'wa-sqlite-test': {
      ...namespaceRunnerConfig,
      defaults: bashShellDefaults,
      steps: [
        ...livestoreSetupSteps,
        ...livestoreNixSteps,
        ...livestorePlaywrightSteps,
        otelSetupStep,
        { name: 'Build wa-sqlite', run: runTask('wa-sqlite:build') },
        {
          name: 'Run wa-sqlite tests',
          run: runTask('test:integration', 'wa-sqlite'),
          env: {
            COMMIT_SHA: PR_HEAD_SHA,
            GRAFANA_ENDPOINT: 'https://livestore.grafana.net',
            OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otlp-gateway-prod-us-east-2.grafana.net/otlp',
          },
        },
      ],
    },

    'build-and-deploy-examples-src': {
      ...namespaceRunnerConfig,
      defaults: bashShellDefaults,
      steps: [
        ...livestoreSetupSteps,
        ...livestorePlaywrightSteps,
        {
          name: 'Install examples dependencies',
          run: runTask('examples:install'),
        },
        {
          name: 'Build examples',
          run: runTask('examples:build'),
        },
        { id: 'test-examples', name: 'Test examples', run: runTask('examples:test') },
        {
          name: 'Upload failed example test results',
          if: "${{ failure() && steps.test-examples.outcome == 'failure' }}",
          uses: 'actions/upload-artifact@v4',
          with: {
            name: 'example-test-failure-results',
            path: 'examples/**/test-results/',
            'if-no-files-found': 'warn',
            'retention-days': 7,
          },
        },
        {
          name: 'Deploy examples to Cloudflare',
          if: DEPLOY_MAIN_IF,
          run: runTask('examples:deploy'),
          env: {
            CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}',
            CLOUDFLARE_ACCOUNT_ID: '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}',
          },
        },
        {
          name: 'Validate hosted example links',
          run: runTask('examples:validate-links'),
        },
      ],
    },

    /**
     * Docs deployment mapping (authoritative, with domains) — handled by `mono docs deploy`:
     * - pull_request: build only; no deploy credentials or preview comments
     * - push to main: deploy to dev docs site as prod
     *     domain: https://dev.docs.livestore.dev
     * - stable docs: deploy-prod.yml, dispatched from docs/stable (not this workflow)
     *     domain: https://docs.livestore.dev
     * `mono docs deploy` applies filter="docs" and infers context from GitHub env.
     */
    'build-deploy-docs': {
      ...namespaceRunnerConfig,
      defaults: bashShellDefaults,
      steps: [
        ...livestoreSetupSteps,
        // Diagram rendering drives Chromium through Puppeteer; deploying bundles edge functions with Deno.
        ...livestorePlaywrightSteps,
        livestoreDenoStep,
        // Restore the monolithic docs build once the hang's root cause is fixed and diagnostics are removed:
        // { name: 'Build docs', run: runTask('docs:build', '--api-docs') },
        // Temporary phase split, hard timeouts and heartbeats for docs CI hang triage; remove once fixed.
        {
          name: 'Build docs snippets',
          run: ciPhase('snippets', '20m', 'mono docs snippets build'),
        },
        {
          name: 'Build docs diagrams',
          run: ciPhase('diagrams', '20m', 'mono docs diagrams build'),
        },
        {
          name: 'Build Astro docs bundle',
          run: ciPhase('astro-build', '20m', 'mono docs build --api-docs --skip-deps'),
        },
        {
          name: 'Collect docs build diagnostics on failure',
          if: '${{ failure() }}',
          run: `scripts/tasks/ci-diagnostics.sh ${DOCS_LOG_DIR}`,
        },
        {
          name: 'Upload docs build logs',
          if: '${{ always() }}',
          uses: 'actions/upload-artifact@v4',
          with: {
            name: 'docs-build-logs',
            path: `${DOCS_LOG_DIR}/`,
            'retention-days': 14,
          },
        },
        {
          name: 'Deploy docs',
          if: DEPLOY_MAIN_IF,
          run: runTask('docs:deploy'),
          env: {
            NETLIFY_AUTH_TOKEN: '${{ secrets.NETLIFY_AUTH_TOKEN }}',
          },
        },
      ],
    },

    // TODO(#1183): Disable notify job until root cause is fixed.
    // 'notify-alignment': {
    //   'runs-on': 'ubuntu-latest',
    //   needs: [
    //     'test-unit',
    //     'test-integration-node-sync',
    //     'test-integration-sync-provider',
    //     'test-integration-playwright',
    //   ],
    //   if: "github.ref == 'refs/heads/main' && github.event_name == 'push'",
    //   steps: [/* repository_dispatch to the downstream alignment repo */],
    // },
  },
})
