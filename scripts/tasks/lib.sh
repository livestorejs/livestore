# shellcheck shell=bash
# Sourced by every task script: strict mode, the workspace root as cwd, and the workspace's
# binaries (`mono`, oxfmt, tsgo, ...) on PATH, so a task behaves the same from any shell or cwd.
set -euo pipefail
WORKSPACE_ROOT=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
export WORKSPACE_ROOT
cd "$WORKSPACE_ROOT"
export PATH="$WORKSPACE_ROOT/scripts/bin:$WORKSPACE_ROOT/scripts/node_modules/.bin:$WORKSPACE_ROOT/node_modules/.bin:$PATH"
