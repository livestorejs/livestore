#!/usr/bin/env bash
# Run one Playwright integration suite; devtools also runs its package-version-skew scenarios.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"

suite="${1:-${PLAYWRIGHT_SUITE:-}}"

if [ -z "$suite" ]; then
  echo "Usage: playwright-suite.sh <suite> (or PLAYWRIGHT_SUITE)" >&2
  exit 1
fi

mono test integration "$suite"
if [ "$suite" = devtools ]; then
  LIVESTORE_TEST_DEVTOOLS_VERSION_SKEW=1 \
    PLAYWRIGHT_HTML_OUTPUT_DIR=playwright-report/version-skew \
    bun tests/integration/scripts/run-tests.ts devtools --grep 'package version skew' --workers 1
fi
