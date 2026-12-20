---
"@wubl/studio": patch
"@wubl/engine": patch
---

Keep in-flight audio tied to the processor that received the request when moving tracks. Wubl discards cancelled replies, releases dependent sidechains and bus inputs, and keeps checking the remaining tracks for missed deadlines.
