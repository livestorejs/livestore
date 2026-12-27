---
'@livestore/common': patch
---

Fix the leader applying and pushing an already accepted event twice when a client-only event was pending in front of it.
