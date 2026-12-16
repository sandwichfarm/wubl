# piano

A physically modelled acoustic piano: no samples, every key built from its physics, ~0.25 ms per 512-frame block with 8 voices (budget 1.5 ms).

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
| Identity and variation | Deterministic per-key imperfections seeded by SERIAL NO; VARIATION and TIME VARIATION are seeded, not random. |

## Controls

Six expressive pages (CHARACTER, STRINGS, BODY, MECHANICS, PERFORMANCE, RECORDING), then PEDALS, TUNING, VOICING, OUTPUT. Every control is a parameter: automation lanes, per-step p-locks, MIDI learn (map CC64 to SUSTAIN, CC66 to SOSTENUTO, CC67 to UNA CORDA) and agents all reach it. Per-note effects for sequences: HRD (hardness), TUN (cents), POS (strike point).

## Measured against a real grand

Targets come from a Steinway recorded by the University of Iowa Electronic Music Studios (MIS piano set, mf and ff; used for analysis only, nothing shipped). `test/physics.test.ts` measures the rendered piano with the same estimators:

| | real grand | this model |
|---|---|---|
| B at C2 / C4 / C6 | 2.0e-4 / 3.2e-4 / 2.7e-3 | 2.2e-4 / 3.9e-4 / 3.1e-3 |
| C4 decay, first second / after 3 s | −27 / −1.5…−2 dB/s | −22 / −2.1 dB/s |
| spectral centroid ff ÷ mf | 1.25–1.46 | 1.5–1.9 |
| stretch, C7 relative to C4 | +11 ct | +9 ct |

## Files

`src/string.ts` waveguide design · `src/hammer.ts` felt hammer · `src/scale.ts` per-key physics by instrument size, temperaments · `src/body.ts` sympathetic strings, soundboard, room · `src/device.ts` voices, pedals, noises, the recording chain · `src/presets.ts` twelve factory pianos · `src/surface.ts` the module's own panel · `scripts/render-demos.ts` the listening examples in `docs/piano/audio`.
