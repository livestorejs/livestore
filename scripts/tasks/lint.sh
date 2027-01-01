#!/usr/bin/env bash
# The repository's lint gate (CI's `lint` job): formatting, type-aware oxlint, generated-file
# freshness, circular imports and Markdown imports. With --fix, formatting, lint fixes and
# regeneration run first, then the remaining checks. Every check runs, so one pass lists every
# failure.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"

paths=(packages tests scripts docs .github)
oxlint=(oxlint -c .oxlintrc.json --import-plugin --deny-warnings --type-aware --tsconfig tsconfig.dev.json)

if [ "${1:-}" = --fix ]; then
  checks=(
    "oxfmt ${paths[*]}"
    "${oxlint[*]} --fix ${paths[*]}"
    "bun genie/generate.ts"
  )
else
  checks=(
    "oxfmt --check ${paths[*]}"
    "${oxlint[*]} ${paths[*]}"
    "bun genie/generate.ts --check"
  )
fi
checks+=(
  "madge --circular --no-spinner examples/*/src packages/*/*/src"
  "bash scripts/tasks/check-md-imports.sh"
)

failed=()
for check in "${checks[@]}"; do
  echo "::group::$check"
  # Word splitting and globbing of $check are intended: each entry is one command line.
  # shellcheck disable=SC2086
  if ! $check; then failed+=("$check"); fi
  echo "::endgroup::"
done

if [ "${#failed[@]}" -gt 0 ]; then
  printf 'Lint failed:\n' >&2
  printf '  - %s\n' "${failed[@]}" >&2
  exit 1
fi
