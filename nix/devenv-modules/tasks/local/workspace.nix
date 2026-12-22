/**
  Core workspace tasks: install, setup, type check, lint and the check
  aggregates.

  JS tooling (oxlint, oxfmt, tsgo) comes from root `devDependencies`, so the
  dev shell and the Minimal Setup run the same lockfile-pinned binaries; this
  module only orders them.
*/
{ pkgs, ... }:
let
  pnpm = import ../../../pnpm.nix { inherit pkgs; };
  git = "${pkgs.git}/bin/git";

  # Every task body starts at the repo root so tasks behave the same from any cwd.
  sh = body: ''
    set -euo pipefail
    cd "$DEVENV_ROOT"
    ${body}
  '';

  lintPaths = "packages tests scripts docs .github";
  # The root config is passed explicitly: nested `.oxlintrc.json` files do not repeat
  # `jsPlugins`, and oxlint only resolves plugins from the config it was given.
  oxlint = "oxlint -c .oxlintrc.json --import-plugin --deny-warnings --type-aware --tsconfig tsconfig.dev.json";
  nixFiles = "${git} ls-files -z '*.nix' | xargs -0";
in
{
  packages = [
    pnpm
    pkgs.nixfmt
    pkgs.deadnix
  ];

  enterShell = ''
    export PATH="$DEVENV_ROOT/node_modules/.bin:$PATH"
  '';

  tasks = {
    "pnpm:install" = {
      description = "Install workspace dependencies (frozen lockfile in CI)";
      # A no-op install takes a couple of seconds; always running it is cheaper than a
      # cache that misses deleted node_modules.
      exec = sh "pnpm install \${CI:+--frozen-lockfile}";
    };

    # Runs on shell entry. A failed install must not lock contributors out of the
    # shell they need to fix it, so it warns instead of failing.
    "setup:run" = {
      description = "Install dependencies on shell entry (non-fatal)";
      exec = sh ''
        if [ "''${CI:-}" = "true" ] || [ "''${LIVESTORE_SKIP_SETUP:-}" = "1" ]; then exit 0; fi
        pnpm install || echo "[devenv] pnpm install failed; fix it and rerun: dt pnpm:install" >&2
      '';
      before = [ "devenv:enterShell" ];
    };

    # Prerequisite of every task that needs an installed workspace.
    "setup:strict" = {
      description = "Ensure the workspace is installed";
      exec = "true";
      after = [ "pnpm:install" ];
    };

    "ts:check" = {
      description = "Type check the LiveStore TypeScript solution";
      exec = sh ''"$(effect-tsgo get-exe-path)" --build tsconfig.dev.json'';
      after = [ "pnpm:install" ];
    };
    "ts:build" = {
      description = "Build the LiveStore TypeScript solution";
      exec = sh ''"$(effect-tsgo get-exe-path)" --build tsconfig.dev.json'';
      after = [ "pnpm:install" ];
    };

    "lint:check:format" = {
      description = "Check formatting with oxfmt";
      exec = sh "oxfmt --check ${lintPaths}";
      after = [ "pnpm:install" ];
    };
    "lint:fix:format" = {
      description = "Fix formatting with oxfmt";
      exec = sh "oxfmt ${lintPaths}";
      after = [ "pnpm:install" ];
    };
    "lint:check:oxlint" = {
      description = "Lint with oxlint";
      exec = sh "${oxlint} ${lintPaths}";
      after = [ "pnpm:install" ];
    };
    "lint:fix:oxlint" = {
      description = "Fix lint issues with oxlint";
      exec = sh "${oxlint} --fix ${lintPaths}";
      after = [
        "pnpm:install"
        "lint:fix:format"
      ];
    };
    # Generated config files (`*.genie.ts` -> target); the generator formats JSON/YAML with oxfmt.
    "genie:run" = {
      description = "Regenerate config files from their .genie.ts sources";
      exec = sh "bun genie/generate.ts";
      after = [ "pnpm:install" ];
    };
    "lint:check:genie" = {
      description = "Check generated config files are up to date";
      exec = sh "bun genie/generate.ts --check";
      after = [ "pnpm:install" ];
    };
    "lint:check" = {
      description = "Run formatting, lint and generated-file checks";
      exec = "true";
      after = [
        "lint:check:format"
        "lint:check:oxlint"
        "lint:check:genie"
      ];
    };
    "lint:fix" = {
      description = "Fix formatting and lint issues";
      exec = "true";
      after = [
        "lint:fix:format"
        "lint:fix:oxlint"
      ];
    };

    "lint:nix:format" = {
      description = "Check Nix formatting with nixfmt";
      exec = sh "${nixFiles} nixfmt --check";
    };
    "lint:nix:fix:format" = {
      description = "Fix Nix formatting with nixfmt";
      exec = sh "${nixFiles} nixfmt";
    };
    "lint:nix:deadcode" = {
      description = "Find dead Nix code with deadnix";
      exec = sh "${nixFiles} deadnix --fail";
    };
    "lint:nix" = {
      description = "Check Nix formatting and dead code";
      exec = "true";
      after = [
        "lint:nix:format"
        "lint:nix:deadcode"
      ];
    };

    "check:quick" = {
      description = "Fast checks for development (type check, lint) without tests";
      exec = "true";
      after = [
        "ts:check"
        "lint:full"
      ];
    };
    "check:all" = {
      description = "All checks (currently the same gate as check:quick)";
      exec = "true";
      after = [ "check:quick" ];
    };

    "build:clean" = {
      description = "Remove build artifacts (dist, .next, tsbuildinfo, root .astro)";
      exec = sh ''
        find . \( -name node_modules -o -name .git -o -name .devenv -o -name repos \) -prune -o \
          \( -type d \( -name dist -o -name .next \) -o -name '*.tsbuildinfo' \) -print0 |
          xargs -0 rm -rf
        rm -rf .astro
      '';
    };
  };
}
