---
"@wubl/engine": patch
"@wubl/studio": patch
---

Playback, freeze and renders no longer crash when a bus answers at once (a group or return with nothing to wait for, or whose effects are stopped): the cause of "can't access property size, waits.get(...) is undefined" and of sound stopping until a reload. A block that can't be dispatched is now a gap, not a dead engine. Offline renders no longer stop slow modules, recover stopped modules first, end at once naming any module that stops mid-render, report the modules they went without (including returns and the master chain) and never return audio with holes; modules that stop during a render restart when it ends. Freeze refuses to freeze a chain that rendered without one of its modules. A batch dry run checks freeze and flatten without rendering and refuses actions it can't undo. Sample metadata: tempo with a confidence, attack measured on the first hit (plus time to the loudest point), and search relevance on a stated 0..1 scale.
