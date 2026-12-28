import { expect, it } from 'vitest'

import { resolveDocsChannel, resolveDocsSiteUrl } from './site-url.ts'

it('uses the explicit deployment origin for corpus links even when Netlify supplies a build URL', () => {
  expect(
    resolveDocsSiteUrl(
      { LIVESTORE_DOCS_SITE_URL: 'https://docs.livestore.dev', DEPLOY_PRIME_URL: 'https://docs' },
      5252,
    ),
  ).toBe('https://docs.livestore.dev')
})

it('keeps the Netlify preview origin when no canonical deployment target is supplied', () => {
  expect(resolveDocsSiteUrl({ DEPLOY_PRIME_URL: 'https://deploy-preview-12--livestore-docs.netlify.app' }, 5252)).toBe(
    'https://deploy-preview-12--livestore-docs.netlify.app',
  )
})

it('preserves configured ports and fails a malformed explicit deployment URL', () => {
  expect(resolveDocsSiteUrl({ LIVESTORE_DOCS_SITE_URL: 'http://localhost:5252/path' }, 5252)).toBe(
    'http://localhost:5252',
  )
  expect(() => resolveDocsSiteUrl({ LIVESTORE_DOCS_SITE_URL: 'docs.livestore.dev' }, 5252)).toThrow()
})

it('keeps development and production defaults when deployment URLs are absent', () => {
  expect(resolveDocsSiteUrl({}, 5252)).toBe('https://localhost:5252')
  expect(resolveDocsSiteUrl({ NODE_ENV: 'production' }, 5252)).toBe('https://dev.docs.livestore.dev')
})

it('selects the stable channel only for the explicit stable deployment origin', () => {
  expect(resolveDocsChannel({ LIVESTORE_DOCS_SITE_URL: 'https://docs.livestore.dev' })).toBe('stable')
  expect(resolveDocsChannel({ LIVESTORE_DOCS_SITE_URL: 'https://docs.livestore.dev/some/path' })).toBe('stable')
  expect(resolveDocsChannel({ LIVESTORE_DOCS_SITE_URL: 'https://dev.docs.livestore.dev' })).toBe('dev')
})

it('keeps local, preview, and branch-only builds on the dev channel', () => {
  expect(resolveDocsChannel({})).toBe('dev')
  expect(resolveDocsChannel({ NODE_ENV: 'production' })).toBe('dev')
  expect(resolveDocsChannel({ DEPLOY_PRIME_URL: 'https://deploy-preview-12--livestore-docs.netlify.app' })).toBe('dev')
  // The production deploy runs on `docs/stable`; the branch name alone must not decide the channel.
  expect(resolveDocsChannel({ GITHUB_REF_NAME: 'docs/stable' })).toBe('dev')
  expect(resolveDocsChannel({ GITHUB_REF_NAME: 'main' })).toBe('dev')
})
