import { oxfmtConfig } from './genie/lib/config-files.ts'

/** Formatting baseline shared with the overengineeringstudio repos (formerly from effect-utils). */
const baseOxfmtOptions = {
  semi: false,
  singleQuote: true,
  printWidth: 100,
  tabWidth: 2,
  useTabs: false,
  trailingComma: 'all',
  experimentalSortImports: {
    groups: ['builtin', 'external', 'internal', ['parent', 'sibling', 'index']],
    internalPattern: ['@overeng/', '@local/'],
    newlinesBetween: true,
  },
  experimentalSortPackageJson: true,
} as const

/**
 * Baseline ignores: generated PR-snapshot validator scripts (kept byte-identical to their
 * templates), dependency/build output, and generated JSON manifests whose layout the generator owns.
 */
const baseOxfmtIgnorePatterns = [
  '**/.github/scripts/pr-snapshot-artifact.mjs',
  '**/.github/scripts/pr-snapshot-artifact.test.mjs',
  '**/node_modules/**',
  '**/.pnpm/**',
  '**/.pnpm-store/**',
  '**/dist/**',
  '**/storybook-static/**',
  '**/.turbo/**',
  '**/tmp/**',
  '**/*.gen.ts',
  '**/*.gen.tsx',
  '**/*.generated.ts',
  '**/*.generated.tsx',
  '**/package.json',
  '**/tsconfig.json',
  '**/tsconfig.*.json',
]

export default oxfmtConfig({
  ...baseOxfmtOptions,

  // LiveStore uses 120 char width (base is 100)
  printWidth: 120,

  // Override import sorting for livestore packages
  experimentalSortImports: {
    ...baseOxfmtOptions.experimentalSortImports,
    internalPattern: ['@livestore/', '@local/'],
  },

  ignorePatterns: [
    ...baseOxfmtIgnorePatterns,
    '**/node_modules/**',
    '**/.pnpm/**',
    '**/.pnpm-store/**',
    'tests/integration/node_modules/**',
    // Exclude MDX files — oxfmt has idempotency issues with MDX formatting
    '**/*.mdx',
    // Exclude Astro-generated type definitions — Astro regenerates these in its own style
    'docs/.astro/**',
    // Exclude Netlify build artifacts — bundled .mjs files trigger oxfmt sort_imports panic (oxc#17788)
    // Remove once oxfmt ≥0.24.0 lands in nixpkgs (then move it into the baseline above)
    'docs/.netlify/**',
    '**/playwright-report/**',
    '**/test-results/**',
  ],
})
