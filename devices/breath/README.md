# breath

**BREATH** is a physically modelled woodwind (LI-001 phase 5, #91). Flutes, clarinets and double reeds all play on one bore model, and a player supplies the air. It uses no samples, and costs about 0.5–0.6 ms per 512-frame block with 8 voices, against a budget of 1.5 ms.

## What is modelled

| Nuance | How |
|---|---|
| One bore, three exciters | A waveguide loop tuned to each note, driven by a jet (flutes), a single reed (clarinets) or a double reed (oboe family). The loop's loss is linear-phase, so the bore stays in tune at every brightness. |
| Single reed | A quasi-static reed junction: flow = K·(1 − Δp/pc)·√Δp. It is solved implicitly each sample by Newton steps, warm-started. When Δp reaches pc the reed beats shut, and louder playing fills in the spectrum. |
| Clarinet odd harmonics | A closed cylinder: the reed sits at the midpoint of the loop's reflection, so the even harmonics cancel (H2 about 40 dB under H3 in the low register). |
| Double reeds, cones | A truncated cone, as a cylinder with the reed partway along it (β). β grows with pitch, as the bore's effective truncation does. Every harmonic sounds, and a formant follows the reed (about 500 Hz on the bassoon). |
| Jet | A delayed jet over an edge: tanh of the bore's velocity, with breath turbulence that FLOW and AIR shape. A flute blown hard goes sharp. |
| Tone holes and bell | An in-loop tone-hole low-pass per note (the cutoff frequency) and a bell radiation filter (BELL). |
| Registers | A cone starts at its fundamental: the onset leans toward the note's own register, as a player's embouchure does. Forte pressure falls toward threshold up the range, because high notes need less. |
| Pressure is the control | PRESSURE times velocity sets the mouth pressure against the reed's threshold. Below the threshold only air is left. A soft note just above it speaks slowly and is fragile; a loud one is quick. |
| Attacks | Tongued (the reed is stopped, then released, with a pressure overshoot), legato (the air keeps going and the loop is retuned), breath (no tongue: a slow rise), accent, staccato, flutter-tongue. AUT infers one from the timing and reports it. |
| Key noise | Clicks sized by how many fingers move between the two fingerings (`src/fingering.ts`). A repeated note moves no keys and makes no click. |
| Release | The tongue stops the note, or the air does. The release airflow and the bore's ring-down follow. |
| Breath (BreathPerformer) | The air reserve runs down with pressure and length. Breaths are taken in the rests. A phrase longer than a breath is reported `infeasible` and is still played to the end. A breath snatched in a short rest makes the next note speak late (the §9.9 hesitation). ASSIST steals quick breaths in long slurs. |
| One line | A woodwind plays one note at a time. FREE plays chords anyway and reports them; HUMAN keeps the top note; out-of-range notes are reported, or moved an octave. |
| Vibrato and breathiness | Breath and pitch vibrato with an onset DELAY, RATE and depth, plus per-note VIB. AIR sets the breath noise; per-note PRS sets the pressure. |
| Microphones | Bell and mouth sources into a microphone pair: DISTANCE, POSITION, WIDTH, AIR. |
| Identity | Seeded per-note variation (IDENTITY, AGE), stable across replays and independent of the rests before a note. |

## Controls

CHARACTER (WARMTH, TOUCH, LIFE, BODY) comes first. Then:

- BREATH: PRESSURE, FLOW, AIR, SUPPORT.
- EXCITER: REED/JET, TENSION, OPENING, EDGE.
- BORE: LENGTH, SHAPE, LOSS, BELL.
- EXPRESSION: VIBRATO, RATE, DELAY, LEGATO.
- MECHANICS: TONGUE, KEYS, INHALE, RELEASE.

RECORD (DISTANCE, POSITION, WIDTH, AIR) and ADVANCED (MODEL, IDENTITY, AGE, QUALITY) come last, followed by PLAYER (PERFORMER, A4, VOLUME).

Pages other than CHARACTER are relative to the chosen MODEL. Per-note effects:

- ART: AUT, TNG, LEG, STC, BRT, ACC or FLT.
- PRS: pressure.
- VIB: vibrato.
- VAR: the variation seed.

The device sends `hello.performance` and reports what it inferred and what it could not play.

## Models

These are factory presets for MODEL:

- CONCERT FLUTE
- ALTO FLUTE
- CLARINET
- BASS CLARINET
- OBOE
- ENGLISH HORN
- BASSOON
- ALTO RECORDER
- REED PIPE: experimental, a chalumeau.
- WOOD PIPE: experimental, an end-blown pipe.

## Tests

`test/physics.test.ts` measures behaviour on the rendered output:

- tuning within 12 cents, in the note's own register, for every model, soft and loud;
- clarinet odd harmonics, and every harmonic on the oboe;
- flute air between the harmonics;
- the pressure threshold, and soft against loud onset times;
- brightness rising with velocity;
- slurs against gaps;
- key noise against the interval (none on a repeat);
- running out of breath;
- the hesitation;
- chords, range, and ASSIST's quick breaths.

`test/kit.test.ts` runs the verification kit (`carriesState`, because breath carries forward). `test/conformance.test.ts` checks the device and its budget.

## Listening

`scripts/render-demos.ts` renders the examples in `docs/instruments/breath`:

- the §9.9 success test: a bass clarinet playing D4 C4, a breath, then B♭3 A3;
- one tune per model;
- articulations;
- an oboe under a PRESSURE swell;
- flute breaths;
- the low reeds.

## Deferred

- **Tone holes:** a true tone-hole lattice and a conical waveguide. The bore is tuned directly to each sounding pitch, so register changes are designed rather than emergent, and there are no cross-fingering effects.
- **Reed inertia:** the reed is quasi-static. Reed resonance and squeaks are not modelled, because reed dynamics made cones jump registers.
- **Weak spots:** soft low notes on the double reeds are fragile, and the oboe's C4 at forte can still find its octave.
- **Dynamic range:** part of it comes from per-family output shading as well as the exciter.

## Files

- `src/bore.ts`: bore waveguide and linear-phase loss.
- `src/voice.ts`: reed and jet junctions, attacks, tone.
- `src/fingering.ts`: fingerings and key motion.
- `src/models.ts`: the instruments.
- `src/params.ts`: parameters, pages and note effects.
- `src/device.ts`: the performer, breath, reports, noises and the recording chain.
