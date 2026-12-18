---
"@wubl/studio": patch
"@wubl/desktop": patch
---

An export can no longer come out silent partway and say it worked. Playback controls don't reach a running export, a render that ends early or lacks audio fails with the time it got to and a RETRY, and a module that cannot run fails the export unless you choose EXPORT WITHOUT IT. When a module goes quiet mid-export, the export waits and goes on by itself, with the same audio as without the wait.
