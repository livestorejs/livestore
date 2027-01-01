---
'@livestore/common': patch
---

Report every sync status change to every subscriber. Previously, when a store had several subscribers (through `store.subscribeSyncStatus`, `store.syncStatusStream` or `useSyncStatus`), each change reached only one of them, so the others could keep reporting pending events after everything was confirmed.
