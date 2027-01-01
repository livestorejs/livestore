---
'@livestore/utils': patch
---

Fix live pulls and pushes hanging after a WebSocket ping goes unanswered. Requests open on the dropped socket now fail as offline, so they are retried on the socket that replaces it. See [#1725](https://github.com/livestorejs/livestore/issues/1725).
