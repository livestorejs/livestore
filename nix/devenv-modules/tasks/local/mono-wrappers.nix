# Wrapper tasks that call mono commands via dt
#
# This allows uniform dt interface while keeping mono's complex logic.
# For non-trivial commands with complex TypeScript implementations,
# we wrap them as dt tasks rather than reimplementing in Nix.
#
# Benefits:
# - Uniform interface: All CI commands use `dt`
# - No regression risk: mono logic unchanged
# - Incremental migration: Can gradually move logic from mono to dt
{
  pkgs,
  ...
}:
let
  pnpm = "${import ../../../pnpm.nix { inherit pkgs; }}/bin/pnpm";

  # Each docs surface owns its own Mixedbread vector store, so a surface only
  # ever searches content it actually serves: `dev` tracks `main`, `prod` tracks
  # the published stable release. Parameterised by the env var holding the store
  # id so the two sync tasks cannot drift apart.
  docsSearchSync = storeIdVar: ''
    set -euo pipefail
    : "''${MXBAI_API_KEY:?Missing MXBAI_API_KEY secret}"
    : "''${${storeIdVar}:?Missing ${storeIdVar} secret}"
    timeout --signal=TERM --kill-after=1m 10m \
      pnpm --dir docs exec mxbai store sync "''${${storeIdVar}}" \
        "./src/content/**/*.mdx" \
        "./src/content/**/*.md" \
        --yes --strategy fast
  '';

  # Shared preamble for the Alchemy infrastructure stack (.infra/alchemy).
  #
  # The stack is its own pnpm root (it needs effect 4.2 while the workspace pins
  # 4.1), so it is installed here rather than by `pnpm:install`. Credentials are
  # resolved as environment variables. A value already set wins; otherwise each
  # one is read from 1Password through op-proxy (LS.DEL.INFRA-R03). Only
  # maintainers run these tasks: CI runs `infra:check` alone, which needs none
  # of them (decision 0002, "Maintainers Run The Stack").
  #   - MXBAI_API_KEY          Mixedbread key (the value the stack projects)
  #   - NETLIFY_AUTH_TOKEN     Netlify personal access token
  #   - CLOUDFLARE_API_TOKEN   Workers Scripts + Secrets Store edit (state store);
  #                            its 1Password reference is not committed, it comes
  #                            from INFRA_CLOUDFLARE_API_TOKEN_REF (.envrc.local)
  #   - CLOUDFLARE_ACCOUNT_ID  the LiveStore account
  #
  # `INFRA_ADOPT=1` appends `--adopt`, which lets a deploy take over resources
  # that exist without Alchemy state. It is for the one-off cutover from
  # OpenTofu only; see .infra/alchemy/README.md.
  alchemyPreamble = ''
    set -euo pipefail
    cd "$DEVENV_ROOT/.infra/alchemy"
    export npm_config_manage_package_manager_versions=false
    ${pnpm} install --frozen-lockfile >/dev/null

    # op_env VAR REF: export VAR from 1Password unless it is already set.
    # CI holds no credentials for the stack, so it never gets here.
    op_env() {
      if [ -z "''${!1:-}" ]; then
        if [ "''${CI:-}" = "true" ]; then
          echo "::error::$1: the infra stack runs only from a maintainer's machine (see .infra/alchemy/README.md)" >&2
          exit 1
        fi
        if [ -z "$2" ]; then
          echo "$1 is not set, and no 1Password reference for it either (see .infra/alchemy/README.md, Local credentials)" >&2
          exit 1
        fi
        local value
        value="$(op-proxy read "$2" --reason "livestore infra: $1")"
        export "$1=$value"
      fi
    }
    op_env MXBAI_API_KEY 'op://ialr3ed3depgv523r3bqojsyjq/6lpbvcuq6mdasuheabe3ms7rdm/djua6eaktvatttoxnu6e6qsqai'
    op_env NETLIFY_AUTH_TOKEN 'op://LiveStore/Netlify LiveStore infra/credential'
    op_env CLOUDFLARE_API_TOKEN "''${INFRA_CLOUDFLARE_API_TOKEN_REF:-}"
    op_env CLOUDFLARE_ACCOUNT_ID 'op://Private/Cloudflare LiveStore/Account ID'

    adopt_flag=""
    if [ "''${INFRA_ADOPT:-0}" = "1" ]; then
      adopt_flag="--adopt"
    fi
    alchemy() { ${pnpm} exec alchemy "$@"; }
  '';
in
{
  tasks = {
    "meetings:check" = {
      description = "Validate contributor schedule and publication behavior";
      exec = ''
        node scripts/src/meetings/publish.ts --validate
        node_modules/.bin/vitest run --config scripts/vitest.config.ts src/meetings
      '';
      after = [ "pnpm:install" ];
    };
    "meetings:verify-site" = {
      description = "Verify the production meeting page, room and public calendar";
      exec = "node docs/src/utils/verify-contributor-meeting.ts";
      after = [ "pnpm:install" ];
    };
    "meetings:publish" = {
      description = "Reconcile Google events after production website verification";
      exec = "node scripts/src/meetings/publish.ts --apply";
      after = [ "pnpm:install" ];
    };
    # =========================================================================
    # Testing
    # =========================================================================

    # CI bootstrap for heavy jobs:
    # keep setup strict via task dependencies instead of a separate preflight step.
    # TODO: simplify once nested devenv task failures are fixed upstream:
    # https://github.com/cachix/devenv/issues/2512

    "test:unit" = {
      description = "Run unit tests";
      exec = "mono test unit";
      after = [ "setup:strict" ];
    };

    "test:perf" = {
      description = "Run performance tests";
      exec = "mono test perf";
      after = [ "setup:strict" ];
    };

    # Integration test suites
    "test:integration:misc" = {
      description = "Run misc integration tests";
      exec = "mono test integration misc";
    };

    "test:integration:todomvc" = {
      description = "Run todomvc integration tests";
      exec = "mono test integration todomvc";
    };

    "test:integration:devtools" = {
      description = "Run devtools integration tests";
      exec = "mono test integration devtools";
    };

    "test:integration:wa-sqlite" = {
      description = "Run wa-sqlite tests";
      exec = "mono test integration wa-sqlite";
    };

    # Sync provider tests (individual providers for CI matrix)
    "test:integration:sync-provider" = {
      description = "Run all sync provider tests";
      exec = "mono test integration sync-provider";
    };

    "test:integration:sync-provider:mock" = {
      description = "Run mock sync provider tests";
      exec = "mono test integration sync-provider --provider mock";
    };

    "test:integration:sync-provider:cf-http-d1" = {
      description = "Run cf-http-d1 sync provider tests";
      exec = "mono test integration sync-provider --provider cf-http-d1";
    };

    "test:integration:sync-provider:cf-http-do" = {
      description = "Run cf-http-do sync provider tests";
      exec = "mono test integration sync-provider --provider cf-http-do";
    };

    "test:integration:sync-provider:cf-ws-d1" = {
      description = "Run cf-ws-d1 sync provider tests";
      exec = "mono test integration sync-provider --provider cf-ws-d1";
    };

    "test:integration:sync-provider:cf-ws-do" = {
      description = "Run cf-ws-do sync provider tests";
      exec = "mono test integration sync-provider --provider cf-ws-do";
    };

    "test:integration:sync-provider:cf-do-rpc-d1" = {
      description = "Run cf-do-rpc-d1 sync provider tests";
      exec = "mono test integration sync-provider --provider cf-do-rpc-d1";
    };

    "test:integration:sync-provider:cf-do-rpc-do" = {
      description = "Run cf-do-rpc-do sync provider tests";
      exec = "mono test integration sync-provider --provider cf-do-rpc-do";
    };

    "test:integration:sync-provider:matrix" = {
      description = "Run sync-provider tests for TEST_SYNC_PROVIDER";
      exec = ''
        set -euo pipefail
        provider="''${TEST_SYNC_PROVIDER:-}"

        if [ -z "$provider" ]; then
          echo "Error: TEST_SYNC_PROVIDER is required"
          exit 1
        fi

        mono test integration sync-provider --provider "$provider"
      '';
      after = [ "setup:strict" ];
    };

    "test:integration:playwright:suite" = {
      description = "Run PLAYWRIGHT_SUITE integration tests";
      exec = ''
        set -euo pipefail
        suite="''${PLAYWRIGHT_SUITE:-}"

        if [ -z "$suite" ]; then
          echo "Error: PLAYWRIGHT_SUITE is required"
          exit 1
        fi

        mono test integration "$suite"
        if [ "$suite" = devtools ]; then
          LIVESTORE_TEST_DEVTOOLS_VERSION_SKEW=1 \
            PLAYWRIGHT_HTML_OUTPUT_DIR=playwright-report/version-skew \
            bun tests/integration/scripts/run-tests.ts devtools --grep 'package version skew' --workers 1
        fi
      '';
      after = [ "setup:strict" ];
    };

    "test:integration:playwright:upload-trace" = {
      description = "Upload Playwright report to Netlify for PLAYWRIGHT_SUITE";
      exec = ''
        set -euo pipefail
        suite="''${PLAYWRIGHT_SUITE:-}"

        if [ -z "$suite" ]; then
          echo "Error: PLAYWRIGHT_SUITE is required"
          exit 1
        fi

        if [ -n "''${NETLIFY_AUTH_TOKEN:-}" ]; then
          bunx netlify-cli deploy --no-build --dir=tests/integration/playwright-report --site livestore-ci --filter @local/tests-integration --alias "$suite-$(git rev-parse --short HEAD)"
        else
          echo "Skipping Netlify deploy: NETLIFY_AUTH_TOKEN not set"
        fi
      '';
      after = [ "setup:strict" ];
    };

    "test:integration:wa-sqlite:build" = {
      description = "Build wa-sqlite integration test target";
      cwd = "packages/@livestore/wa-sqlite";
      exec = "nix run .#build";
      after = [ "setup:strict" ];
    };

    # =========================================================================
    # Docs
    # =========================================================================

    "docs:dev" = {
      description = "Start docs dev server";
      exec = "mono docs dev";
    };

    "docs:build" = {
      description = "Build docs";
      exec = "mono docs build";
    };

    "docs:build:api" = {
      description = "Build docs with API docs";
      exec = "mono docs build --api-docs";
    };

    "docs:deploy" = {
      description = "Deploy docs";
      exec = "mono docs deploy";
    };

    "docs:deploy:prod" = {
      description = "Build and deploy production docs";
      exec = "mono docs deploy --prod --build --purge-cdn";
    };

    # =========================================================================
    # Docs prod deploy — phase split ("Option A")
    #
    # The prod deploy is hoisted into deploy-prod.yml, where each phase runs as a
    # separate job (or step) wrapped in an OS-level `timeout(1)` + heartbeat. The
    # rationale is structural: the tldraw renderer (@kitschpatrol/tldraw-cli →
    # Puppeteer) can leave an orphan Chromium child after the build, and that
    # child has previously kept the deploy step hanging for hours
    # (livestorejs/livestore#1279). Capping each phase at the OS boundary makes
    # that hang both visible and recoverable without losing prior phase output.
    #
    # Option A collapses the former snippets → diagrams → astro → upload phases
    # into a single `build-deploy` step: `netlify deploy --build` (see
    # `scripts/src/shared/netlify.ts`) runs the full `@netlify/build` pipeline,
    # which builds the framework (auto-building snippets/diagrams) AND bundles the
    # serverless + edge functions in one bounded step. The build still spawns
    # chromium for mermaid, so the chromium-isolation intent of #1283 is honored
    # by keeping it within this one timeout-wrapped phase.
    #
    # Phase contract:
    # - build-deploy: `mono docs deploy --prod --step=upload`. Builds + deploys
    #   via the Netlify CLI and writes deploy IDs to
    #   `tmp/ci-docs-prod/deploy-state.json` for verify/purge.
    # - verify: `mono docs deploy --prod --step=verify`. Reads state, posts the
    #   GitHub job summary + workflow report. Markdown probe is non-fatal.
    # - purge: `mono docs deploy --prod --step=purge`. Reads state, purges the
    #   Netlify CDN cache. Failure is non-fatal — the deploy is already live.
    # =========================================================================

    "docs:deploy:prod:phase:build-deploy" = {
      description = "Build + deploy prod docs to Netlify via Option A (CI phase, writes state file)";
      exec = ''
        set -euo pipefail
        mkdir -p tmp/ci-docs-prod
        export LIVESTORE_DOCS_SITE_URL="https://docs.livestore.dev"
        (
          while true; do
            echo "[docs-prod-heartbeat] $(date -u +%Y-%m-%dT%H:%M:%SZ) netlify build+deploy in progress"
            pgrep -af 'astro|chromium|chrome_crashpad_handler|netlify|node|bun|mono' || true
            sleep 60
          done
        ) > tmp/ci-docs-prod/01-build-deploy-heartbeat.log 2>&1 &
        HEARTBEAT_PID=$!
        cleanup() {
          kill "$HEARTBEAT_PID" 2>/dev/null || true
        }
        trap cleanup EXIT
        timeout --signal=TERM --kill-after=2m 25m mono docs deploy --prod --step=upload 2>&1 | tee tmp/ci-docs-prod/01-build-deploy.log
      '';
      after = [ "setup:strict" ];
    };

    "docs:deploy:prod:phase:verify" = {
      description = "Verify prod docs deploy (CI phase, reads state file)";
      exec = ''
        set -euo pipefail
        mkdir -p tmp/ci-docs-prod
        timeout --signal=TERM --kill-after=1m 10m mono docs deploy --prod --step=verify 2>&1 | tee tmp/ci-docs-prod/05-verify.log
      '';
    };

    "docs:deploy:prod:phase:purge" = {
      description = "Purge prod docs Netlify CDN cache (CI phase, reads state file)";
      exec = ''
        set -euo pipefail
        mkdir -p tmp/ci-docs-prod
        timeout --signal=TERM --kill-after=1m 10m mono docs deploy --prod --step=purge 2>&1 | tee tmp/ci-docs-prod/06-purge.log
      '';
    };

    "docs:search:sync:dev" = {
      description = "Sync dev Mixedbread vector store from docs Markdown sources";
      exec = docsSearchSync "MXBAI_VECTOR_STORE_ID_DEV";
      after = [ "pnpm:install" ];
    };

    "docs:search:sync:prod" = {
      description = "Sync prod Mixedbread vector store from docs Markdown sources";
      exec = docsSearchSync "MXBAI_VECTOR_STORE_ID_PROD";
      after = [ "pnpm:install" ];
    };

    "docs:deploy:prod:diagnostics" = {
      description = "Collect prod docs deploy diagnostics on failure";
      exec = ''
        set -euo pipefail
        mkdir -p tmp/ci-docs-prod
        date -u +%Y-%m-%dT%H:%M:%SZ | tee tmp/ci-docs-prod/failure-timestamp.log
        ps -eo pid,ppid,etime,pcpu,pmem,comm,args > tmp/ci-docs-prod/ps-full.log || true
        pgrep -af 'astro|chromium|chrome_crashpad_handler|netlify|node|mono|dt' > tmp/ci-docs-prod/pgrep-procs.log || true
        # Surface the deploy-state file for inspection (useful when verify/purge fail).
        if [ -f tmp/ci-docs-prod/deploy-state.json ]; then
          echo "--- deploy-state.json ---"
          cat tmp/ci-docs-prod/deploy-state.json
        fi
      '';
    };

    "docs:build:phase:snippets" = {
      description = "Build docs snippets (CI phase)";
      exec = ''
        set -euo pipefail
        mkdir -p tmp/ci-docs
        timeout --signal=TERM --kill-after=2m 20m mono docs snippets build 2>&1 | tee tmp/ci-docs/01-snippets.log
      '';
      after = [ "setup:strict" ];
    };

    "docs:build:phase:diagrams" = {
      description = "Build docs diagrams (CI phase)";
      exec = ''
        set -euo pipefail
        mkdir -p tmp/ci-docs
        timeout --signal=TERM --kill-after=2m 20m mono docs diagrams build 2>&1 | tee tmp/ci-docs/02-diagrams.log
      '';
    };

    "docs:build:phase:astro" = {
      description = "Build Astro docs bundle (CI phase)";
      exec = ''
        set -euo pipefail
        mkdir -p tmp/ci-docs
        (
          while true; do
            echo "[docs-heartbeat] $(date -u +%Y-%m-%dT%H:%M:%SZ) astro build still running"
            pgrep -af 'astro|chromium|chrome_crashpad_handler|node|mono' || true
            sleep 60
          done
        ) > tmp/ci-docs/03-heartbeat.log 2>&1 &
        HEARTBEAT_PID=$!
        cleanup() {
          kill "$HEARTBEAT_PID" 2>/dev/null || true
        }
        trap cleanup EXIT
        timeout --signal=TERM --kill-after=2m 20m mono docs build --api-docs --skip-deps 2>&1 | tee tmp/ci-docs/03-astro-build.log
      '';
    };

    "docs:build:diagnostics" = {
      description = "Collect docs build diagnostics";
      exec = ''
        set -euo pipefail
        mkdir -p tmp/ci-docs
        date -u +%Y-%m-%dT%H:%M:%SZ | tee tmp/ci-docs/failure-timestamp.log
        ps -eo pid,ppid,etime,pcpu,pmem,comm,args > tmp/ci-docs/ps-full.log || true
        pgrep -af 'astro|chromium|chrome_crashpad_handler|node|mono|dt' > tmp/ci-docs/pgrep-build-procs.log || true
      '';
    };

    # =========================================================================
    # Examples
    # =========================================================================

    "examples:test" = {
      description = "Test examples";
      exec = "mono examples test";
    };

    "examples:deploy" = {
      description = "Deploy examples to Cloudflare";
      exec = "mono examples deploy";
    };

    "examples:deploy:prod" = {
      description = "Deploy examples to production Cloudflare Workers";
      exec = "mono examples deploy --prod";
      after = [ "pnpm:install" ];
    };

    "examples:validate-links" = {
      description = "Validate hosted example links";
      exec = "mono examples validate-links";
    };

    "examples:install" = {
      description = "Install examples workspace dependencies";
      exec = ''
        export npm_config_manage_package_manager_versions=false
        ${pnpm} install --frozen-lockfile --dir examples
      '';
      after = [ "setup:strict" ];
    };

    "examples:build:src" = {
      description = "Build examples source bundles";
      exec = ''
        export npm_config_manage_package_manager_versions=false
        ${pnpm} --dir examples --filter 'livestore-example-*' --workspace-concurrency=1 build
      '';
      after = [ "examples:install" ];
    };

    # =========================================================================
    # Infra (Infrastructure as Code — .infra/alchemy/)
    #
    # One Alchemy stack (`LivestoreInfra`, single stage `prod`) owns LiveStore's
    # declared third-party infrastructure: the docs Netlify env vars, the
    # hand-authored `livestore.dev` DNS records and domain claims, the
    # Mixedbread search stores, and the GitHub Actions secrets projected from
    # them. State lives in a Cloudflare Durable Object state store, never in the
    # repository. See .infra/alchemy/README.md and
    # context/03-delivery/04-infrastructure/spec.md.
    # =========================================================================

    # Offline: type-check the stack and run the provider tests. Needs no credentials.
    "infra:check" = {
      description = "Type-check the Alchemy infra stack and run its offline provider tests";
      exec = ''
        set -euo pipefail
        cd "$DEVENV_ROOT/.infra/alchemy"
        export npm_config_manage_package_manager_versions=false
        ${pnpm} install --frozen-lockfile >/dev/null
        ${pnpm} run typecheck
        ${pnpm} run test
      '';
    };

    "infra:plan" = {
      description = "Preview infra changes against the prod stage (read-only; never applies)";
      exec = ''
        ${alchemyPreamble}
        alchemy plan --stage prod --detailed $adopt_flag
      '';
    };

    # Asks for approval interactively; run only after `infra:plan` shows the intended diff.
    "infra:deploy" = {
      description = "Deploy the infra stack to the prod stage (only after infra:plan shows the intended diff)";
      exec = ''
        ${alchemyPreamble}
        alchemy deploy --stage prod $adopt_flag
      '';
    };

    # One-off: provisions (or adopts) the Cloudflare-hosted state store.
    "infra:bootstrap" = {
      description = "Provision the Alchemy state store in the LiveStore Cloudflare account (one-off)";
      exec = ''
        ${alchemyPreamble}
        alchemy state bootstrap
      '';
    };

    # Copies the 1Password-canonical Mixedbread key into the `MXBAI_API_KEY`
    # Actions secret that docs CI reads (declaring it would need a standing
    # GitHub token).
    # Uses the operator's existing `gh` login (REST secret writes need
    # collaborator access); the value goes over stdin and is never printed.
    "infra:push-key" = {
      description = "Copy the Mixedbread API key from 1Password into the MXBAI_API_KEY Actions secret";
      exec = ''
        set -euo pipefail
        op-proxy read 'op://ialr3ed3depgv523r3bqojsyjq/6lpbvcuq6mdasuheabe3ms7rdm/djua6eaktvatttoxnu6e6qsqai' \
          --reason "livestore infra: MXBAI_API_KEY Actions secret" \
          | gh secret set MXBAI_API_KEY --repo livestorejs/livestore
      '';
    };

    # Re-reads every deployed resource and compares it with the last deploy.
    # Exit 2 = drift found, 3 = interrupted deploy left a resource unchecked;
    # both exit non-zero. Never repairs: repair is a reviewed deploy.
    "infra:drift" = {
      description = "Fail if live infrastructure has drifted from the last deployed state";
      exec = ''
        ${alchemyPreamble}
        alchemy drift --stage prod
      '';
    };

    # =========================================================================
    # Release
    # =========================================================================

    "release:snapshot" = {
      description = "Publish snapshot release to npm";
      exec = "mono release snapshot";
    };

    "release:snapshot:git-sha" = {
      description = "Publish snapshot release pinned to GIT_SHA";
      exec = ''
        set -euo pipefail
        if [ -z "''${GIT_SHA:-}" ]; then
          echo "Error: GIT_SHA is required"
          exit 1
        fi
        mono release snapshot --git-sha="$GIT_SHA" --yes
      '';
      after = [ "setup:strict" ];
    };

    "release:snapshot:pack:git-sha" = {
      description = "Pack an exact-SHA snapshot without registry credentials";
      exec = ''
        set -euo pipefail
        : "''${GIT_SHA:?GIT_SHA is required}"
        : "''${PR_NUMBER:?PR_NUMBER is required}"
        : "''${SNAPSHOT_OUT_DIR:?SNAPSHOT_OUT_DIR is required}"
        mono release snapshot-pack --git-sha="$GIT_SHA" --pr-number="$PR_NUMBER" --out-dir="$SNAPSHOT_OUT_DIR"
      '';
      after = [ "setup:strict" ];
    };

    "release:artifact:pack" = {
      description = "Build and pack release packages without publishing credentials";
      exec = ''
        set -euo pipefail
        mono release artifact-pack \
          --version "''${RELEASE_CANDIDATE_VERSION:?}" \
          --npm-tag "''${RELEASE_CANDIDATE_NPM_TAG:?}" \
          --out-dir "''${RELEASE_ARTIFACT_DIR:?}"
      '';
      after = [ "setup:strict" ];
    };

    "release:plan" = {
      description = "Write release/release-plan.json for a stable release PR";
      exec = ''
        set -euo pipefail
        : "''${LIVESTORE_RELEASE_VERSION:?Set LIVESTORE_RELEASE_VERSION to the LiveStore release-group version}"
        mono release plan \
          --release-version "$LIVESTORE_RELEASE_VERSION" \
          --npm-tag "''${LIVESTORE_NPM_TAG:-latest}"
      '';
      after = [ "pnpm:install" ];
    };

    "release:notes:extract" = {
      description = "Slice the current release's section from CHANGELOG.md into release/release-notes.md";
      exec = "mono release extract-release-notes";
      after = [ "pnpm:install" ];
    };

    "release:stable:dryrun" = {
      description = "Dry-run stable release publishing from release/release-plan.json";
      exec = "mono release stable --dry-run --yes";
      after = [ "setup:strict" ];
    };

    "release:stable:publish" = {
      description = "Publish stable release from release/release-plan.json";
      exec = "mono release stable --yes --allow-existing";
      after = [ "setup:strict" ];
    };

    # =========================================================================
    # Lint (dt-native)
    # =========================================================================

    "lint:check:madge" = {
      description = "Check circular dependencies with madge";
      exec = "./scripts/node_modules/.bin/madge --circular --no-spinner examples/*/src packages/*/*/src";
      after = [ "pnpm:install" ];
    };

    "lint:check:md-imports" = {
      description = "Check markdown files for ESM imports";
      exec = ''
        set -euo pipefail
        matches=$(grep -rl '^import ' docs/src/content/docs --include='*.md' 2>/dev/null || true)
        violations=$(printf '%s\n' "$matches" | grep -v '^docs/src/content/docs/api/' || true)

        if [ -n "$violations" ]; then
          echo "Error: Found .md files with import statements. These must be renamed to .mdx:"
          printf '%s\n' "$violations" | while IFS= read -r path; do
            [ -n "$path" ] && echo "  - $path"
          done
          exit 1
        fi
      '';
    };

    "lint:full" = {
      description = "Run full lint checks (lint:check + madge + markdown imports + nix)";
      # CI invokes `lint:full` and never `check:quick`/`check:all`, so a check reachable
      # only through the `check` aggregate does not actually gate anything.
      after = [
        "lint:check"
        "lint:check:madge"
        "lint:check:md-imports"
        # nixfmt + deadnix. Without this the repo's Nix formatting has no CI gate.
        "lint:nix"
      ];
    };

    "lint:full:fix" = {
      description = "Fix lint issues, then run full lint checks";
      # CONTRIBUTING/AGENTS.md point contributors at this task before committing, so it has to
      # cover what `lint:full` gates in CI — otherwise the documented pre-commit command passes
      # while CI fails. Nix formatting gets the fixing variant; the rest are check-only.
      after = [
        "lint:fix"
        "genie:run"
        "lint:check:madge"
        "lint:check:md-imports"
        "lint:nix:fix:format"
        "lint:nix:deadcode"
      ];
    };
  };
}
