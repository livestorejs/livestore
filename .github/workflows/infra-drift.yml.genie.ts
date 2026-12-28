/**
 * Infrastructure checks for the Alchemy stack in `.infra/alchemy/`.
 *
 * A declaration nobody checks is documentation, not a control: the value of
 * declared infrastructure is that a change made outside it becomes visible.
 *
 * - `check` (every PR or push touching the stack): offline type-check and
 *   provider tests. Needs no credentials, so it is safe for fork PRs.
 * - `plan` (same-repository PRs only): `alchemy plan` against the prod stage so
 *   reviewers see the resource diff. Fork PRs receive no secrets and would fail
 *   for a reason unrelated to the change, so they are skipped rather than red.
 * - `drift` (weekday schedule, pushes to main, manual): `alchemy drift` re-reads
 *   every deployed resource. Exit 2 (drift) or 3 (an interrupted deploy left a
 *   resource unchecked) turns the job red rather than printing a diff nobody
 *   reads. It never repairs; a repair is a reviewed `dt infra:deploy`.
 *
 * CI never deploys. The Mixedbread key's canonical source is 1Password
 * (LS.DEL.INFRA-R03), which CI cannot read; the `MXBAI_API_KEY` secret passed
 * here is the stack's own projection, good enough to plan and to read the
 * stores, never to publish.
 */
import {
  bashShellDefaults,
  githubWorkflow,
  livestoreSetupSteps,
  nixDiagnosticsArtifactStep,
  runDevenvTasksBefore,
} from '../../genie/repo.ts'

const stackPaths = ['.infra/alchemy/**', '.github/workflows/infra-drift.yml']

/** Provider credentials for the read-only plan and drift jobs. */
const providerEnv = {
  // A token scoped to the Alchemy state store (Workers Scripts + Secrets Store),
  // separate from the examples deploy token so neither widens the other.
  CLOUDFLARE_API_TOKEN: '${{ secrets.ALCHEMY_CLOUDFLARE_API_TOKEN }}',
  CLOUDFLARE_ACCOUNT_ID: '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}',
  NETLIFY_AUTH_TOKEN: '${{ secrets.NETLIFY_AUTH_TOKEN }}',
  MXBAI_API_KEY: '${{ secrets.MXBAI_API_KEY }}',
  GITHUB_TOKEN: '${{ github.token }}',
}

const infraJob = ({ gate, step }: { gate: string; step: Record<string, unknown> }) => ({
  if: `\${{ ${gate} }}`,
  'runs-on': 'ubuntu-24.04',
  'timeout-minutes': 20,
  defaults: bashShellDefaults,
  steps: [...livestoreSetupSteps, step, nixDiagnosticsArtifactStep()],
})

export default githubWorkflow({
  name: 'Infrastructure drift',
  on: {
    schedule: [{ cron: '0 7 * * 1-5' }],
    workflow_dispatch: {},
    push: {
      branches: ['main'],
      paths: stackPaths,
    },
    pull_request: {
      paths: stackPaths,
    },
  },
  permissions: {
    contents: 'read',
  },
  concurrency: {
    group: '${{ github.workflow }}-${{ github.event_name }}-${{ github.ref }}',
    'cancel-in-progress': false,
  },
  jobs: {
    check: infraJob({
      gate: "github.event_name == 'pull_request' || github.event_name == 'push'",
      step: { name: 'Type-check stack and run provider tests', run: runDevenvTasksBefore('infra:check') },
    }),
    plan: infraJob({
      gate: "github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository",
      step: { name: 'Plan prod stage', run: runDevenvTasksBefore('infra:plan'), env: providerEnv },
    }),
    drift: infraJob({
      gate: "github.event_name != 'pull_request'",
      step: { name: 'Check prod stage for drift', run: runDevenvTasksBefore('infra:drift'), env: providerEnv },
    }),
  },
})
