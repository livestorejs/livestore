/**
 * CI building blocks shared by the workflow generators: Namespace runner labels, the pinned checkout,
 * and Nix with a read-only Cachix cache for jobs that build through a Nix flake (wa-sqlite).
 * Toolchain setup and task commands live in `ci-toolchain.ts`.
 *
 * Adapted from effect-utils (Apache-2.0), reduced to what LiveStore's workflows use.
 */

import { githubTokenEnv, pinnedAction } from './github-workflow.ts'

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
