#!/usr/bin/env bash
# Run one CI phase with a hard timeout, its output teed to <log-dir>/<name>.log, and a heartbeat
# (timestamp + matching processes every minute) in <log-dir>/<name>-heartbeat.log, so a hung phase
# leaves evidence in the uploaded logs.
# Usage: ci-phase.sh <log-dir> <name> <timeout> -- <command...>
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"

log_dir=$1 name=$2 limit=$3
shift 3
[ "${1:-}" = -- ] && shift
mkdir -p "$log_dir"

(
  while true; do
    echo "[heartbeat] $(date -u +%Y-%m-%dT%H:%M:%SZ) $name still running"
    pgrep -af 'astro|chromium|chrome_crashpad_handler|netlify|node|bun|mono' || true
    sleep 60
  done
) >"$log_dir/$name-heartbeat.log" 2>&1 &
heartbeat_pid=$!
trap 'kill "$heartbeat_pid" 2>/dev/null || true' EXIT

timeout --signal=TERM --kill-after=2m "$limit" "$@" 2>&1 | tee "$log_dir/$name.log"
