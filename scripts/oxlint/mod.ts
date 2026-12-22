import { explicitBooleanCompareRule } from './explicit-boolean-compare.ts'

/** LiveStore's oxlint JS plugin, loaded through `.oxlintrc.json#jsPlugins`. */
export default {
  meta: { name: 'overeng' },
  rules: { 'explicit-boolean-compare': explicitBooleanCompareRule },
}
