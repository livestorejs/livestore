import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { exampleDeployments } from '@local/shared'

import { formatDeploymentSummaryMarkdown } from '../commands/examples/deploy-examples.ts'
import { cloudflareExamples, cloudflareExamplesBySlug } from './cloudflare-manifest.ts'
import { CLOUDFLARE_WORKERS_SUBDOMAIN_FALLBACK, resolveWorkerUrl } from './cloudflare.ts'

const repoRoot = path.resolve(import.meta.dirname, '../../..')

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

  /**
   * `durableObjects` is not read by the deploy (Wrangler config is), so nothing else catches the
   * manifest misdescribing a Worker, as it did for `web-todomvc-script`.
   */
  it.each(cloudflareExamples)('lists the Durable Objects $slug binds in every deploy env', (example) => {
    const wranglerToml = fs.readFileSync(path.join(repoRoot, example.repoRelativePath, 'wrangler.toml'), 'utf8')
    const boundClasses = new Set(
      Array.from(wranglerToml.matchAll(/^class_name\s*=\s*"([^"]+)"/gm), (match) => match[1]),
    )

    expect(boundClasses).toEqual(new Set(example.durableObjects))

    // Wrangler does not inherit bindings into `[env.*]`, so each deploy env must bind them itself.
    for (const env of [example.aliases.prod, example.aliases.dev, example.aliases.preview]) {
      expect(wranglerToml.includes(`[[env.${env}.durable_objects.bindings]]`)).toBe(example.durableObjects.length > 0)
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
