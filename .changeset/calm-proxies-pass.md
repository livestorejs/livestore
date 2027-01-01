---
'@livestore/utils-dev': patch
---

Update Wrangler from 4.42.2 to 4.177.0 so local Cloudflare dev servers stay reachable behind an HTTP proxy when `NO_PROXY` covers localhost. `WranglerDevServer` now gives each server its own temporary state directory, so servers started in parallel no longer fail with a locked database.
