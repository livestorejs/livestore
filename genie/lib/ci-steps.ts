/**
 * CI building blocks for Nix + devenv jobs: runner labels, setup steps and devenv task commands.
 *
 * Adapted from effect-utils (Apache-2.0), reduced to what LiveStore's workflows use. Retry-wrapped
 * commands run through `genie/ci-scripts/run-with-nix-gc-race-retry.sh`, which
 * {@link prepareCiScriptsStep} copies to a stable job-local path first.
 */

import { githubTokenEnv, pinnedAction } from './github-workflow.ts'

/** Job-local scratch shared by the CI helper scripts and pnpm state. */
const ciStateRoot = '${{ runner.temp }}/composition-state'
const ciPnpmHome = `${ciStateRoot}/pnpm-home`
const ciPnpmStore = `${ciStateRoot}/pnpm-store-pure-v1`
const ciScriptsSourceDir = 'genie/ci-scripts'

/** Where {@link prepareCiScriptsStep} copies the CI helper scripts. */
export const preparedCiRuntimeScriptsDir = `${ciStateRoot}/ci-runtime`

/** Quote for a POSIX shell single-quoted string. */
export const shellSingleQuote = (value: string) => `'${value.replaceAll("'", `'"'"'`)}'`

/** Enter the checkout selected for this step before running `command`. */
export const withCiSourceRoot = (command: string) => `cd "\${GITHUB_WORKSPACE:-$PWD}" && ${command}`

/**
 * Run `command` through the Nix retry wrapper, which retries known transient Nix store/fetch
 * failures (store-validity races, truncated input tarballs, lost daemon sockets, GitHub 503s).
 */
export const withNixRetry = ({ command, label }: { command: string; label: string }) =>
  [
    `__genie_ci_retry_script=${shellSingleQuote(`${preparedCiRuntimeScriptsDir}/run-with-nix-gc-race-retry.sh`)}`,
    `bash "$__genie_ci_retry_script" ${shellSingleQuote(label)} ${shellSingleQuote(command)}`,
  ].join('\n')

/**
 * Shell command running devenv tasks (with their dependencies) through the pinned devenv binary
 * resolved by {@link resolveDevenvStep}. Evaluation is unrestricted because devenv imports
 * non-flake inputs.
 */
export const runDevenvTasksBefore = (...tasks: [string, ...string[]]) => {
  const extraConf = shellSingleQuote('restrict-eval = false')
  const command = withCiSourceRoot(
    `if [ -n "\${NIX_CONFIG:-}" ]; then NIX_CONFIG_WITH_APPEND=$(printf '%s\\n%s' "$NIX_CONFIG" ${extraConf}); else NIX_CONFIG_WITH_APPEND=${extraConf}; fi; NIX_CONFIG="$NIX_CONFIG_WITH_APPEND" DEVENV_TASK_PASSTHROUGH=1 DEVENV_TUI=false \${PIPELINE_RUN_PREFIX:+$PIPELINE_RUN_PREFIX }"\${DEVENV_BIN:?DEVENV_BIN not set}" tasks run ${tasks.join(' ')}`,
  )
  return withNixRetry({ command, label: `devenv tasks run ${tasks.join(' ')}` })
}

/** Fork PRs are untrusted: only trusted events get privileged Namespace containers. */
const trustedEventPredicate =
  "github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository"

/**
 * Namespace runner labels. The run-id label gives runner affinity, so runners spawned for one
 * workflow run cannot pick up jobs of newer runs (which would let newer runs jump the queue).
 * Trusted events get a privileged container so Nix's sandbox can create kernel namespaces.
 * @see https://namespace.so/docs/solutions/github-actions/runner-controls
 */
export const namespaceRunner = ({
  profile,
  runId,
  priority,
}: {
  profile: string
  runId: string
  priority: number
}): readonly [string] => [
  `${profile};github.run-id=${runId}\${{ (${trustedEventPredicate}) && ';container.privileged=true' || '' }};job.priority=${priority}`,
]

/** Checkout via the pinned actions/checkout release, without persisting credentials. */
export const checkoutStep = (opts?: { ref?: string }) => ({
  ...pinnedAction('checkout'),
  with: { 'persist-credentials': false, ...opts },
})

/** Install Nix with the Determinate action; `extraConf` lines are appended to nix.conf. */
export const installNixStep = (opts: { extraConf?: string } = {}) => ({
  name: 'Install Nix',
  ...pinnedAction('determinateNix'),
  env: githubTokenEnv(),
  with: {
    'extra-conf': [
      // Explicit until upstream ca-derivations issues are resolved (NixOS/nix#12361).
      'experimental-features = nix-command flakes',
      'accept-flake-config = true',
      // Fail stalled substitutions within minutes instead of hanging until the step timeout.
      'connect-timeout = 10',
      'stalled-download-timeout = 60',
      'download-attempts = 3',
      'extra-substituters = ',
      'extra-trusted-public-keys = ',
      'access-tokens = github.com=${{ github.token }}',
      ...(opts.extraConf === undefined ? [] : [opts.extraConf]),
      // Keep the Linux build sandbox strict (no silent fallback to unsandboxed builds).
      "${{ runner.os == 'Linux' && 'sandbox = true' || '' }}",
      "${{ runner.os == 'Linux' && 'sandbox-fallback = false' || '' }}",
    ].join('\n'),
    summarize: true,
  },
})

/** Copy `genie/ci-scripts` to a stable job-local path used by retry-wrapped commands. */
export const prepareCiScriptsStep = {
  name: 'Prepare CI helper scripts',
  shell: 'bash',
  run: withCiSourceRoot(
    [
      'set -euo pipefail',
      `scripts_src=${shellSingleQuote(ciScriptsSourceDir)}`,
      `scripts_dst=${shellSingleQuote(preparedCiRuntimeScriptsDir)}`,
      'if [ ! -d "$scripts_src" ]; then',
      '  echo "::error::CI helper script directory is missing: $scripts_src"',
      '  exit 1',
      'fi',
      'rm -rf "$scripts_dst"',
      'mkdir -p "$scripts_dst"',
      'cp -R "$scripts_src/." "$scripts_dst/"',
      'rm -f "$scripts_dst"/*.genie.ts',
      'chmod +x "$scripts_dst"/*.sh',
    ].join('\n'),
  ),
} as const

/**
 * Put the cachix CLI on PATH from nixpkgs. Must run before {@link cachixStep}: cachix-action then
 * skips its own installer, so the runner's Nix profile is never mutated.
 */
export const cachixCliBuildStep = {
  name: 'Provide cachix CLI from nixpkgs',
  shell: 'bash',
  env: githubTokenEnv(),
  run: [
    'set -euo pipefail',
    'out=$(nix build --no-link --print-out-paths nixpkgs#cachix)',
    'echo "$out/bin" >> "$GITHUB_PATH"',
  ].join('\n'),
} as const

/** Read-only Cachix substituter (`skipPush`: CI jobs never publish). */
export const cachixStep = (opts: { name: string }) => ({
  name: 'Enable Cachix cache',
  ...pinnedAction('cachix'),
  with: { name: opts.name, skipPush: true },
})

/** Export the devenv revision pinned in devenv.lock as `DEVENV_REV`. */
export const preparePinnedDevenvStep = {
  name: 'Use pinned devenv from lock',
  run: withCiSourceRoot(`DEVENV_REV=$(jq -r .nodes.devenv.locked.rev 'devenv.lock')
if [ -z "$DEVENV_REV" ] || [ "$DEVENV_REV" = "null" ]; then
  printf '::error::%s missing .nodes.devenv.locked.rev\\n' 'devenv.lock'
  exit 1
fi
echo "DEVENV_REV=$DEVENV_REV" >> "$GITHUB_ENV"
echo "Pinned devenv rev: $DEVENV_REV"`),
  shell: 'bash',
} as const

/** Give every later step the same job-local pnpm home and content store. */
export const pnpmStateSetupStep = {
  name: 'Isolate pnpm state',
  shell: 'bash',
  run: withCiSourceRoot(
    [
      'set -euo pipefail',
      `mkdir -p "${ciPnpmStore}" "${ciPnpmHome}" .devenv`,
      'member_store=.devenv/pnpm-store-pure-v1',
      'if [ -L "$member_store" ]; then',
      `  if [ "$(readlink "$member_store")" != "${ciPnpmStore}" ]; then`,
      '    echo "::error::owned member pnpm store symlink has the wrong target: $member_store" >&2',
      '    exit 1',
      '  fi',
      'elif [ -e "$member_store" ]; then',
      '  echo "::error::refusing non-symlink owned member pnpm store path: $member_store" >&2',
      '  exit 1',
      'else',
      `  ln -s "${ciPnpmStore}" "$member_store"`,
      'fi',
      `echo "PNPM_STORE_DIR=${ciPnpmStore}" >> "$GITHUB_ENV"`,
      `echo "PNPM_CONFIG_STORE_DIR=${ciPnpmStore}" >> "$GITHUB_ENV"`,
      `echo "PNPM_HOME=${ciPnpmHome}" >> "$GITHUB_ENV"`,
    ].join('\n'),
  ),
} as const

/**
 * Build the pinned devenv (exporting `DEVENV_BIN`) via `genie/ci-scripts/resolve-devenv.sh`. It is
 * the first step that evaluates flake inputs, so it runs through the Nix retry wrapper.
 */
export const resolveDevenvStep = {
  name: 'Resolve devenv',
  env: githubTokenEnv(),
  run: withNixRetry({
    command: withCiSourceRoot(
      `${shellSingleQuote(`${preparedCiRuntimeScriptsDir}/resolve-devenv.sh`)} ${shellSingleQuote('devenv.lock')}`,
    ),
    label: 'resolve devenv (devenv.lock)',
  }),
  shell: 'bash',
} as const

/** Upload the Nix store diagnostics `resolve-devenv.sh` captures, when a job fails. */
export const nixDiagnosticsArtifactStep = () => ({
  name: 'Upload Nix diagnostics artifact',
  if: "failure() && env.NIX_STORE_DIAGNOSTICS_DIR != ''",
  ...pinnedAction('uploadArtifact'),
  with: {
    name: 'nix-store-diagnostics-${{ github.job }}-${{ runner.os }}-run-${{ github.run_id }}-attempt-${{ github.run_attempt }}',
    path: '${{ env.NIX_STORE_DIAGNOSTICS_DIR }}',
    'if-no-files-found': 'ignore',
    'retention-days': 14,
  },
})
