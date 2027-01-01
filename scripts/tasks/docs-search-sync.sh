#!/usr/bin/env bash
# Sync one docs surface's Mixedbread vector store from the docs Markdown sources. Each surface owns
# its store, so it only searches content it serves: `dev` tracks main, `prod` the stable release.
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"

case "${1:-}" in
  dev) store_var=MXBAI_VECTOR_STORE_ID_DEV ;;
  prod) store_var=MXBAI_VECTOR_STORE_ID_PROD ;;
  *) echo "Usage: docs-search-sync.sh dev|prod" >&2; exit 1 ;;
esac
: "${MXBAI_API_KEY:?Missing MXBAI_API_KEY secret}"
store_id="${!store_var:?Missing $store_var secret}"
timeout --signal=TERM --kill-after=1m 10m \
  pnpm --dir docs exec mxbai store sync "$store_id" \
    "./src/content/**/*.mdx" \
    "./src/content/**/*.md" \
    --yes --strategy fast
