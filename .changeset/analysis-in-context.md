---
"@wubl/studio": minor
"@wubl/engine": minor
---

Audio analysis now reads measurements in context instead of passing verdicts. Measurements carry a reliability for the length and kind of audio they came from: a loop's loudness range is reported, not read. Readings carry a confidence, a stance (technical, outside, warned, intended, info) and a basis. They are judged against the musician's own reference targets (`brief.targets`, typed or measured on a reference recording), a genre profile picked from the brief, or a general one, and read against the brief's intent, so a deliberately dark, sub-heavy mix is no longer called muffled. The EARS pane shows the measurements and the readings apart, and the BRIEF pane gains reference targets.
