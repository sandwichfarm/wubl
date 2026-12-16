# gut

**GUT**: plucked strings, from upright and electric bass to nylon and steel guitar (LI-001 phase 2, #88). It uses no samples: every string is a physical model, and a fingering engine decides which string, fret and finger play each note. It costs about 0.15–0.37 ms per 512-frame block with the eight-note budget chord (the budget is 1.5 ms).

![D minor bass line, full range](../../docs/instruments/gut/success-dminor-full.jpg)

## What is modelled

| Nuance | How |
|---|---|
| Physical strings | Four strings on a bass and six on a guitar, each its own waveguide (`Waveguide` with the plucking point as its contact). A string plays one note at a time, so a new note on a ringing string replaces the old one. STRINGS FREE gives every note its own string. |
| Fingering | `src/fingering.ts` chooses the string and hand position for each note or chord. Position costs favour open strings low on the neck, staying in position higher up, and short shifts. The STR note fx (1 = the highest string) overrides it; if that string cannot reach the note, the override is reported. |
| Impossible voicings | Reported, never rewritten. In FREE (the default) and ASSIST, a chord with more notes than free strings is played as written on extra strings and reported `infeasible`, with what a player would do instead. HUMAN applies that fix (an octave revoicing, or taking the string) and reports `adjusted`. |
| Velocity is character | Through TOUCH, velocity sets the energy, how fast the string slips off the finger (soft is dark, hard is bright), the starting pitch glide from tension modulation, fret buzz, and finger noise. |
| Excitation types | Finger, thumb, pick, nail, pizzicato, slap (a strike, so harmonics stay up), pop (a sudden release), palm mute, natural harmonics (a light touch at the node). All are reachable from ARTIC and the ART note fx. |
| The pluck itself | The released displacement is integrated, so harmonics fall about 6 dB per octave, then low-passed by the fingertip release. The plucking point notches the harmonics it sits on (POSITION, POS fx, and per-finger offsets from the instrument's identity). |
| Legato | An overlap on a string that can reach the next note is read as a hammer-on, pull-off or slide, and reported `inferred`. LEGATO sets how far it reaches. ART HAM, PUL and SLD ask for one explicitly; these also work on a string that is still ringing after its note was released. A slide moves the pitch continuously and clicks over each fret it crosses. |
| Mutes | A release mutes over a few milliseconds through extra loss and a soft dashpot at the finger, so there is never a cut. MUTE (foam), PALM and DED (dead note) set lasting damping. |
| Materials and age | Gut, nylon, flatwound, roundwound, steel, silk and steel, synthetic: each with its own stiffness, high-frequency loss, sustain, finger softness, noise and pitch glide. String AGE dulls the highs, shortens the sustain and adds unevenness. |
| Body and sympathy | A modal body per instrument (`BodyResonator`, with WOOD and CAVITY) radiated through `Radiator`. Open strings answer one another through a `CouplingMatrix` bounded by the strings' loop gain (SYMPATHY; off at SKETCH). |
| Pickups | Piezo (bridge force), single, split, or dual magnetic pickups. A magnetic pickup is a comb on the string's history at its distance from the bridge, averaged over its aperture. A passive pickup's resonance has its own TONE control. BLEND mixes pickup and microphones. |
| Mechanical noise | Tied to events and seeded per event: finger and nail contact, pick click, slap thump, fret contact, the squeak of a hand shift on a wound string (larger shift, longer squeak), fret clicks under a slide, and the release. |
| Strum and the picking hand | STRUM spreads a chord into one movement across the strings: down from the lowest string, up from the highest, with the hand's speed and energy. DIR and the DIR note fx choose a direction; otherwise strums alternate while chords keep coming and start down after a pause. The fingers alternate (i m, or i m a with FINGERS) and rake across to a lower string; a guitar plays thumb on the bass strings and i m a above. |
| Performer state | Hand position and finger alternation carry forward inside a phrase and return to rest after 1.5 s of silence. A loaded state starts from rest. |

## Models

MODEL (ADVANCED page) selects a complete instrument: scale, strings, tuning, materials, body, pickup and technique. These eleven factory models are the presets, and every other parameter is relative to the model (0 = as designed).

| Model | |
|---|---|
| OLD UPRIGHT | Deep, woody, expressive, slightly uneven: gut strings on an old carved bass. |
| CHAMBER BASS | Controlled orchestral pizzicato: synthetic-core strings, a big even body, heard from the desk. |
| MIDNIGHT BASS | Soft flatwounds on a split-coil bass, played with the fingers near the neck. |
| FRETLESS OAK | Singing sustain and expressive slides: roundwounds on a fretless board, two pickups. |
| SHORT SCALE | Rounded, compact, vintage: a 30-inch scale, slack flatwounds, one pickup near the neck. |
| STUDIO FINGER | A balanced electric bass with clear articulation: new roundwounds, both pickups up. |
| MUTED SOUL | Damped strings, short sustain, warm midrange: foam under flatwounds, thumb by the bridge. |
| CEDAR NYLON | An intimate classical guitar: nylon trebles, silver-wound basses, cedar top, thumb and nails. |
| PARLOUR WOOD | Small-bodied, dry, characterful: silk-and-steel strings, a short scale, played with the flesh. |
| STEEL FOLK | Clear fingerpicking with detailed string movement: phosphor-bronze strings on a dreadnought. |
| WORN STRINGS | Soft attacks and pronounced mechanical texture: an acoustic bass guitar on very old strings. |

The models are calibrated to the same loudness: a mezzo-forte note reads about −21 dBFS RMS over its first 300 ms.

## Controls

The shared pages come first and last: CHARACTER (WARMTH, TOUCH, LIFE, BODY), RECORD (DISTANCE, POSITION, WIDTH, AIR) and ADVANCED (MODEL, IDENTITY, AGE, QUALITY). Between them come PLUCK, STRING, RESONATE, PICKUP, TECHNIQUE, HAND and MECHANIC, with PLAYER (FREE/ASSIST/HUMAN, STRINGS, A4, VOLUME) last. Every control is a parameter, so automation, p-locks, MIDI learn and agents all reach it.

Per-note effects: ART (AUT FNG THM PCK NAL PIZ SLP POP PLM HRM HAM PUL SLD DED), STR (string, 1 = highest), POS (plucking point), FGR (P I M A), DIR (strum direction) and VAR (the variation seed).

## Reports and hello.performance

GUT declares `hello.performance` (protocol 0.6):
- **Range and polyphony per model**, from its open strings and frets: four strings on a bass, six on a guitar; STRINGS FREE lifts the limit.
- **Articulations** through the ART note fx.
- **Expression controls.**
- **Performer modes** FREE, ASSIST and HUMAN, with the constraints it respects: strings, fingering, stretch, range.

It sends a report with each block in which something happened. Every entry carries the frame of its note:
- inferred: legato readings and strums;
- infeasible: voicings with no free string, stretches, string overrides it could not follow;
- adjusted: HUMAN's fixes;
- limited: a held note cut for want of a voice.

The agent's `check_performance` reads these entries, and the module window lists them.

## Measured

`test/physics.test.ts` measures the rendered instrument:
- **The bass midrange (§10.14).** A1 (55 Hz) on every bass model keeps more than 10% of its energy between 110 and 550 Hz, and that energy is a 55 Hz harmonic series. The D minor success line keeps −3.6 dB of its energy through a 150 Hz high-pass ([full](../../docs/instruments/gut/success-dminor-full.mp3), [high-passed](../../docs/instruments/gut/success-dminor-hpf150.mp3), both at the same gain).
- **Tuning.** Within 6 cents on every string and position tested.
- **Plucking point.** Moving it towards the neck moves the first notch to a lower harmonic.
- **String choice.** The same A2 on the E string at the 17th fret is darker than on the G string at the 2nd.
- **Velocity.** A harder pluck is brighter, not only louder.
- **Materials and age.** Flatwounds and old strings lose their highs; roundwounds and steel keep them.
- **Pickup position.** A pickup nearer the bridge hears more upper harmonics.
- **Legato.** Slide pitch travels between the notes; a hammer-on has no new attack.
- **Mutes.** A release has no click and mutes within 150 ms; MUTE shortens the decay.
- **Palm, dead, slap and pop.** Palm and dead notes are short; slap and pop are bright.
- **Strum order.** A down-strum reaches the high string last and an up-strum first.
- **String limits.** A four-string bass plays four notes at once, and an impossible guitar voicing is reported (FREE) or revoiced (HUMAN).
- **Squeaks.** A hand shift squeaks; a string change in place does not.

`test/fingering.test.ts` checks the fingering decisions, `test/kit.test.ts` runs the 0a verification kit on a bass and a guitar, and `test/conformance.test.ts` runs `checkDevice` (with its budget) on five configurations.

## Files

- `src/params.ts`: parameters, pages and note fx.
- `src/models.ts`: the eleven models and the string materials.
- `src/fingering.ts`: string, position, finger and legato decisions (pure, no DSP).
- `src/voice.ts`: one string's state (waveguide, exciter, slide, damping, buzz).
- `src/device.ts`: the processor (planning, plucking, pickups, body, microphones, reports).
- `scripts/render-demos.ts`: the listening examples in `docs/instruments/gut`.
