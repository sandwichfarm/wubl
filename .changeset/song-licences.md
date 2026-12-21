---
"@wubl/engine": minor
"@wubl/studio": minor
---

Licences for songs. You can pick the licence a song and everything made in it goes out under, in PROJECT INFO, in PUBLISH, or as the default in SETTINGS › SHARING. The default is all rights reserved, and the list puts Creative Commons and public domain near the top. Every SPDX licence is searchable and links to its official text. Published events carry a `license` tag, and published or saved sample WAVs carry it in their INFO chunk. A song opened from DISCOVER keeps its licence and limits what can be published of it. PUBLISH asks before sending under a licence you enforce yourself. In the engine, `ProjectMeta` gains `license` and `origin`, and `encodeWav` takes optional RIFF INFO fields.
