#!/usr/bin/env bash
# Verify and repack the public DevTools artifact for LIVESTORE_RELEASE_VERSION. Arguments: --dry-run | --publish | nothing (pack only).
source "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"

: "${LIVESTORE_RELEASE_VERSION:?Set LIVESTORE_RELEASE_VERSION to the LiveStore release-group version}"
artifact_args=(--manifest "${LIVESTORE_DEVTOOLS_MANIFEST:-release/devtools-artifact.json}")
if [[ -n "${LIVESTORE_DEVTOOLS_METADATA:-}" || -n "${LIVESTORE_DEVTOOLS_TARBALL:-}" || -n "${LIVESTORE_DEVTOOLS_CHROME_ZIP:-}" ]]; then
  echo "release:devtools-artifact repack requires LIVESTORE_DEVTOOLS_MANIFEST so release-candidate certification can bind to the selected artifact." >&2
  echo "Use release:devtools-artifact:verify for direct metadata/tarball integrity checks." >&2
  exit 1
fi
certification_path="${LIVESTORE_DEVTOOLS_CERTIFICATION:-release/devtools-artifact.certification.json}"
if [[ -f "$certification_path" ]]; then
  artifact_args+=(--certification "$certification_path")
fi
if [[ "${LIVESTORE_DEVTOOLS_ALLOW_UNCERTIFIED_REPACK:-}" = "1" ]]; then
  artifact_args+=(--allow-uncertified)
fi

bun scripts/src/commands/devtools-artifact.ts repack \
  "${artifact_args[@]}" \
  --version "$LIVESTORE_RELEASE_VERSION" \
  --out-dir "${LIVESTORE_DEVTOOLS_OUT_DIR:-$(mktemp -d)}" \
  "$@"
