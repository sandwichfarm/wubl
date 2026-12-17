---
"@wubl/studio": patch
---

The desktop audio engine no longer stays dead after a failure. Before, once the native audio process stopped, nothing played in any project (a launched clip blinked forever, the timeline would not start) until the app was restarted, and the only sign was AUDIO OFF · RETRY in the status bar. Now a burst of edits can no longer overflow the engine's command queue and end it. If the engine does fail (its process exits, its device goes away, or its clock stops for 4 s), it starts again by itself with its clock carried on, and the status bar shows AUDIO RESTARTING…. Only after three failures in a minute does it give up. Then a banner says audio is off, a launch says why, and RETRY restarts the engine in place without reloading the page. module_health reports the engine's state. Each failure, with the end of the engine's stderr, is written to audio.log in the app's profile folder.
