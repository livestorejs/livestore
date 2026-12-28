import { execFileSync } from 'node:child_process'

import { liveStoreVersion } from '@livestore/common'
import { isNonEmptyString } from '@livestore/utils'

import { resolveDocsChannel } from '../utils/site-url.ts'

export const officeHours = [
  'https://www.youtube.com/embed/X2Ia7vc-190', // 4
  'https://www.youtube.com/embed/_VDSqi3k-gE', // 3
  'https://www.youtube.com/embed/MenhU6n0r5c', // 2
  'https://www.youtube.com/embed/2GYKgI1GU8k', // 1
]

export const getBranchName = () => {
  for (const value of [process.env.GITHUB_BRANCH_NAME, process.env.GITHUB_HEAD_REF, process.env.GITHUB_REF_NAME]) {
    if (isNonEmptyString(value) === true) return value
  }

  try {
    const branchName = execFileSync('git', ['branch', '--show-current'], { encoding: 'utf8' }).trim()
    if (isNonEmptyString(branchName) === true) return branchName
  } catch {}

  throw new Error(
    'Unable to determine the documentation branch. Set GITHUB_BRANCH_NAME, GITHUB_HEAD_REF, or GITHUB_REF_NAME.',
  )
}

export const versionNpmSuffix = liveStoreVersion.includes('dev') === true ? `@${liveStoreVersion}` : ''

export const npmTagSuffix = liveStoreVersion.includes('dev') === true ? '@dev' : ''

/**
 * Stable (docs.livestore.dev, built from `docs/stable`) vs dev (dev.docs.livestore.dev, built from
 * `main`). Keyed on the explicit deployment origin, not the branch name — see `resolveDocsChannel`.
 */
export const DOCS_CHANNEL = resolveDocsChannel(process.env)

export const makeTiged = (example: string, approach: 'bunx' | 'pnpm dlx' | 'npx') => {
  const hashSuffix = `#${getBranchName()}`
  // The quotes around the github URI are necessary for certain shells (e.g. zsh) to parse correctly
  return `${approach} tiged "github:livestorejs/livestore/examples/${example}${hashSuffix}" livestore-app`
}

export const makeCreate = (example: string, approach: 'bunx' | 'pnpm dlx' | 'npx' | 'yarn dlx') => {
  const branch = getBranchName()
  const branchFlag = branch !== 'main' ? ` --branch ${branch}` : ''
  const packageName = `@livestore/cli${npmTagSuffix}`
  return `${approach} ${packageName} create --example ${example}${branchFlag} livestore-app`
}
