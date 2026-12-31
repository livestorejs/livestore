#!/usr/bin/env bash
# The examples workspace (examples/) has its own lockfile. Usage: examples.sh install | build
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"

# The examples pin their own packageManager; use the workspace's pnpm instead of switching.
export npm_config_manage_package_manager_versions=false
case "${1:-}" in
  install) pnpm install --frozen-lockfile --dir examples ;;
  build) pnpm --dir examples --filter 'livestore-example-*' --workspace-concurrency=1 build ;;
  *) echo "Usage: examples.sh install|build" >&2; exit 1 ;;
esac
