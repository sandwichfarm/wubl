---
"@wubl/studio": minor
---

Saving a song that uses modules written in the studio (by the agent or in the BENCH) now downloads a .wubl.zip holding the song and those modules, so it opens with them running on another machine or browser. Songs without such modules still save as .wubl.json. Opening accepts either file; a zip's modules are checked against their hashes, kept, and added to the LOAD list. SHARE downloads the zip for such songs, and the agent's project save does the same.
