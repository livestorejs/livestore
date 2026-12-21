import { baseTsconfigCompilerOptions, tsconfigJson } from './repo.ts'

/**
 * Type-checks the config generator: the library, the runner and every `*.genie.ts` source.
 * Sources run directly with bun, so nothing is emitted. Globs skip dot-directories and dotfiles
 * unless a pattern segment starts with `.`, hence the explicit dot entries.
 */
export default tsconfigJson({
  compilerOptions: {
    ...baseTsconfigCompilerOptions,
    module: 'ESNext',
    moduleResolution: 'Bundler',
    moduleDetection: 'force',
    noEmit: true,
    declaration: false,
    declarationMap: false,
    sourceMap: false,
    rootDir: '..',
    types: ['node'],
  },
  include: [
    './**/*.ts',
    '../**/*.genie.ts',
    '../.*.genie.ts',
    '../.changeset/**/*.genie.ts',
    '../.github/**/*.genie.ts',
    '../**/.oxlintrc.json.genie.ts',
  ],
  exclude: ['../**/node_modules', '../**/dist', '../examples'],
})
