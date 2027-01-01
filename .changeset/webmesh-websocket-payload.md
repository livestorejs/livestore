---
'@livestore/webmesh': patch
---

Preserve `undefined`, `Uint8Array`, `Set`, `Map`, `Option`, `Date`, `bigint` and non-finite numbers in packets sent over WebSocket edges. DevTools can discover sessions of non-browser apps once both sides use this version, including the webmesh copy in the DevTools artifact (#1787).
