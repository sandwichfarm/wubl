# FELT: gap analysis against LI-001 chapter 07 and §5

FELT is the existing `devices/piano` device (#80). This page lists each requirement of [chapter 07](../../specs/LI-001-living-instruments.md#07-instrument-01--felt) and §5, plus the parts of §3, §13, §15, §16 and §17 that apply to the piano. Each one is marked:

- **met**: the piano already did it before this phase;
- **added**: this phase (#87) did it;
- **deferred**: not done, with the reason.

The device id, every param id and every page name are unchanged (§14.1). The page layout was chosen by the maintainer, so §7.8's layout is met by mapping it onto the existing params, not by renaming them.

## 7.1 Sound-generation architecture

| Requirement | Status | Where |
|---|---|---|
| Key → hammer → nonlinear hammer–string → 1–3 strings → bridge → soundboard and other strings → cabinet → microphones | met | `device.ts` (strike, voice loop, bridge bus), `body.ts` (sympathetic strings, soundboard FDN, room), the recording chain |

## 7.2 String model

| Requirement | Status | Notes |
|---|---|---|
| Strings per key by register and model (one wound, two, three) | met | `scale.ts`: `mono` and `bi` per model, blended by SIZE. Single-string keys get two polarisations. |
| Per string: fundamental, tuning offset, inharmonicity, frequency-dependent decay | met | Each string is its own waveguide with its own offset (UNISON, DETUNE, AGE), dispersion fitted to B and a two-point loss filter. |
| Coupling strength, excitation position | met | Bridge coupling per key (prompt and aftersound), strike point per key (STRIKE POINT, per-note POS). |
| Independent residual energy | met | Restriking a ringing string adds to its motion (physics test "striking a ringing string…"). |
| Inharmonic partials, f_n = n·f₁·√((1+Bn²)/(1+B)), B by construction and register | met | Measured B within 40 % of a Steinway's at C2, C4 and C6. |
| Stretch tuning curve | met | STRETCH; octaves tuned beatless from B. |

## 7.3 Hammer model

| Requirement | Status | Notes |
|---|---|---|
| Compressible felt against an already vibrating string | met | `hammer.ts` simulates force = K·cᵖ per blow; the pulse is added to the moving string. |
| Felt hardness, contact duration, strike position, compression nonlinearity, velocity sensitivity | met | WARMTH and per-note HRD, the per-key contact table, STRIKE POINT and POS, the felt exponent p, TOUCH and DYNAMICS. |
| Hammer wear | added | AGE: hardness uneven key to key, slightly softer on average. |
| Hammer mass | deferred | Mass is implicit in the simulation's normalised units, and there is no WEIGHT control. A new param needs a place on a page the maintainer chose, so it is left for a follow-up. |
| Rebound characteristics | deferred | The simulation ends when the hammer separates. Multiple contacts in the treble are not modelled. |
| Harder blows are shorter, harder and richer; soft blows keep body without becoming sine waves | met | Centroid ff ÷ mf is 1.4–1.8 (real grand 1.25–1.46). The kit's velocity-character check passes at C4 and D2. |
| A felt strip changes the excitation mechanism | met | FELT changes the felt exponent, lengthens contact and lowers the pulse's bandwidth at the hammer. It is not a filter after synthesis. |

## 7.4 Soundboard

| Requirement | Status | Notes |
|---|---|---|
| A shared resonant structure that every key feeds | met | Every voice feeds one bridge bus into the board. |
| Multiple distributed modes | met (approximated) | An 8-line FDN plus five resonance peaks per instrument size. These are not individual modes. |
| Frequency-dependent losses, stereo radiation, persistent energy | met | FDN damping, stereo FDN taps and left/right peaks, a board decay of 0.3–0.45 s. |
| Register-dependent coupling (a low D excites the body differently from a high D) | deferred | Every key feeds the board with the same coupling. Per-register coupling into a modal board (`BodyResonator`) is the next step. |
| Individual identity | deferred | SERIAL NO varies strings, hammers and dampers, not the board. Seeding the board's modes per identity comes with the modal board. |
| A dense chord makes the piano bloom | met | The board and the sympathetic strings sum their inputs. BLOOM moves the knee of the two-stage decay. |

## 7.5 Sympathetic resonance

| Requirement | Status | Notes |
|---|---|---|
| Open strings answer compatible frequencies | met | 24 comb strings (C1–B2) whose harmonics cover every pitch above. QUALITY gives 12 at SKETCH and 36 (C1–B3) at RENDER. |
| The sustain pedal increases it | met | Physics test. |
| Silently held keys can resonate | met | A held key opens its pitch class. Since this phase it is event-driven, from the keys and not the voices, so a held key whose voice was stolen still opens its strings. |
| Harmonically related notes interact; sustained chords develop | met | Through the combs' harmonics and the board. |
| Dense playing stays bounded | met | Comb feedback is below 1. The kit's fuzz (`checkStability`) passes with the pedal down and RESONANCE at 100 %. |
| Releasing the pedal damps naturally | met | The feedback glides to the damped value. |

## 7.6 Pedals

| Requirement | Status | Notes |
|---|---|---|
| Sustain, half pedal, una corda, sostenuto, felt | met | SUSTAIN, HALF PEDAL, UNA CORDA, SOSTENUTO and FELT. |
| Pedal changes affect notes already sounding | met | Dampers are updated on every pedal event. |
| Subtle, separately adjustable pedal sounds | met | PEDAL on MECHANICS: the mechanism thump and the dampers brushing the strings. Since this phase each press and release has its own seeded noise. |

## 7.7 Mechanical sound

| Requirement | Status | Notes |
|---|---|---|
| Key movement, hammer action, damper contact, pedal movement | met | KEYS (keybed), HAMMER (knock), RELEASE (damper landing), PEDAL. |
| Mechanism irregularities | added | AGE: some keys rattle on longer and the whole action is noisier. |
| Hammer return, a key-release click separate from the damper, cabinet movement | deferred | No separate sources. These need new MECHANICS params, and the page is full. |
| Linked to events and energy, no constant loop | met | Every source is triggered by an event and scaled by velocity or string motion. The kit's idle-silence check passes. Since this phase every burst is seeded by its own strike, not by a shared running noise stream. |
| Convincing through headphones | unheard | Nobody has listened yet. |

## 7.8 Parameter pages

The page layout is the maintainer's, so §7.8's pages map onto the existing params:

| §7.8 | Existing param (page) |
|---|---|
| CHARACTER: WARMTH, TOUCH, LIFE, BODY | `warmth` (CHARACTER), `touch` (PERFORMANCE), `vary` VARIATION (PERFORMANCE), `wood` (BODY) |
| HAMMER: FELT, HARDNESS, WEIGHT, STRIKE | `felt` (CHARACTER), WARMTH and per-note HRD, none (deferred, above), `strike` (VOICING) |
| STRINGS: UNISON, DETUNE, STRETCH, DECAY | `unison`, `detune`, `stretch`, `decay` (STRINGS): identical |
| RESONANCE: SYMPATHY, BLOOM, COUPLING, DAMPING | `res`, `bloom` (BODY); coupling is fixed per key (deferred); `hfdamp` (VOICING), `damper` (PEDALS) |
| PEDAL: SUSTAIN, HALF, SOFT, SOST | `pedal` (PERFORMANCE), `halfp`, `soft`, `sost` (PEDALS) |
| MECHANICS: KEY, HAMMER, DAMPER, PEDAL | `knoise`, `hnoise`, `rnoise`, `pnoise` (MECHANICS) |
| RECORD: DISTANCE, POSITION, WIDTH, AIR | `distance`, `position`, `width`, `air` (RECORDING) |
| ADVANCED: MODEL, IDENTITY, AGE, QUALITY | `size` plus the factory pianos, `serial` SERIAL NO, `age` (CHARACTER), **`quality` (added, OUTPUT)** |

## 7.9 Factory instrument models

| Model | Status | Preset |
|---|---|---|
| Midnight Upright, Felt Studio, Chamber Grand, Old Ivory, Nordic Grand, Dark Walnut, Prepared Felt | added | Under the same names, after the twelve existing factory pianos. |
| Concert Grand | added | Named **CONCERT GRAND II**: `CONCERT GRAND` already exists and is the defaults, and preset names must stay unique. |

Every model has its own SERIAL NO. `test/felt.test.ts` checks that DARK WALNUT is darker than CONCERT GRAND II, that PREPARED FELT dies fastest, and that all eight sound at pp.

## 7.10 Success test

Rendered by `devices/piano/scripts/felt-demos.ts` as [`success-test.mp3`](success-test.mp3) with [`success-test.jpg`](success-test.jpg): D2, A4, D5, E5, F5 and E5 at velocity 0.18–0.22, about four seconds apart, no pedal, no effects. There is also a CHAMBER GRAND version. **Unheard** until a person listens (§17.2).

## §5 Shared control philosophy

| Requirement | Status | Notes |
|---|---|---|
| §5.1 WARMTH is material, not a low-pass | met | It moves hammer hardness, the felt pulse's bandwidth and the strings' high-frequency loss. |
| §5.1 TOUCH: velocity response | met | TOUCH bends the curve and DYNAMICS sets the range. There are no articulation thresholds, because a piano has none. |
| §5.1 LIFE: identity persists at zero | met | VARIATION at 0 keeps every per-key trait. At 100 the per-strike variation is seeded by the strike (§15.1). |
| §5.1 BODY | met | WOOD (board level and colour) and RESONANCE. |
| §5.2 DISTANCE: direct-to-body ratio, HF attenuation, early reflections, transient sharpness | met | Dry level, distance low-pass and shelf, pre-delay, early taps and room. |
| §5.2 POSITION: hammers versus tail | deferred | POSITION is bench ↔ audience (it mirrors the stereo image). A hammers-to-tail perspective needs per-source microphone geometry (`MicPair`) in place of the current chain. That would change existing projects' sound, so it needs a new param. |
| §5.2 WIDTH from physical differences, not duplication | met (partial) | Per-key panning by register, left and right board peaks and stereo FDN taps. There is no microphone-pair geometry yet (see POSITION). |
| §5.2 AIR is subtle with no hiss | met | A shelf and the room send. The output is exactly zero when idle. |
| §5.3 MODEL | met | SIZE (upright → grand → concert, continuous) and the twenty factory pianos. |
| §5.3 IDENTITY | met | SERIAL NO (0–99). The shared `IDENTITY_PARAM` (0–9999) is not used, because the id must not change. |
| §5.3 AGE: uneven, softer, noisier, more resonant, not a filter | added | Uneven: per-key level, hardness, tuning drift and damping. Softer: hard blows deliver less. Noisier: a louder action, rattling keys, damper and pedal noise. More resonant: a longer-ringing board, more sympathetic response, worn dampers and more aftersound. Each is measured in `test/felt.test.ts`, which also checks that the spectral centroid stays within 25 %. Effects scale with AGE², so the default of 15 % barely moves. |
| §5.3 QUALITY: computational detail only | added | SKETCH, PLAY (default) or RENDER. Dispersion sections per string are ½×, 1× or 1.5×; sympathetic strings are 12, 24 or 36. Onset, pitch (within 0.5 cent) and level (within 1 dB) are the same at every tier (test). It is excluded from presets. |

## Other sections that apply

| Requirement | Status | Notes |
|---|---|---|
| §3.4 memory | met | The kit's memory check passes. |
| §3.5 deterministic identity, independent of block size | added | Before this phase the piano failed the kit. Two fresh renders differed, because the hammer pulse buffer was overwritten by the felt reference on a cache miss, and the dispersion and hammer caches were computed from whichever note asked first. Output also depended on block size: voices ended and stole by per-block peaks, the body tail ended at a block edge, and the sympathetic strings were opened per block. All are now sample-exact. |
| §15.1 stable variation | added | VARIATION, TIME VARIATION and every noise burst are seeded by `StableVariation` (the note's place in its phrase) with SERIAL NO, or by the new VAR note fx. They used to come from a per-key strike counter and one shared noise stream. |
| §15.2 seeking | deferred | The piano keeps no performance state, and a mid-passage start does not ring as if it had been played into. This needs the protocol's state-at-position (§14.3). |
| §16.2 degrading gracefully | deferred | QUALITY is set by the user. There is no automatic degradation under load. |
| §16.3 stability | added | A fractional TEMPER KEY indexed the temperament table out of range and produced NaN. Stepped params are now rounded. The soundboard colour filters are retuned in place on automation, not rebuilt. RESONANCE automation now takes effect (it used to wait for another body param to move). |
| §16.3 (found while rendering) DC | added | The hammer's net push left a DC offset circulating in every string, which at pp was most of the output's energy. A 10 Hz DC blocker now sits on what the strings give the bridge and the microphones. |
| §13.2 reports | added | `limited` for every voice stolen at VOICES (and the hard cut at 72), and for QUALITY SKETCH. Sent as protocol 0.6 `report` messages (`reports: true`), and `hello.performance` describes range, expression, polyphony and identity. |
| §17.1 automated checks | added | `test/kit.test.ts` runs `verifyInstrument` at the defaults, D2, SKETCH, RENDER, OLD IVORY, PREPARED FELT and MIDNIGHT UPRIGHT with VARIATION and TIME VARIATION. With the pedal down it runs the checks that do not wait for silence (the strings ring for their full T60). |
| Render budget, 1.5 ms with 8 voices | met | About 0.24 ms per block at PLAY, 0.19 ms at SKETCH and 0.28 ms at RENDER with the pedal down (M-series Mac). |
