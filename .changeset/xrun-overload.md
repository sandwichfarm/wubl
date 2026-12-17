---
"@wubl/studio": patch
---

Fix playback going silent while the XRUN counter climbs in dense arrangements. The timeline moves its playheads independently of note previews. The timeline, tracker and piano roll skip drawing off-screen detail, and the piano roll updates only the columns whose highlight changes. The studio also skips unchanged track and module updates.

The native mixer can now raise its scheduling horizon to 150 ms during sustained overload. Modules report their live render time, and the studio stops a module that averages at least 75% of the block budget for five seconds. `module_health check` reports recent XRUNs by chain and the slowest modules. `render_preview` reports its render cost.
