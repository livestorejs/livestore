import { Schema } from '@livestore/utils/effect'
import { getExampleDeployment } from '@local/shared'

export const CloudflareExampleSchema = Schema.Struct({
  /**
   * Machine-friendly identifier used by CLI filters (e.g. `web-todomvc`).
   * Matches the folder name under `examples/`.
   */
  slug: Schema.String,
  /**
   * Cloudflare Worker name prefix. The deploy command appends `-dev` or a preview suffix when needed.
   * Example: `example-web-todomvc`. The Worker is served at
   * `https://<worker-name>.<workers-subdomain>.workers.dev`; there are no custom domains.
   */
  workerName: Schema.String,
  /** Path from repo root to the example (used as `cwd` for build/deploy). */
  repoRelativePath: Schema.String,
  /** Subfolder under `dist/` where the worker build (including `wrangler.json`) lands. */
  buildOutputDir: Schema.String,
  /**
   * Durable Object class names the Worker binds, e.g. `['SyncBackendDO']`. Descriptive only: the
   * deploy takes bindings and migrations from the example's `wrangler.toml` (via the `wrangler.json`
   * the Vite Cloudflare plugin generates), and `cloudflare-manifest.test.ts` keeps this list equal
   * to the classes bound there.
   */
  durableObjects: Schema.Array(Schema.String),
  /**
   * Aliases used to derive environment names. `prod` typically matches the Worker name,
   * while `dev` gets `-dev` appended. Preview deployments reuse `prod`.
   */
  aliases: Schema.Struct({
    prod: Schema.String,
    dev: Schema.String,
    preview: Schema.String,
  }),
})

export type CloudflareExample = typeof CloudflareExampleSchema.Type

/**
 * Manifest describing how each example maps to Cloudflare Workers.
 * Used by the examples deploy workflow to orchestrate builds and deploys.
 *
 * Examples linked from the docs take their Worker name from `@local/shared`'s
 * `exampleDeployments`, which owns the public demo URLs, so the deployed Worker and the
 * linked URL cannot drift apart.
 */
export const cloudflareExamples: readonly CloudflareExample[] = [
  {
    slug: 'web-linearlite',
    workerName: getExampleDeployment('web-linearlite').workerName,
    repoRelativePath: 'examples/web-linearlite',
    buildOutputDir: 'server',
    durableObjects: ['SyncBackendDO'],
    aliases: {
      prod: 'prod',
      dev: 'dev',
      preview: 'preview',
    },
  },
  {
    slug: 'web-todomvc',
    workerName: getExampleDeployment('web-todomvc').workerName,
    repoRelativePath: 'examples/web-todomvc',
    buildOutputDir: 'example_web_todomvc',
    durableObjects: [],
    aliases: {
      prod: 'prod',
      dev: 'dev',
      preview: 'preview',
    },
  },
  {
    slug: 'web-todomvc-script',
    // Not linked from the docs, so it has no `exampleDeployments` entry.
    workerName: 'example-web-todomvc-script',
    repoRelativePath: 'examples/web-todomvc-script',
    buildOutputDir: 'example_web_todomvc_script',
    durableObjects: ['SyncBackendDO'],
    aliases: {
      prod: 'prod',
      dev: 'dev',
      preview: 'preview',
    },
  },
  {
    slug: 'web-todomvc-sync-cf',
    workerName: getExampleDeployment('web-todomvc-sync-cf').workerName,
    repoRelativePath: 'examples/web-todomvc-sync-cf',
    buildOutputDir: 'example_web_todomvc_sync_cf',
    durableObjects: ['SyncBackendDO'],
    aliases: {
      prod: 'prod',
      dev: 'dev',
      preview: 'preview',
    },
  },
]

export const cloudflareExamplesBySlug = new Map(cloudflareExamples.map((example) => [example.slug, example]))
