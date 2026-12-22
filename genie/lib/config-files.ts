/**
 * Generators for small JSON config files: tsconfig, oxlint, oxfmt, GitHub rulesets and labels.
 *
 * Output conventions adapted from effect-utils (Apache-2.0): `$schema` first, fixed key order,
 * labels sorted by name.
 */

import { type GenieOutput, orderedJson } from './core.ts'

/** tsconfig.json content (compiler options are passed through unchanged). */
export type TsconfigArgs = {
  readonly compilerOptions?: Readonly<Record<string, unknown>>
  readonly include?: readonly string[]
  readonly exclude?: readonly string[]
  readonly files?: readonly string[]
  readonly references?: readonly { readonly path: string }[]
}

/** tsconfig.json; spread shared compiler options instead of using `extends`. */
export const tsconfigJson = <const T extends TsconfigArgs>(args: T): GenieOutput<T> => ({
  data: args,
  stringify: () => `${JSON.stringify(args, null, 2)}\n`,
})

/** .oxlintrc.json content. */
export type OxlintConfigArgs = {
  readonly plugins?: readonly string[]
  readonly jsPlugins?: readonly string[]
  readonly env?: Readonly<Record<string, boolean>>
  readonly globals?: Readonly<Record<string, string>>
  readonly ignorePatterns?: readonly string[]
  readonly settings?: Readonly<Record<string, unknown>>
  readonly categories?: Readonly<Record<string, string>>
  readonly rules?: Readonly<Record<string, unknown>>
  readonly overrides?: readonly {
    readonly files: readonly string[]
    readonly rules?: Readonly<Record<string, unknown>>
  }[]
}

/** .oxlintrc.json */
export const oxlintConfig = <const T extends OxlintConfigArgs>(args: T): GenieOutput<T> => ({
  data: args,
  stringify: () =>
    orderedJson(
      {
        $schema: 'https://raw.githubusercontent.com/oxc-project/oxc/main/npm/oxlint/configuration_schema.json',
        ...args,
      },
      [
        '$schema',
        'plugins',
        'jsPlugins',
        'env',
        'globals',
        'extends',
        'ignorePatterns',
        'settings',
        'categories',
        'rules',
        'overrides',
      ],
    ),
})

/** .oxfmtrc.json content. */
export type OxfmtConfigArgs = {
  readonly semi?: boolean
  readonly singleQuote?: boolean
  readonly printWidth?: number
  readonly tabWidth?: number
  readonly useTabs?: boolean
  readonly trailingComma?: 'all' | 'es5' | 'none'
  readonly experimentalSortImports?: Readonly<Record<string, unknown>>
  readonly experimentalSortPackageJson?: boolean
  readonly ignorePatterns?: readonly string[]
}

/** .oxfmtrc.json */
export const oxfmtConfig = <const T extends OxfmtConfigArgs>(args: T): GenieOutput<T> => ({
  data: args,
  stringify: () =>
    orderedJson(
      {
        $schema: 'https://raw.githubusercontent.com/nicksrandall/oxfmt/refs/heads/main/configuration_schema.json',
        ...args,
      },
      [
        '$schema',
        'semi',
        'singleQuote',
        'printWidth',
        'tabWidth',
        'useTabs',
        'trailingComma',
        'bracketSpacing',
        'arrowParens',
        'endOfLine',
        'experimentalSortImports',
        'experimentalSortPackageJson',
        'ignorePatterns',
      ],
    ),
})

/** GitHub repository ruleset (REST payload shape), applied by `mono github rulesets sync`. */
export type GithubRulesetArgs = {
  readonly name: string
  readonly enforcement: 'active' | 'evaluate' | 'disabled'
  readonly target: 'branch' | 'tag'
  readonly conditions: {
    readonly ref_name: { readonly include: readonly string[]; readonly exclude: readonly string[] }
  }
  readonly rules: readonly { readonly type: string; readonly parameters?: Readonly<Record<string, unknown>> }[]
  readonly bypass_actors: readonly Readonly<Record<string, unknown>>[]
}

/** GitHub ruleset JSON. */
export const githubRuleset = <const T extends GithubRulesetArgs>(args: T): GenieOutput<T> => ({
  data: args,
  stringify: () => `${JSON.stringify(args, null, 2)}\n`,
})

/** One GitHub label. */
export type LabelDef = { readonly name: string; readonly color: string; readonly description: string }

/** Label desired state, reconciled by the repo settings tooling. */
export type GithubLabelsArgs = {
  readonly labels: readonly LabelDef[]
  /** Labels to delete. */
  readonly deprecated?: readonly string[]
  /** Labels whose issues move to another label before deletion. */
  readonly legacyMigrations?: readonly { readonly from: string; readonly to: string }[]
}

/** labels.json: labels sorted by name with lower-case colors; lists sorted for stable diffs. */
export const githubLabels = <const T extends GithubLabelsArgs>(args: T): GenieOutput<T> => ({
  data: args,
  stringify: () =>
    `${JSON.stringify(
      {
        labels: args.labels
          .map((label) => ({ name: label.name, color: label.color.toLowerCase(), description: label.description }))
          .toSorted((a, b) => a.name.localeCompare(b.name)),
        deprecated: args.deprecated === undefined ? undefined : [...args.deprecated].toSorted(),
        legacyMigrations:
          args.legacyMigrations === undefined
            ? undefined
            : [...args.legacyMigrations].toSorted((a, b) => a.from.localeCompare(b.from)),
      },
      null,
      2,
    )}\n`,
})
