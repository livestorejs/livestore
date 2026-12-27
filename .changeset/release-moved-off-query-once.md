---
'@livestore/react': patch
---

Keep a shared query live when one of the components reading it switches to a different query. Previously, switching released the query twice, which could dispose it while other components were still using it.
