/** Public origin of the stable docs site, built from `docs/stable` by `deploy-prod.yml`. */
export const DOCS_STABLE_ORIGIN = 'https://docs.livestore.dev'

/** Public origin of the dev docs site, built from `main`. */
export const DOCS_DEV_ORIGIN = 'https://dev.docs.livestore.dev'

/**
 * Which public docs surface a build is for. `stable` documents the latest release and links the
 * production example demos; `dev` documents unreleased `main` and links the dev demos.
 */
export type DocsChannel = 'stable' | 'dev'

/** The deploy command supplies the canonical origin before Netlify adds its build URL. */
export const resolveDocsSiteUrl = (env: Record<string, string | undefined>, port: number): string => {
  const configured = env.LIVESTORE_DOCS_SITE_URL ?? env.DEPLOY_PRIME_URL
  if (configured !== undefined) return new URL(configured).origin
  return env.NODE_ENV === 'production' ? DOCS_DEV_ORIGIN : `https://localhost:${port}`
}

/**
 * Derives the channel from the explicit deployment origin rather than the git branch: production
 * docs are built from `docs/stable`, so a branch check (`=== 'main'`) mislabels them as dev.
 * Only a build whose `LIVESTORE_DOCS_SITE_URL` is the stable origin (set by
 * `mono docs deploy --prod`) is stable; local, preview, and dev builds default to `dev`.
 */
export const resolveDocsChannel = (env: Record<string, string | undefined>): DocsChannel => {
  const configured = env.LIVESTORE_DOCS_SITE_URL
  if (configured === undefined) return 'dev'
  return new URL(configured).origin === DOCS_STABLE_ORIGIN ? 'stable' : 'dev'
}
