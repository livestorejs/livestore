/**
 * Offline checks for the Alchemy stack in `.infra/alchemy/`: type-check and
 * provider tests (`dt infra:check`) on every PR or push touching the stack.
 *
 * No job here reads live infrastructure. The stack's Cloudflare key can change
 * every Worker of the LiveStore account, so it stays out of GitHub: plan,
 * deploy and drift run from a maintainer's machine (`dt infra:plan|deploy|drift`),
 * see `.infra/alchemy/README.md`. These checks need no credentials, so they are
 * safe for fork PRs.
 */
import {
  bashShellDefaults,
  githubWorkflow,
  livestoreSetupSteps,
  nixDiagnosticsArtifactStep,
  runDevenvTasksBefore,
} from '../../genie/repo.ts'

const stackPaths = ['.infra/alchemy/**', '.github/workflows/infra-check.yml']

export default githubWorkflow({
  name: 'Infrastructure check',
  on: {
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
    group: '${{ github.workflow }}-${{ github.ref }}',
    'cancel-in-progress': true,
  },
  jobs: {
    check: {
      'runs-on': 'ubuntu-24.04',
      'timeout-minutes': 20,
      defaults: bashShellDefaults,
      steps: [
        ...livestoreSetupSteps,
        { name: 'Type-check stack and run provider tests', run: runDevenvTasksBefore('infra:check') },
        nixDiagnosticsArtifactStep(),
      ],
    },
  },
})
