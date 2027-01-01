#!/usr/bin/env bash
# Markdown pages must not import ESM: such pages have to be .mdx.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"

matches=$(grep -rl '^import ' docs/src/content/docs --include='*.md' 2>/dev/null || true)
violations=$(printf '%s\n' "$matches" | grep -v '^docs/src/content/docs/api/' || true)

if [ -n "$violations" ]; then
  echo "Error: Found .md files with import statements. These must be renamed to .mdx:"
  printf '%s\n' "$violations" | while IFS= read -r path; do
    [ -n "$path" ] && echo "  - $path"
  done
  exit 1
fi
