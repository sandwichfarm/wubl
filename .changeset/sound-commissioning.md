---
"@wubl/studio": minor
---

Sound commissioning (issue #69): the agent (or the musician, in SAMPLES › GENERATE) can commission sounds it cannot make itself from a sound generator, then measure, audition (alone and in the song), refine, correct, adopt and map them onto a sampler. A new `sound` tool covers providers, estimate, commission, status, list, preview, analyse, validate, compare, refine, correct, adopt, map, cancel and reject. Generated candidates live in the sample store, hidden until adopted, with provenance kept through edits; nothing changes the song until a sound is mapped (one undoable step, or a new layer track that leaves the original untouched). Providers: wubl's own procedural generator (local, free, pitch-accurate), ElevenLabs sound effects and any server speaking the wubl sound server protocol, behind the musician's permissions, cost limits and approvals; an agent can never approve a paid request.
