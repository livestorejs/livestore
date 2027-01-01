#!/usr/bin/env bash
# Remove build artifacts: dist, .next, tsbuildinfo and the root .astro.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"

find . \( -name node_modules -o -name .git -o -name .devenv -o -name repos \) -prune -o \
  \( -type d \( -name dist -o -name .next \) -o -name '*.tsbuildinfo' \) -print0 |
  xargs -0 rm -rf
rm -rf .astro
