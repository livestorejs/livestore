/**
 * GitHub Actions workflow generation and SHA-pinned action references.
 *
 * Adapted from effect-utils (Apache-2.0). Workflow objects are plain data rendered to YAML; validate
 * the generated files with `actionlint` (configured in `.github/actionlint.yaml`).
 */

import type { GenieOutput } from './core.ts'
import { stringify } from './yaml.ts'

/** A workflow step (plain GitHub Actions step data; `$comment` renders as a YAML comment). */
export type WorkflowStep = Readonly<Record<string, unknown>>

/** A workflow job (plain GitHub Actions job data). */
export type WorkflowJob = Readonly<Record<string, unknown>>

/** Top-level workflow data. */
export type GitHubWorkflowArgs = {
  readonly name: string
  readonly on: Readonly<Record<string, unknown>>
  readonly jobs: Readonly<Record<string, WorkflowJob>>
  readonly [key: string]: unknown
}

/** `.github/workflows/*.yml` */
export const githubWorkflow = <const T extends GitHubWorkflowArgs>(args: T): GenieOutput<T> => ({
  data: args,
  stringify: () => stringify(args),
})

/** Standard shell defaults for CI run steps. */
export const bashShellDefaults = { run: { shell: 'bash' } } as const

/** Release tag and immutable SHA of every third-party action the generators reference. */
const actionPins = {
  checkout: { repo: 'actions/checkout', sha: 'd23441a48e516b6c34aea4fa41551a30e30af803', version: 'v6.1.0' },
  checkoutV4: { repo: 'actions/checkout', sha: '11d5960a326750d5838078e36cf38b85af677262', version: 'v4.4.0' },
  setupNode: { repo: 'actions/setup-node', sha: '49933ea5288caeca8642d1e84afbd3f7d6820020', version: 'v4.4.0' },
  uploadArtifact: {
    repo: 'actions/upload-artifact',
    sha: 'ea165f8d65b6e75b540449e92b4886f43607fa02',
    version: 'v4.6.2',
  },
  downloadArtifact: {
    repo: 'actions/download-artifact',
    sha: 'd3f86a106a0bac45b974a628896c90dbdf5c8093',
    version: 'v4.3.0',
  },
  attest: { repo: 'actions/attest', sha: '1e69f48acb82d1966a394da916b4c1698aa569d6', version: 'v4.2.2' },
  determinateNix: {
    repo: 'DeterminateSystems/determinate-nix-action',
    sha: '92957199488000b908fdad19f63711000965d8f3',
    version: 'v3.24.1',
  },
  cachix: { repo: 'cachix/cachix-action', sha: '38b082610b782e7e93e209c35fd730d399dee866', version: 'v17' },
  setupBun: { repo: 'oven-sh/setup-bun', sha: '0c5077e51419868618aeaa5fe8019c62421857d6', version: 'v2.2.0' },
  setupDeno: { repo: 'denoland/setup-deno', sha: '22d081ff2d3a40755e97629de92e3bcbfa7cf2ed', version: 'v2.0.5' },
  setupOpentofu: {
    repo: 'opentofu/setup-opentofu',
    sha: 'a1320f892987e89d278cc92dc5adc984fb93aca4',
    version: 'v2.0.2',
  },
  cache: { repo: 'actions/cache', sha: '55cc8345863c7cc4c66a329aec7e433d2d1c52a9', version: 'v6.1.0' },
} as const

/** `uses:` pinned to a SHA, annotated with the release tag as a YAML comment. */
export const pinnedAction = (name: keyof typeof actionPins): { uses: string; $comment: string } => {
  const pin = actionPins[name]
  return { uses: `${pin.repo}@${pin.sha}`, $comment: pin.version }
}

/** `GITHUB_TOKEN` env for steps that let Nix or `gh` talk to GitHub. */
export const githubTokenEnv = (tokenExpression = '${{ github.token }}') => ({ GITHUB_TOKEN: tokenExpression })
