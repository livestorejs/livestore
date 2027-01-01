/**
 * CI building blocks for jobs that run on the plain toolchain (Node, Bun, pnpm) instead of Nix:
 * install steps, dependency caches and task commands. A job runs a task exactly as a contributor
 * does, with `pnpm run <task>`, so CI and local runs share one task registry (root package.json).
 */

import { pinnedAction } from './github-workflow.ts'

/** Toolchain versions CI installs. pnpm comes from `package.json#packageManager`. */
export type Toolchain = {
  /** Node major or exact version for `actions/setup-node`. */
  readonly node: string
  /** Exact Bun version. */
  readonly bun: string
}

/** Node and Bun, then the exact pnpm that `package.json#packageManager` declares. */
export const toolchainSteps = (toolchain: Toolchain) =>
  [
    { name: 'Set up Node', ...pinnedAction('setupNode'), with: { 'node-version': toolchain.node } },
    { name: 'Set up Bun', ...pinnedAction('setupBun'), with: { 'bun-version': toolchain.bun } },
    {
      name: 'Install pnpm',
      run: [
        'npm install --global --no-fund --no-audit "$(node -p "require(\'./package.json\').packageManager")"',
        'echo "PNPM_STORE_PATH=$(pnpm store path --silent)" >> "$GITHUB_ENV"',
      ].join('\n'),
    },
  ] as const

/**
 * Restore the pnpm content store, keyed by the lockfiles, then install the workspace. Every job
 * restores; whichever job finishes first with a new key saves it. A missing package is fetched, so
 * a partial store costs time but never correctness.
 */
export const pnpmInstallSteps = (opts: { lockfiles: readonly string[] }) =>
  [
    {
      name: 'Restore pnpm store',
      ...pinnedAction('cache'),
      with: {
        path: '${{ env.PNPM_STORE_PATH }}',
        key: `pnpm-store-\${{ runner.os }}-\${{ hashFiles(${opts.lockfiles.map((file) => `'${file}'`).join(', ')}) }}`,
        'restore-keys': 'pnpm-store-${{ runner.os }}-',
      },
    },
    { name: 'Install dependencies', run: 'pnpm install --frozen-lockfile' },
  ] as const

/** Put workspace binaries (`mono`, oxfmt, vitest, ...) on PATH for later steps. */
export const workspacePathStep = (binDirs: readonly string[]) => ({
  name: 'Add workspace binaries to PATH',
  run: binDirs.map((dir) => `echo "$GITHUB_WORKSPACE/${dir}" >> "$GITHUB_PATH"`).join('\n'),
})

/**
 * Chromium for Playwright (and Puppeteer, which reuses it), from the Playwright version the
 * workspace installs. The browser download is cached; system libraries are installed each run.
 */
export const playwrightSteps = (opts: { playwrightVersion: string; installFrom: string }) =>
  [
    {
      name: 'Restore Playwright browsers',
      ...pinnedAction('cache'),
      with: {
        path: '~/.cache/ms-playwright',
        key: `playwright-\${{ runner.os }}-${opts.playwrightVersion}`,
      },
    },
    {
      name: 'Install Playwright Chromium',
      run: `pnpm --dir ${opts.installFrom} exec playwright install --with-deps chromium`,
    },
  ] as const

/** Deno, which the Netlify CLI uses to bundle edge functions. */
export const denoStep = (version: string) => ({
  name: 'Set up Deno',
  ...pinnedAction('setupDeno'),
  with: { 'deno-version': version },
})

/** The shell command that runs a root package.json script, as a contributor would. */
export const runTask = (task: string, ...args: string[]) => ['pnpm', 'run', task, ...args].join(' ')
