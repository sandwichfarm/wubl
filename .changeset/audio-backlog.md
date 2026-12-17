---
"@wubl/studio": patch
---

The desktop app no longer restarts its audio engine with "Audio process is unresponsive" when the computer is busy. A build or test run using every core could pause the engine's input for a fifth of a second, and the bridge took that for a dead engine (its 1 MiB limit was about 2.7 s divided by the number of playing tracks). Now the engine is judged by time: it restarts only when its input has gone unread for 4 s, and the failure in audio.log says how long, how much was queued and how many tracks were playing. Past 4 MiB unread, late audio blocks are dropped instead (the mixer hears a gap and its horizon grows), counted with the engine's own dropped blocks and logged. On macOS the engine's input and telemetry threads run at user-interactive priority, so a busy machine pauses them less.
