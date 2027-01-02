---
"@livestore/utils": patch
---

Bump the pinned `nanoid` dependency from 5.0.9 to 5.1.16, clearing three high-severity advisories (GHSA-xwg4-73v4-xw9w, GHSA-28wg-ghj8-5hjv, GHSA-2v37-7h3g-55p8) that failed consumer audits, and picking up the `react-native` export condition so Expo/Metro no longer needs a custom resolver workaround.
