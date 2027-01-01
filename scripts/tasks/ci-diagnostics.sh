#!/usr/bin/env bash
# Failure-time process snapshot for a CI phase's log directory (and its deploy-state file, if any).
# Usage: ci-diagnostics.sh <log-dir>
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"

log_dir=$1
mkdir -p "$log_dir"
date -u +%Y-%m-%dT%H:%M:%SZ | tee "$log_dir/failure-timestamp.log"
ps -eo pid,ppid,etime,pcpu,pmem,comm,args >"$log_dir/ps-full.log" || true
pgrep -af 'astro|chromium|chrome_crashpad_handler|netlify|node|mono' >"$log_dir/pgrep-procs.log" || true
if [ -f "$log_dir/deploy-state.json" ]; then
  echo "--- deploy-state.json ---"
  cat "$log_dir/deploy-state.json"
fi
