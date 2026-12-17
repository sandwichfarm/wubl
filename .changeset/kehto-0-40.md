---
"@wubl/host": patch
---

Update kehto to `@kehto/shell` 0.40.0 and `@kehto/runtime` 0.33.0. Devices keep the main-thread runtime placement; kehto's experimental runtime worker isn't used yet because the host can't look up a device's INC endpoint from the main thread in that placement (kehto/web#572).
