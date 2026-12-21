---
"@wubl/studio": minor
"@wubl/nostr": minor
---

PUBLISH can send a song's mix as a music track that nostr music apps play (MP3 and/or WAV, plus any audio file you attach, in a one-track single with a cover) and the stems of the tracks you tick. `track()` writes an `audio` tag and a `format:` facet for every rendition, so clients can tell and filter encodings; `audioFormat()` names a MIME type's encoding.
