# brass

**BRASS**: brass instruments and horn sections (LI-001 phase 6, #92). It uses no samples. Every player is a lip reed coupled two ways to a bore, and a performer model breathes, tongues, slurs and changes valves for each one. The section is built with `Ensemble` and the breathing with `BreathPerformer`, both from `@wubl/device`. It costs about 1.2–1.3 ms per 512-frame block with the eight-note budget chord (the budget is 1.5 ms).

![Four horns, F4 D4 A3 D3, ppp to mf and back to p](../../docs/instruments/brass/success-horns.jpg)

## What is modelled

| Nuance | How |
|---|---|
| Lip reed, coupled both ways | Each player has a one-mass, outward-striking lip valve: a resonant low-pass driven by the pressure across the lips. The Bernoulli flow through the opening is solved exactly each sample, and it feeds a bore whose returning wave drives the lips again (`src/physics.ts`). The lips meet softly over a small range, not at a hard edge. |
| No uncontrolled register jumps | The lips sit just under the slot (0.88 of the note, rising towards 0.97 high in the series where resonances crowd). The player listens to the lips' period and bends the slot towards the written pitch. If the note cracks onto another partial, the player hears it and re-centres the note with a quick re-attack. A soft note that will not speak gets a little more support. |
| Bores | A loop delay through a bell reflection and a mouthpiece cup, tuned so that the chosen partial lands exactly on the note, with the filters' phase compensated. A DC trap stops mean flow building into a standing pressure. Each instrument has its own cutoff, flare, wall loss, cup and cylindrical share, so the impedance peaks and the radiation differ (`src/models.ts`). |
| Dynamics open the harmonics | The mouth pressure range gives about 30 dB from ppp to fff. The lip source itself stays about the same shape at every level: the lips close for about half of each cycle whatever the pressure. The opening comes from the wave in the bore steepening on its way to the bell. The read position moves with the wave's own pressure, 2× oversampled with half-band filters, and approaches a shock smoothly without overturning. Cylindrical brass (trombone, trumpet) steepens most. The steepening is near its shock by about mf, so above that the level keeps rising but the colour changes little (see Known gaps). The embouchure takes up the lips' slow blown-open displacement, which keeps them in their small-opening range at high pressure. |
| Onsets | Eleven articulations, from air-led to immediate: AIR, SOFT, TONGUED, ACCENT, BREATH, LEGATO, DELAYED, UNSTABLE, IMMED, GLISS, and AUTO, which infers the articulation and reports why. The tongue closes the lips for a moment and releases them, and the onset shapes the pressure rise. |
| Valves, slurs, slides | `src/fingering.ts` chooses the tube (the F or B♭ side of a double horn), the valve combination or slide position, and the partial for each note. It weighs intonation, valve count, avoided partials and staying on the same tube. A valve change moves the bore length over the valve's travel and leaks a little; a slur moves only the lips; the trombone slide glides the bore through the pitches between. |
| Repeated notes | A tongued repeat finds the air column still moving: the bore keeps its energy and the note speaks faster. |
| Mutes and the hand | STRAIGHT, CUP, HARMON and PRACTICE mutes are loads on the bell: they move its cutoff, reflection and flare, change how hard the player has to blow, and filter what radiates. DEPTH blends a mute in. HAND is the horn player's hand (deeper is darker). On the natural horn the hand bends partials onto the pitch, with their stopped colours. |
| Breath | Each player has a `BreathPerformer`: reserve, effort and recovery (the PLAYER page), and fatigue that softens the lips over long, loud passages. |
| Sections | `Ensemble` gives each player their own identity, timing, tuning and drift. Chords are divided by part order, 1 and 3 high and 2 and 4 low for horns, and range-aware for mixed sections. Unisons blend: four horns at pp are not four times as bright as one. Long unison notes stagger their breaths, and each breath is reported. A note that outlasts a breath with no partner is reported and, in HUMAN, broken briefly. |
| Capture | The bells are sources for a `MicPair` (the RECORD page). AXIS turns a bell away from the listener. The horn models face away by default and are heard largely through a softened reflection from the wall behind. The mouthpiece buzz, valve clicks and slide hiss are separate, quieter sources. |
| Memory and rest | A player keeps their lip setting, slot correction and air between notes. After 1.5 s of silence, or after a loaded state once they fall silent, they are rested and start from scratch. |
| QUALITY (§16.1) | At SKETCH the steepening is not oversampled, and players doubling a note share one model (reported `limited`). Decisions and timing do not change. |

## Models

MODEL (ADVANCED page) selects the players and their instruments. These eleven factory models are the presets. The other parameters are relative to the model: 0, or the default, means as designed.

| Model | |
|---|---|
| DISTANT HORN | A single French horn, bell away, rounded and indirect. |
| FOUR HORNS | A chamber horn section, built for pianissimo blend (part order 1 3 2 4). |
| NATURAL HORN | A valveless horn: notes between partials made with the hand, with their stopped colours. |
| NIGHT TRUMPET | A Harmon-muted trumpet, close and breathy. |
| CORNET SONG | A cornet, compact and lyrical, gently tongued. |
| FLUGEL | A flugelhorn: warm, diffuse and intimate. |
| LOW WARMTH | Trombone and bass trombone, soft and rounded. |
| EUPHONIUM | A smooth, lyrical tenor voice. |
| TUBA FLOOR | A quiet, foundational tuba. |
| OLD BRASS | A worn cornet: leaky valves, uneven response, nostalgic. |
| CHAMBER BRASS | A brass quintet of independent players: two trumpets, horn, trombone, tuba. |

PLAYERS overrides the model's number of players, from 1 to 8. Notes beyond the section are played by extra players and reported.

## Controls

The shared pages come first and last: CHARACTER (WARMTH, TOUCH, LIFE, BODY), RECORD (DISTANCE, POSITION, WIDTH, AIR) and ADVANCED (MODEL, IDENTITY, AGE, QUALITY). Between them come:
- **LIPS:** TENSION, PRESSURE, APERTURE, STABLE.
- **BORE:** LENGTH, PROFILE, LOSS, FLARE.
- **EXPRESSION:** DYNAMIC, VIBRATO, VIB RATE, VIB DEL.
- **TECHNIQUE:** ARTIC, TONGUE, SLUR, SLIDE.
- **BELL:** MUTE, DEPTH, HAND, AXIS.
- **PLAYER:** RESERVE, EFFORT, INHALE, RECOVER.
- **SECTION:** PLAYERS, SPREAD, SYNC, TUNING.
- **MODE:** PLAYER (FREE/ASSIST/HUMAN), BREATHS (AUTO/WRITTEN), A4, VOLUME.

Every control is a parameter, so automation, p-locks, MIDI learn and agents all reach it. DYNAMIC is the swell control: the velocity sets the note, and DYNAMIC moves it while it sounds.

Per-note effects:
- **ART**: AUT AIR SFT TNG ACC BTH LEG DLY UNS IMM GLS.
- **DYN**: a dynamic offset.
- **TUN**: cents.
- **VAR**: the variation seed.

## Reports and hello.performance

BRASS declares `hello.performance` (protocol 0.5):
- range, articulations and polyphony per model;
- the expression controls;
- IDENTITY;
- the performer modes, with the constraints it respects: breath, range and players.

It reports:
- **inferred:** articulations chosen by AUTO, lip slurs, valve changes, slide positions, staggered breaths;
- **adjusted:** HUMAN's fixes, such as a note out of range played an octave over, or a forced breath;
- **infeasible:** the same cases in FREE and ASSIST, played as written;
- **limited:** no voice left, SKETCH folding.

## Verification

- `test/physics.test.ts`:
  - **Tuning and slots.** Seven models, p and f: each note within 15 cents, more than 90% of the low-band energy on its harmonics (no jump to another resonance), and odd harmonics present (no jump up an octave).
  - **Dynamics.** Brightness and level rise from ppp to fff (more than 25 dB) on horn, trumpet and trombone.
  - **Bores.** Trumpet is brighter than cornet, and cornet brighter than flugelhorn.
  - **Mutes and hand.** Every mute is quieter and changes the colour while the pitch holds; a deeper hand is darker.
  - **Onsets.** Air-led onsets speak later than immediate ones; a tongued repeat speaks faster.
  - **Legato.** Slurs and valve changes have no gap, and the slide passes through the pitches between.
  - **Section.** The part order is 1 and 3 high, 2 and 4 low; the unison blends; breathing is staggered and reported, and a lone horn's forced break is reported.
- `test/kit.test.ts`: every check of the LI-001 verification kit on five models, with `carriesState` (the performer carries air and lip state forward) and a 3.5 s spacing.
- `test/conformance.test.ts` (timed): `checkDevice` on four models, one at SKETCH, plus page and label rules.

## Known gaps

- **Dynamics open the harmonics only partly from mf to fff.** The lip source does not change shape with level, and the steepening reaches its shock limit by about mf. The level keeps rising to fff, but the colour levels off. This is clearest on the horn, where the hand also takes the top off (brightness about 455 Hz at mf and 447 Hz at fff), and on the tuba, whose brightness barely changes and even falls slightly (404 to 374 Hz from ppp to fff). Trumpet and trombone open more. A lip model that closes more abruptly at high pressure would fix it.
- The models are not yet calibrated to one loudness. At the same velocity, LOW WARMTH is about 14 dB below DISTANT HORN.
- The top of the horn's range (above about C5) is less secure than the rest: the partials there are close together, and the player sometimes needs a re-attack.
- The audio has not been heard by a person yet.

## Files

| | |
|---|---|
| `src/physics.ts` | Bore, lips, flow, steepening, biquads. |
| `src/models.ts` | Instruments (tubes, valves, slides, bores, lips, bells) and the eleven models. |
| `src/fingering.ts` | Tube, valves or slide position, and partial for each note. |
| `src/player.ts` | One player: breath, onsets, intonation, lips and bore, bell, radiation. |
| `src/device.ts` | Section, division, breathing, reports, capture. |
| `src/params.ts` | Parameters, pages and note fx. |
| `scripts/render-demos.ts` | The listening examples in [docs/instruments/brass](../../docs/instruments/brass). |
