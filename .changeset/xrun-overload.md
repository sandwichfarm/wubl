---
"@wubl/studio": patch
---

Playback that falls behind copes better, and the agent can see XRUNs: the native helper keeps raising its deadline horizon (up to 150 ms) while blocks keep missing it, instead of stopping at 70 ms; modules report their live render time and one averaging more than three quarters of a block's real time for 5 s is stopped as too slow; `module_health check` reports live XRUNs per chain with their pattern (one chain, buses, everything) and the slowest modules; `render_preview` reports its render cost. The studio no longer rebuilds its device list on every telemetry message.
