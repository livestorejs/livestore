#!/usr/bin/env bash
# Prepare a Changesets release plan, regenerate manifests, and keep prerelease intent.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"

# Changesets bumps the generated package manifests in place; sync-version-source
# then moves release/version.json (their generator input) to the same version.
pnpm exec changeset version
bun scripts/src/commands/changesets.ts restore-prerelease-changesets
bun scripts/src/commands/changesets.ts sync-version-source
# Re-render the manifests from the synced version source so they match the generator.
bun genie/generate.ts
bun scripts/src/commands/changesets.ts sync-standalone-consumers
pnpm install --lockfile-only --no-frozen-lockfile
bun scripts/src/commands/changesets.ts assert-fixed-versions
bun scripts/src/commands/changesets.ts write-release-plan --npm-tag "${LIVESTORE_NPM_TAG:-latest}"
