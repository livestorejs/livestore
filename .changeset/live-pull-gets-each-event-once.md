---
'@livestore/sync-cf': patch
---

Fix the Cloudflare sync Durable Object sending a live WebSocket pull the same event twice. A push that landed while the pull ran `onPull` or read the event log reached the pull from the fan-out and again from the log read, and the client then stopped syncing. A live pull now joins the push fan-out only once it has caught up with the log, so it gets each event once, in order.
