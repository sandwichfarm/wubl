# piano

A physically modelled acoustic piano: no samples, every key built from its physics, ~0.25 ms per 512-frame block with 8 voices (budget 1.5 ms).

This device is **FELT**, the first instrument of LI-001 (chapter 07). The device id, its params and its pages are unchanged from the original piano, so saved projects load as they were. What chapter 07 asks for, and what is met, added or deferred, is in [docs/instruments/felt/gaps.md](../../docs/instruments/felt/gaps.md).

## What is modelled

| Nuance | How |
|---|---|
| Velocity changes timbre | A felt hammer simulated per blow (force = K·cᵖ against the string's impedance): hard blows are short and peaked, soft ones long and round. |
| String inharmonicity | Waveguide strings with dispersion allpasses fitted numerically to each key's B (the loss filter's own dispersion included). |
| Stretch tuning | Octaves tuned beatless from B (2:1 above A3, 4:2 / 6:3 in the bass), scaled by STRETCH; six temperaments on any key. |
| Unison strings | 1–3 strings per key, mistuned by UNISON and per-key AGE: beating; two polarisations on the single-string bass. |
| Two-stage decay | A fast prompt sound (energy the bridge takes) over a long aftersound, per register; BLOOM moves the knee. |
| Frequency-dependent decay | One-pole loss per string from T60 at f₁ and at 4 kHz (HF DAMPING, WARMTH). |
| Strike point | The reflected wave from the near end: a comb on the excitation (STRIKE POINT, per-note POS). |
| Re-striking | A ringing string is struck again where it is, never restarted. |
| Dampers | Fall on release over DAMPER TIME; none on the top 18 keys. |
| Sustain pedal | SUSTAIN lifts all dampers; HALF PEDAL sets where they leave the strings, so half pedalling leaves a fading residue. |
| Sostenuto, una corda | Sostenuto latches the keys down when pressed; una corda shifts the hammers off a string and onto softer felt. |
| Sympathetic resonance | Two octaves of open strings answer what is played whenever their dampers are up (pedal or held key). |
| Soundboard, lid, size | Resonant body per instrument size (upright → grand → concert, continuous), board reverberation, LID. |
| Mechanical noises | Hammer knock, keybed, damper landing, pedal mechanism (with the open-string swoosh). |
| Microphones | DISTANCE (proximity → hall), WIDTH, POSITION (bench ↔ audience), AIR. |
| Identity and variation | Deterministic per-key imperfections seeded by SERIAL NO. VARIATION, TIME VARIATION and every noise burst are seeded by the strike itself: its place in its phrase, or its VAR note fx (LI-001 §15.1), so editing one note leaves the others alone. |
| Age (§5.3) | AGE is wear, not a filter: hammers worn unevenly and a tired action (softer blows, key-to-key level differences), keys drifted a few cents out of tune, a noisier action with some keys rattling on, worn damper felt that stops strings more slowly and lets closed strings ring, and a longer-ringing soundboard with more sympathetic response. The effects grow with AGE², so the default (15 %) is barely touched. |
| QUALITY (§16.1) | SKETCH, PLAY (default) or RENDER on the OUTPUT page: half, the usual or 1.5× the dispersion sections per string, and 12, 24 or 36 sympathetic strings. It never changes onsets, tuning, variation or decisions, and it is not part of a preset. |

## Controls

Six expressive pages (CHARACTER, STRINGS, BODY, MECHANICS, PERFORMANCE, RECORDING), then PEDALS, TUNING, VOICING, OUTPUT. Every control is a parameter: automation lanes, per-step p-locks, MIDI learn (map CC64 to SUSTAIN, CC66 to SOSTENUTO, CC67 to UNA CORDA) and agents all reach it. Per-note effects for sequences: HRD (hardness), TUN (cents), POS (strike point), VAR (an explicit variation seed; 0 derives it).

## Reports

The piano declares `hello.performance` (range A0–C8, the pedals and per-note fx as expression, ten fingers but not limited to them, SERIAL NO as identity) and `reports` (protocol 0.6). It sends a `limited` entry (LI-001 §13.2) for every voice stolen at the VOICES limit (and for the rare hard cut when all 72 voices are busy), and one when QUALITY drops to SKETCH. The piano has no performer model, so it never adjusts what is written and reports nothing as `inferred` or `infeasible`.

## Factory pianos

Twenty. The first twelve are the original piano's. The last eight are the FELT models of §7.9: MIDNIGHT UPRIGHT, FELT STUDIO, CHAMBER GRAND, CONCERT GRAND II, OLD IVORY, NORDIC GRAND, DARK WALNUT and PREPARED FELT. The spec's "Concert Grand" is named CONCERT GRAND II because CONCERT GRAND already exists and is the defaults. Renders of each are in [docs/instruments/felt](../../docs/instruments/felt).

## Verification

- `test/physics.test.ts`: the measurements below.
- `test/felt.test.ts`: QUALITY changes detail and not the music, AGE is uneven, softer, noisier and more resonant (each measured), voice steals are reported, the twenty presets.
- `test/kit.test.ts`: every check of the LI-001 verification kit (`@wubl/device/verify`) at the defaults, D2, SKETCH, RENDER and three of the models; with the pedal down, the checks that do not wait for silence.
- `test/conformance.test.ts` (timed): `checkDevice` with the 1.5 ms budget, also at SKETCH and at RENDER with the pedal down.

## Measured against a real grand

Targets come from a Steinway recorded by the University of Iowa Electronic Music Studios (MIS piano set, mf and ff; used for analysis only, nothing shipped). `test/physics.test.ts` measures the rendered piano with the same estimators:

| | real grand | this model |
|---|---|---|
| B at C2 / C4 / C6 | 2.0e-4 / 3.2e-4 / 2.7e-3 | 2.2e-4 / 3.9e-4 / 3.1e-3 |
| C4 decay, first second / after 3 s | −27 / −1.5…−2 dB/s | −22 / −2.1 dB/s |
| spectral centroid ff ÷ mf | 1.25–1.46 | 1.4–1.8 |
| stretch, C7 relative to C4 | +11 ct | +9 ct |

## Files

`src/string.ts` waveguide design · `src/hammer.ts` felt hammer · `src/scale.ts` per-key physics by instrument size, temperaments · `src/body.ts` sympathetic strings, soundboard, room · `src/device.ts` voices, pedals, noises, the recording chain · `src/presets.ts` twenty factory pianos · `src/surface.ts` the module's own panel · `scripts/render-demos.ts` the listening examples in `docs/piano/audio` · `scripts/felt-demos.ts` the FELT renders in `docs/instruments/felt` (`node scripts/instruments/run.mjs devices/piano/scripts/felt-demos.ts docs/instruments/felt`).
