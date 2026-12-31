# Cloudflare R2 enablement is an account-level, human-only action

External platform constraint, recorded because it ruled R2 out as the state
backend ([decision 0002](../.decisions/0002-alchemy-stack.md)), and because
[requirements.md](../requirements.md) `LS.DEL.INFRA-R01` may need it as
declared infrastructure grows.

## The constraint

R2 must be onboarded at the Cloudflare account level — accepting R2 terms and
attaching billing — before any R2 API call succeeds. Until then the API returns
error code `10042` ("Please enable R2 through the Cloudflare Dashboard").

Enablement is a subscription action with no public API, so it cannot be
performed by an API token regardless of how that token is scoped. It is a
one-time human action in the Cloudflare dashboard. Observed on the LiveStore
account 2026-06-15 (during the work that became livestorejs/livestore#1330) and
not since re-verified.

R2's free tier covers an OpenTofu state file with very large margin; the
practical cost of enablement is attaching a payment method, not usage.

## Why it matters here

R2 is no longer on the state path: Alchemy's Cloudflare state store uses a
Durable Object and the Secrets Store instead
([decision 0002](../.decisions/0002-alchemy-stack.md)). Before that, R2 was the
intended home for OpenTofu state once state had to leave the
repository. R2 can still become a managed resource under
livestorejs/livestore#1244, which is the only remaining reason to enable it.
