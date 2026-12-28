import { describe, expect, it } from 'vitest'

import { exampleDeployments } from '@local/shared'

import { formatDeploymentSummaryMarkdown } from '../commands/examples/deploy-examples.ts'
import { cloudflareExamplesBySlug } from './cloudflare-manifest.ts'
import { CLOUDFLARE_WORKERS_SUBDOMAIN_FALLBACK, resolveWorkerUrl } from './cloudflare.ts'

describe('cloudflare example manifest', () => {
  /**
   * `example-deployments.ts` owns the demo URLs the docs link and `validate-links` probes; the deploy
   * script derives where each Worker actually goes live. They must name the same hosts.
   */
  it.each(exampleDeployments)('deploys $slug to the prod/dev URLs the docs link', (deployment) => {
    const example = cloudflareExamplesBySlug.get(deployment.slug)
    if (example === undefined) throw new Error(`${deployment.slug} is linked from the docs but never deployed`)

    for (const kind of ['prod', 'dev'] as const) {
      expect(resolveWorkerUrl({ example, kind, workersSubdomain: CLOUDFLARE_WORKERS_SUBDOMAIN_FALLBACK })).toBe(
        deployment.endpoints[kind].url,
      )
    }
  })

  it('reports the deployed workers.dev URL in the deploy summary', () => {
    const markdown = formatDeploymentSummaryMarkdown([
      {
        example: 'web-todomvc',
        workerName: 'example-web-todomvc',
        env: 'prod',
        url: 'https://example-web-todomvc.livestore.workers.dev',
      },
    ])

    expect(markdown).toContain('https://example-web-todomvc.livestore.workers.dev')
  })
})
