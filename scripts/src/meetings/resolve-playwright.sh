#!/usr/bin/env bash
# Resolves the Playwright browsers from the nixpkgs revision pinned in devenv.lock (the same
# browsers the dev shell uses) without entering the dev shell, and exposes a small wrapper
# that runs `$PLAYWRIGHT_BIN` against them.
set -euo pipefail

nixpkgs_revision=$(jq -er '.nodes.nixpkgs.locked.rev' devenv.lock)
nixpkgs_ref="${LIVESTORE_NIXPKGS_FLAKE_REF:-github:NixOS/nixpkgs/$nixpkgs_revision}"
browsers=$(nix build --no-link --print-out-paths --impure --expr \
  "(builtins.getFlake \"$nixpkgs_ref\").legacyPackages.\${builtins.currentSystem}.playwright-driver.browsers.override { withWebkit = false; }")

wrapper_dir="${RUNNER_TEMP:-$(mktemp -d)}/meeting-playwright"
mkdir -p "$wrapper_dir"
cat > "$wrapper_dir/playwright" <<WRAPPER
#!/usr/bin/env bash
export PLAYWRIGHT_BROWSERS_PATH='$browsers'
exec "\${PLAYWRIGHT_BIN:-\$PWD/node_modules/.bin/playwright}" "\$@"
WRAPPER
chmod +x "$wrapper_dir/playwright"
printf 'MEETING_PLAYWRIGHT_WRAPPER=%s\n' "$wrapper_dir/playwright" >> "${GITHUB_ENV:?GITHUB_ENV is required}"
