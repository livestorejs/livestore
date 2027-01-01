---
'@livestore/common': patch
'@livestore/adapter-web': patch
---

DevTools reconnects to the new page after a web app is reloaded. The client session and in-page leader (in-memory adapter) of a page which is about to unload no longer accept new DevTools connections, which could leave DevTools with a dead session or the old page's data.
