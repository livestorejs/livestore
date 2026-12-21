/**
 * "All PR review threads resolved" enforcement. Adapted from effect-utils (Apache-2.0).
 *
 * Two halves that compose:
 * - {@link prReviewsPullRequestRule} flips the native ruleset flag
 *   (`required_review_thread_resolution`), which GitHub evaluates live at merge
 *   time. This half covers the retrigger gap: resolving a thread in the UI does
 *   not retrigger workflows (GitHub exposes thread resolution only as a webhook,
 *   not an Actions trigger), so a pure status check would stay red until a
 *   re-run or push.
 * - {@link prReviewsResolvedJob} emits a cheap, checkout-free status check that
 *   fails while any review thread is unresolved, giving early visible signal on
 *   the PR. Re-run it after resolving threads to refresh the signal.
 */

import { bashShellDefaults, githubTokenEnv, type WorkflowJob, type WorkflowStep } from './github-workflow.ts'

/** Job id (and therefore check context) of the review-thread resolution gate. */
export const prReviewsResolvedJobId = 'pr-reviews-resolved' as const

/** GraphQL shape paginating review threads and their resolution state. */
const reviewThreadsQuery =
  'query($owner:String!,$name:String!,$number:Int!,$cursor:String){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100,after:$cursor){pageInfo{hasNextPage endCursor}nodes{isResolved}}}}}'

/** Upper bound on paginated review-thread pages (100 threads each). */
const maxReviewThreadPages = 5

const maxReviewThreads = maxReviewThreadPages * 100

/** Options for the review-thread resolution check step. */
export type PrReviewsResolvedStepOptions = {
  /** Token expression for the `gh` CLI and authenticated Nix access. */
  readonly tokenExpression?: string
}

/**
 * Checkout-free step that fails while any review thread on the PR is unresolved.
 * Non-PR events succeed with a notice: there is no PR to gate.
 * Requires `gh` and `jq` on PATH, or `nix` to resolve their nixpkgs binaries.
 * Missing tools or failed Nix resolution fail closed; no checkout or Nix install is needed.
 */
export const prReviewsResolvedStep = (opts: PrReviewsResolvedStepOptions = {}): WorkflowStep => ({
  name: 'Check unresolved review threads',
  shell: 'bash',
  env: {
    ...githubTokenEnv(opts.tokenExpression),
    GH_TOKEN: opts.tokenExpression ?? '${{ secrets.GITHUB_TOKEN }}',
  },
  run: [
    'set -euo pipefail',
    'if [ "${{ github.event_name }}" != "pull_request" ]; then',
    "  printf '%s\\n' '::notice::pr-reviews-resolved only gates pull requests; nothing to enforce.'",
    '  exit 0',
    'fi',
    'pr_number="${{ github.event.pull_request.number }}"',
    'if [[ ! "$pr_number" =~ ^[1-9][0-9]*$ ]]; then',
    "  printf '%s\\n' '::error::pr-reviews-resolved could not determine the pull request number.'",
    '  exit 1',
    'fi',
    'if command -v gh >/dev/null 2>&1; then',
    '  GH_BIN="$(command -v gh)"',
    'elif command -v nix >/dev/null 2>&1; then',
    "  printf '%s\\n' '::notice::gh is not on PATH; resolving nixpkgs#gh through Nix'",
    '  GH_BIN="$(nix build --no-link --print-out-paths nixpkgs#gh)/bin/gh"',
    'else',
    "  printf '%s\\n' '::error::pr-reviews-resolved requires gh on PATH or nix to resolve nixpkgs#gh'",
    '  exit 1',
    'fi',
    'if command -v jq >/dev/null 2>&1; then',
    '  JQ_BIN="$(command -v jq)"',
    'elif command -v nix >/dev/null 2>&1; then',
    "  printf '%s\\n' '::notice::jq is not on PATH; resolving nixpkgs#jq.bin through Nix'",
    '  JQ_BIN="$(nix build --no-link --print-out-paths nixpkgs#jq.bin)/bin/jq"',
    'else',
    "  printf '%s\\n' '::error::pr-reviews-resolved requires jq on PATH or nix to resolve nixpkgs#jq'",
    '  exit 1',
    'fi',
    'owner="${GITHUB_REPOSITORY%%/*}"',
    'name="${GITHUB_REPOSITORY#*/}"',
    `query='${reviewThreadsQuery}'`,
    'unresolved=0',
    'cursor=""',
    'page=0',
    'while :; do',
    '  page=$((page + 1))',
    `  if [ "$page" -gt ${maxReviewThreadPages} ]; then`,
    `    printf '%s\\n' '::error::pr-reviews-resolved found more than ${maxReviewThreads} review threads; refusing to paginate further.'`,
    '    exit 1',
    '  fi',
    '  if [ -z "$cursor" ]; then',
    '    page_json=$("$GH_BIN" api graphql -f query="$query" -f owner="$owner" -f name="$name" -F number="$pr_number")',
    '  else',
    '    page_json=$("$GH_BIN" api graphql -f query="$query" -f owner="$owner" -f name="$name" -F number="$pr_number" -f cursor="$cursor")',
    '  fi',
    '  page_unresolved=$(printf \'%s\\n\' "$page_json" | "$JQ_BIN" \'[.data.repository.pullRequest.reviewThreads.nodes[]? | select(.isResolved == false)] | length\')',
    '  unresolved=$((unresolved + page_unresolved))',
    '  if [ "$(printf \'%s\\n\' "$page_json" | "$JQ_BIN" -r \'.data.repository.pullRequest.reviewThreads.pageInfo.hasNextPage\')" != "true" ]; then',
    '    break',
    '  fi',
    '  cursor=$(printf \'%s\\n\' "$page_json" | "$JQ_BIN" -r \'.data.repository.pullRequest.reviewThreads.pageInfo.endCursor\')',
    'done',
    'if [ "$unresolved" -gt 0 ]; then',
    '  printf \'%s\\n\' "::error::pr-reviews-resolved found $unresolved unresolved review thread(s); resolve them before merge, then re-run this check (thread resolution does not retrigger workflows)."',
    '  exit 1',
    'fi',
    'printf \'%s\\n\' "All review threads resolved on PR #$pr_number."',
  ].join('\n'),
})

/** Options for the review-thread resolution gate job. */
export type PrReviewsResolvedJobOptions = {
  /** Explicit runner selection; requires `gh` and `jq` on PATH or `nix`. */
  readonly runsOn: string | readonly string[]
  /** Job-level `if`; defaults to running on every non-schedule event. */
  readonly condition?: string
  readonly timeoutMinutes?: number
  readonly tokenExpression?: string
}

/**
 * Review-thread resolution gate job. Wire it into the workflow jobs map under
 * {@link prReviewsResolvedJobId} and list that id as a required status check.
 * Resolves `gh` and `jq` from PATH first, falling back to Nix without installing Nix.
 */
export const prReviewsResolvedJob = (opts: PrReviewsResolvedJobOptions): WorkflowJob => ({
  if: opts.condition ?? "${{ github.event_name != 'schedule' }}",
  'runs-on': opts.runsOn,
  'timeout-minutes': opts.timeoutMinutes ?? 5,
  permissions: { 'pull-requests': 'read' },
  defaults: bashShellDefaults,
  steps: [prReviewsResolvedStep(opts.tokenExpression === undefined ? {} : { tokenExpression: opts.tokenExpression })],
})

/** Options overriding the shared pull-request rule that requires thread resolution. */
export type PrReviewsPullRequestRuleOptions = {
  readonly requiredApprovingReviewCount?: number
  readonly dismissStaleReviewsOnPush?: boolean
  readonly requireCodeOwnerReview?: boolean
  readonly requireLastPushApproval?: boolean
}

/**
 * `pull_request` ruleset rule with review-thread resolution required.
 * Defaults mirror this repo's protect-main rule; only the resolution flag differs.
 */
export const prReviewsPullRequestRule = (
  opts: PrReviewsPullRequestRuleOptions = {},
): { type: 'pull_request'; parameters: Record<string, unknown> } => ({
  type: 'pull_request',
  parameters: {
    required_approving_review_count: opts.requiredApprovingReviewCount ?? 0,
    dismiss_stale_reviews_on_push: opts.dismissStaleReviewsOnPush ?? true,
    require_code_owner_review: opts.requireCodeOwnerReview ?? false,
    require_last_push_approval: opts.requireLastPushApproval ?? false,
    required_review_thread_resolution: true,
    required_reviewers: [],
  },
})
