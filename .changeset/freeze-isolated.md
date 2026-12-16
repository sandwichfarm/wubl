---
"@wubl/studio": patch
---

Freezing a track no longer fails with "a module stopped answering during the render (no block back for 5 s)" on renders slower than real time. A freeze now renders only the track and the tracks it hears as a sidechain, up to its last region plus a tail, instead of the whole song through every module. It waits for the track's modules after an unfreeze, retries a stall once, and can be cancelled from the FREEZING badge. A failed freeze answers with what failed: the module, the stage, how far it got, and whether the engine is whole again.
