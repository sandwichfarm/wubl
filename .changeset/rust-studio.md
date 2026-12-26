---
"@wubl/studio": minor
"@wubl/sdk": minor
---

The studio now uses Rust for playback, editing and export in the browser, on desktop and in wubl live. Existing songs retain their file format, and modules saved with a song can still play offline.

Modules using the Napplet binding keep their inbound callback through a guest adapter. Authors retaining that binding can use `onFlow` for direct access. The SDK no longer exports the peer and topic operations `incOpenChannel`, `incEmit` and `incOn`.
