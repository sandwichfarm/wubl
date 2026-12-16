# bow

**BOW**: bowed strings and ensembles (LI-001 chapter 8, phase 4, #90). Solo violin, viola, cello and double bass, three chamber sections and a full string section. There are no samples: every string is a waveguide driven by a stick-slip bow, and a modelled player bows it. With 8 notes, the full section (12 players) costs about 0.60 ms per 512-frame block at PLAY and 0.55 ms at SKETCH, and a solo instrument about 0.23 ms. These are local measurements; a CI runner is about 2.2 times slower. The budget is 1.5 ms. The full section at PLAY is allowed 2.0 ms, as the brief permits for twelve modelled players; on CI it measures about 1.4–1.5 ms.

## What is modelled

| Nuance | How |
|---|---|
| Stick-slip bow (§8.3) | Each string is a two-rail waveguide split at the bow (`Waveguide.setContact`). The friction is a bow table after Smith and Cook: the injection is always a fraction (≤ 0.98) of the relative velocity, so no setting can make it unstable. Its breakaway follows the bow force relative to Schelleng's window (F_min ∝ v/β², F_max ∝ v/β). Inside the window the string is captured in Helmholtz motion (one slip per period, checked across all four families). Below it the slips multiply and the bow skates (the surface sound). Above it, grain in the relative velocity makes the sound rough. |
| The §8.3 table | A fast, light bow sounds airy. Near the bridge the sound is bright and loud. Over the fingerboard it is soft and dark, because the player lightens the bow (force follows β^1.5) and the corner rounds. Very light contact loses the capture, so the sound is less harmonic and has more hair noise. Excessive pressure is rough but stays bounded. |
| Expression (§6.3) | DYNAMIC moves the bow: speed, weight and contact point, not a gain. pp to ff spans about 20 dB, and the sound brightens from pp to mf. Velocity sets the attack: bow speed at contact, the bite, and how fast the weight arrives. |
| Bow state (§8.4) | Each player keeps the bow's direction, its position from frog to tip, and the time since it left the string. Strokes alternate. A phrase starts down-bow from the frog, or up-bow from the tip if it starts soft. A long note changes bow automatically when the bow runs out (with a short dip in speed and weight), and the change is reported as inferred. A retake happens in a rest. DIR asks for a direction; in ASSIST and HUMAN, a written bow that runs out is resolved and reported. |
| Left hand (§8.5) | A cost function chooses the string: distance from the first position, reach, string crossings, shifts, and avoiding open strings when vibrato is wanted. STR asks for a string. A slur moves the finger and the bow goes on, with no new attack. A slur to another string crosses the bow, and the old string rings on under the finger. A shift slides only when SLIDE or SLD says so, so portamento is separate from legato. Double stops use two strings. Three or more notes become a broken chord in ASSIST. |
| Vibrato (§8.6) | Starts after VIB DEL and grows with expression. Its rate and depth waver slowly (organic modulators), the cycle is slightly asymmetric, and the vibrato dips at a shift. Intonation errors are corrected by ear over a few hundred milliseconds. |
| Articulations (§8.7) | AUTO infers the articulation from the timing (overlap means legato, a short gap détaché, short notes staccato or spiccato) and reports what it inferred. The rest: ARCO, LEGATO, DÉTACHÉ, STACCATO (the bow stops on the string), SPICCATO (a thrown bow that lands and bounces in a few ms), TREMOLO (12–15 strokes a second), PIZZICATO (a finger pluck past the fingerboard), MARCATO, natural HARMONICs (nodes at 1/2…1/6 of an open string), SUL TASTO and SUL PONTICELLO. All are available per note as the ART note fx. |
| Strings and body | The highs decay faster than the fundamental, with WARMTH and AGE adding loss. Stopped strings are shorter-lived than open ones. Released strings ring as RING allows. The solo instrument's open strings answer sympathetically through a bounded coupling matrix. Each family has its own body (modes from the literature: A0, the B1 pair, the bridge hill) with diffuse wood, plus radiation that rises with frequency. |
| Ensembles (§8.8) | One 0a `Ensemble` per family: independent players with their own traits (timing, tuning, vibrato rate and depth, bow length), a shared phrase (common drift and intention), staggered entries that loosen as SYNC goes down, and bows that change at their own times. It is not a chorus: each player bows its own string. Divisi is by range and covers every note first: from the top down, each note goes to the highest family that can take it. The players left over then double, the bass line (cellos, basses) from the lowest note up and the upper parts from the top down. Notes no one can take are reported as limited. QUALITY sets how many players are modelled physically, but every note keeps at least its earliest player (up to 8 notes). The gain of the players not modelled is folded into those that are. |
| Recording | Desks are seated across the stage. Each desk has its own radiation tilt, bridge hill and radiator, which are linear and shared by the two partners. Each family's body sounds through its desks' radiators, and a `MicPair` takes DISTANCE, POSITION, WIDTH and AIR. In sections the body has fewer modes (the blur of several instruments), and its diffuse wood is kept for RENDER. |
| Identity | IDENTITY seeds each instrument and player: open-string tuning, intonation, bow length, contact point, body detune. Variation is stable: editing one note leaves the others unchanged (§15). |

## Controls

Pages: CHARACTER (WARMTH, TOUCH, LIFE, BODY), BOW (SPEED, PRESSURE, POSITION, ROSIN), STRING (TENSION, DAMPING, BRIDGE, RING), EXPRESSION (DYNAMIC, VIBRATO, VIB RATE, VIB DEL), TECHNIQUE (ARTIC, LEGATO, SLIDE, BOW DIR), ENSEMBLE (PLAYERS, SPREAD, SYNC, TUNING), PLAYER (the performer mode and VOLUME), RECORD (DISTANCE, POSITION, WIDTH, AIR), and ADVANCED (MODEL, IDENTITY, AGE, QUALITY). Every control is a parameter, so automation lanes, p-locks, MIDI learn and agents all reach it.

Per-note fx: ART (articulation), DIR (bow direction), STR (string I–IV), SLD (slide), POS (contact point ±50%), VAR (variation seed).

The surface has twelve factory instruments (the eight models of §8.1 plus BAROQUE, ROMANTIC, GLASSY and SCRATCHY), eight playing knobs, and every player's bow: where it is between frog and tip, which way it moves, and the string and note under it.

## Performance and reports (§13)

`hello.performance` declares the range per model, the articulations (ART), the expression controls, the physical polyphony, the performer modes and the constraints respected (range, bow travel, fingering, double stops, polyphony). In FREE everything is played as written, and what a player could not do is reported as infeasible. ASSIST fixes minor problems (an octave into range, a retake, a broken chord) and reports them as adjusted. HUMAN fixes all of them. Inferred articulations, bow changes and slurs are reported as inferred; a section short of players, or approximated at a QUALITY tier, is reported as limited.

## Tests

- `test/kit.test.ts`: the 0a kit for solo cello, solo violin, chamber violins and the full section (`carriesState`: the bow carries from note to note on purpose).
- `test/conformance.test.ts`: `checkDevice` for every model at PLAY and SKETCH, with the measured ms per block.
- `test/physics.test.ts`: measures Helmholtz capture across the families, the §8.3 table, DYNAMIC range and brightness, VIBRATO automated on a held note, stability at extremes, bow changes and their reports, bow alternation and DIR, slurs without retrigger, slide only when asked, string crossing, delayed vibrato, pizzicato decay, harmonic pitch, tremolo rate, section independence, and range reports.

## Deferred

- Measurement against recorded instruments (the piano was checked against a recorded Steinway; nothing here is). The levels and spectra are tuned by ear-less measurement only, and the audio is unheard until a person listens.
- Vibrato automated up during a note already on an open string reaches it only sympathetically, because the string was chosen at note-on (when little vibrato was asked for). The success test writes its D3 sul G (STR III). Re-fingering a held note as the vibrato grows is deferred.
- Col legno, sul tasto/ponticello as continuous gestures within a note, artificial harmonics (approximated as a flageolet at pitch), mutes, scordatura.
- Section seating beyond one row per desk pair, and players who share a string part reading from different parts (divisi a3/a4 within one desk).
- The library's `Friction` uses an absolute slope; BOW uses its own table, with the breakaway scaled to bow speed and force. That table is the only one that captured Helmholtz motion over the whole range here, so it is a candidate for `@wubl/device`, as is a contact limit in `Waveguide` (at β above about 1/10 the secondary slips line up and the motion turns erratic, so BOW keeps the contact there and makes the fingerboard sound from force and rounding).

## Files

`src/models.ts` the four families (strings, ranges, reach, bodies) and the eight models · `src/params.ts` parameters, pages, note fx · `src/device.ts` strings, bow, players, sections, the recording chain · `src/presets.ts` factory instruments · `src/surface.ts` the module's own panel · `scripts/render-demos.ts` the success test and listening examples in `docs/instruments/bow`.
