---
'@livestore/common': patch
'@livestore/adapter-web': patch
---

DevTools reliably reconnects to a web app after it's reloaded. A page which is about to unload no longer accepts new DevTools connections, which could leave DevTools with a dead session or the old page's data.
