---
"@wubl/studio": minor
---

A **.wubl.zip** now also carries the samples a song plays (with their names, licences and where they came from) and copies of the modules it loads by address, so it opens complete on another machine. Opening a song file keeps it as a new project in PROJECTS instead of writing over the open one. Drop a **.wubl.zip** or **.wubl.json** anywhere on the studio to open it, or use **FILE → Open song file…**. The agent's `project` tool opens song files from their bytes (`data`, base64) or a link (`url`) as well as JSON text, says what came in and what was skipped, and `save` returns the zip as base64.
