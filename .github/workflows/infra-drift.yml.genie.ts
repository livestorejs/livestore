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
 *   reads. It never repairs.
 * - `apply` (manual dispatch only, `action=plan|bootstrap|deploy`): the
 *   reviewed way to change live infrastructure. Dispatching `deploy` is the
 *   approval, so run `plan` first and read its diff. `adopt=true` is for the
 *   one-off OpenTofu cutover.
 *
 * Credentials are the repository's existing deploy secrets. The Mixedbread key
 * is 1Password-canonical (LS.DEL.INFRA-R03); `dt infra:push-key` copies it into
 * the `MXBAI_API_KEY` secret read here, and the stack projects it onward.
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
  // Only for the Alchemy state store: Workers Scripts, Secrets Store and
  // Account Settings Read on the LiveStore account. Declared as
  // `cloudflare/livestore/infra-ci` in the credentials flake, which issues and
  // rotates it; the examples' deploy token (`CLOUDFLARE_API_TOKEN`) stays apart.
  CLOUDFLARE_API_TOKEN: '${{ secrets.ALCHEMY_CLOUDFLARE_API_TOKEN }}',
  CLOUDFLARE_ACCOUNT_ID: '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}',
  NETLIFY_AUTH_TOKEN: '${{ secrets.NETLIFY_AUTH_TOKEN }}',
  MXBAI_API_KEY: '${{ secrets.MXBAI_API_KEY }}',
}

/** `dt` task per dispatched `apply` action. */
const applyTask = 'infra:${{ inputs.action }}'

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
    workflow_dispatch: {
      inputs: {
        action: {
          description: 'drift (read-only), plan (read-only), bootstrap (state store, one-off) or deploy',
          type: 'choice',
          options: ['drift', 'plan', 'bootstrap', 'deploy'],
          default: 'drift',
        },
        adopt: {
          description: 'Adopt pre-existing resources (one-off OpenTofu cutover only)',
          type: 'boolean',
          default: false,
        },
      },
    },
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
      gate: "github.event_name == 'schedule' || github.event_name == 'push' || (github.event_name == 'workflow_dispatch' && inputs.action == 'drift')",
      step: { name: 'Check prod stage for drift', run: runDevenvTasksBefore('infra:drift'), env: providerEnv },
    }),
    apply: infraJob({
      gate: "github.event_name == 'workflow_dispatch' && inputs.action != 'drift'",
      step: {
        name: 'Run ${{ inputs.action }} against the prod stage',
        run: runDevenvTasksBefore(applyTask),
        env: { ...providerEnv, INFRA_ADOPT: "${{ inputs.adopt && '1' || '0' }}" },
      },
    }),
  },
})
