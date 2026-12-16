---
"@wubl/protocol": minor
"@wubl/device": minor
"@wubl/conformance": minor
"@wubl/engine": minor
"@wubl/studio": minor
---

Protocol 0.5: an instrument can describe what it plays (`hello.performance`: range, articulations, expression, performer modes, polyphony, per model) and report what it inferred, adjusted, played although infeasible, or was limited in (`hello.reports` and the device→shell `report` message, validated by `checkReport`). Devices that declare neither behave as before. `@wubl/device` sends a processor's `ReportCollector` after each render, and conformance checks reporting devices. In the studio, `describe_module` returns note FX and the performance section, the new `check_performance` tool checks a clip offline with no audio, reports are kept per module and listed under the module window, `render_preview` mentions infeasible and limited entries, and `write_pattern` sets note FX per note (`fx`, `articulation`).

Fix: a panic no longer cuts the note-off of a note that starts in the same block. Every render panics before its first block, so a note on the render's first frame never got its off and held to the end of the render.
