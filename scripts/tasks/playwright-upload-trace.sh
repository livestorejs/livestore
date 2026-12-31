#!/usr/bin/env bash
# Upload a Playwright suite's report to Netlify (skipped without NETLIFY_AUTH_TOKEN).
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"

suite="${1:-${PLAYWRIGHT_SUITE:-}}"

if [ -z "$suite" ]; then
  echo "Usage: playwright-upload-trace.sh <suite> (or PLAYWRIGHT_SUITE)" >&2
  exit 1
fi

if [ -n "${NETLIFY_AUTH_TOKEN:-}" ]; then
  bunx netlify-cli deploy --no-build --dir=tests/integration/playwright-report --site livestore-ci --filter @local/tests-integration --alias "$suite-$(git rev-parse --short HEAD)"
else
  echo "Skipping Netlify deploy: NETLIFY_AUTH_TOKEN not set"
fi
