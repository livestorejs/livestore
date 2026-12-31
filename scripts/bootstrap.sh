#!/bin/sh
# Prepare a checkout for development: check the toolchain (Node 24, Bun, the exact pnpm from
# package.json#packageManager), run a frozen install and enable the repository's git hooks.
# It never installs tools globally. Browser tests additionally need `pnpm run setup:browsers`.

set -eu

workspace_root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
cd "$workspace_root"

# Fail before touching dependency state when the toolchain is incomplete.
command -v node >/dev/null 2>&1 || { echo 'LiveStore development requires Node.js 24.' >&2; exit 1; }
node_major=$(node -p "process.versions.node.split('.')[0]")
[ "$node_major" = '24' ] || { echo "LiveStore development requires Node.js 24; found $(node --version)." >&2; exit 1; }

required_bun=$(cat .bun-version)
command -v bun >/dev/null 2>&1 || { echo "LiveStore development requires Bun $required_bun." >&2; exit 1; }
actual_bun=$(bun --version)
# CI and the Docker image run exactly .bun-version; another Bun usually works, so only warn.
[ "$actual_bun" = "$required_bun" ] || echo "Warning: CI uses Bun $required_bun; found $actual_bun." >&2

command -v pnpm >/dev/null 2>&1 || { echo 'LiveStore development requires the pnpm version declared by package.json#packageManager.' >&2; exit 1; }
package_manager=$(node -p "require('./package.json').packageManager")
required_pnpm=${package_manager#pnpm@}
[ "$required_pnpm" != "$package_manager" ] || { echo "Unsupported packageManager: $package_manager" >&2; exit 1; }
actual_pnpm=$(pnpm --version)
# Exact pnpm parity keeps the committed lockfile interpretation deterministic.
[ "$actual_pnpm" = "$required_pnpm" ] || {
  echo "LiveStore development requires pnpm $required_pnpm; found $actual_pnpm." >&2
  exit 1
}

echo "Toolchain: Node $(node --version), pnpm $actual_pnpm, Bun $actual_bun"
pnpm install --frozen-lockfile

# Pre-commit runs `pnpm run check`. Only set the hooks path when none is configured (or it is the
# retired devenv one, whose hook calls devenv), so a contributor's own hook setup wins. Skip outside
# a git checkout (the Docker image has none).
hooks_path=$(git config --get core.hooksPath 2>/dev/null || true)
if git rev-parse --git-dir >/dev/null 2>&1 && { [ -z "$hooks_path" ] || [ "$hooks_path" = .git-hooks ]; }; then
  git config core.hooksPath .githooks
  echo 'Enabled the pre-commit hook (.githooks/pre-commit); disable with: git config --unset core.hooksPath'
fi
