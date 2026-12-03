# OP-1 engines and effects: inventory

Step 1 of the OP-1 modules work. **Status: the 23 buildable items are built** as `devices/op1-<id>` (screenshots in [screenshots/](screenshots/), mockups in [mockups/](mockups/)). **vocoder is built too**: protocol 0.3 added the sidechain input it needed (issue #5). Sampler and drum sampler are still blocked. Source: Teenage Engineering's OP-1 field guide v1.7.0 (web and PDF) and the original OP-1 guide's reference chapter; firmware history from the Field changelog and the op1hacks archive.
The guides give each encoder's **label**, not its behaviour, so "what it does" is read from the labels and screenshots. Screens are described from the Field 1.7.0 PDF.

**Encoders → wubl.** OP-1 blue / green / white / orange (on the Field: blue / ochre / gray / orange) map to wubl's Q W E R, which are already blue / green / white / orange.
**Module structure.** Every OP-1 sound is four pages: T1 engine (the only engine-specific page), T2 envelope, T3 FX, T4 LFO. In wubl a module would be T1 plus an ENV page (and PLAY: mode / portamento / bend). FX and LFO are separate concerns (wubl chains effects as modules of their own).

**Fit** key: ✅ fits wubl today · ⚠️ fits with a stated workaround · ⛔ needs a protocol or shell change first.

## Synth engines

| Engine | On | Sound | Q blue | W green | E white | R orange | Screen | Fit |
|---|---|---|---|---|---|---|---|---|
| **cluster** | both | Stacked cluster of up to 6 detuned oscillators | waves (0–6) | wave env | spread | unitor | Four dials over four coloured wave lines that bulge and ripple | ✅ |
| **digital** | both | Raw digital waveshaping, octave + ring mod | wave shaper | octave | detune / ring mod | digitalness | Node-and-line graph; dots move per param | ✅ |
| **dimension** | Field | Wave-select osc, stereo modulation, resonant filter | waveform | modulation | cutoff | resonance | Wave list, XY stereo scope, red resonance peak | ✅ |
| **dna** | both | Noise synthesis seeded from a CPU-ID-like table | filter | wave number | wave modifier | noise | Grid of hex-digit tiles in a chain, level bar | ✅ |
| **dr wave** | both | Frequency-domain 8-bit wave + chorus | wave type/length | filter | phase | chorus | Single wave trace, value pop-up | ✅ |
| **dsynth** | both | Dual-osc synth, env per osc, cross mod, filter | env crossfade | osc1 wave | osc1 env | cross mod | Analog panel: knobs, sliders, mini scope, mode dial. ⇧ = osc2 + cutoff | ✅ (⇧ page → 2nd wubl page) |
| **fm** | both | Four-operator FM, selectable topology | FM amount | frequency | topology | detune | Isometric wireframe cubes, one per operator | ✅ |
| **phase** | both | Phase distortion | phase shift | distortion | phase filter | tilt | Distorted sine with dots; burst of red cycles | ✅ |
| **pulse** | both | Dual pulse-train oscillator | filter | amplitude | second pulse | modulation | Pulse bars with handles, filter circles | ✅ |
| **string** | both | Waveguide (plucked/struck) string model | tension | decay | detune | impulse | 3-D waterfall of string lines | ✅ |
| **voltage** | both | "Electric" multi-osc with ground-noise | modulation | ground noise | phase filter | detune | Electrodes, noisy wire, voltmeter needle | ✅ |
| **sampler** | both | Chromatic stereo sampler with loop region | start | loop in | loop out | end | Stereo waveform with four coloured markers | ⛔ needs sample data in the module (no network; `getState` not saved yet) |
| **vocoder** | Field 1.4.2 | Vocoder modulated by an input | waveform | formant | bands | mix | Two head profiles with sound arcs | ✅ built: sidechain (protocol 0.3) from a track or the live input |
| **amp** | Field 1.6.0 | Amp model on live input (+ tuner) | volume | compressor | tone | overdrive | Guitar combo amp with four knobs | ⚠️ as an **effect** (wubl has no live input) |

## Drum engines

| Engine | On | Sound | Q blue | W green | E white | R orange | Screen | Fit |
|---|---|---|---|---|---|---|---|---|
| **dbox** | both | Synth drum kit: every key a different dsynth-style drum | pitch | waveform | envelope | cross mod | dsynth-style panel + mini keyboard. ⇧ = osc2 / filter | ✅ (wubl `voices`) |
| **drum sampler** | both | 24 sample slices across the keys | pitch | in point | out point | play mode | Per-key waveform with in/out markers | ⛔ same as sampler |

## Effects

| FX | On | Sound | Q blue | W green | E white | R orange | Screen | Fit |
|---|---|---|---|---|---|---|---|---|
| **delay** | both | Solid-state delay | range | speed | feedback | level (mix) | Concentric echo rings, red centre dot | ✅ |
| **grid** | both | 3-D feedback plate / grid echo | x size | y size | z feedback | mix | Isometric box with X/Y/Z arrows | ✅ |
| **spring** | both | Spring reverb | tone | turns | damping | mix | Two coiled springs, L and R | ✅ |
| **mother** | Field | Reverb | distance | gate | color | mix | Corridor in perspective with figures | ✅ |
| **terminal** | Field 1.5.0 | Bit crusher | rate | bits | model | mix | Retro computer terminal | ✅ |
| **cwo** | both | Pitch-shifting / rhythmic delay | frequency | delay | feedback | sideband | Wireframe cow with a gauge | ⚠️ no mix knob: add MIX on page 2 (wubl: MIX = 0 must pass input) |
| **nitro** | both | Dual resonant "turbo" filter | frequency | freq follow | resonance | frequency | Car dashboard: gauges, gear stick | ⚠️ same |
| **phone** | both | Hacked telephone / GSM degrade | tone | gsm | baud | telemetry | Field telephone with handset | ⚠️ same |
| **punch** | both | Hard-hitting lowpass / compressor | frequency | punch | rounds | power | Boxer with red gloves | ⚠️ same |
| **fazer** | Field 1.7 (easter egg) | Phaser | frequency | feedback | speed | depth | Glitch text | ⚠️ same |

## Out of scope unless asked
- **Shared T2 envelope / play mode**: built into each synth module as its own pages, not as separate modules.
- **T4 LFOs**: element, midi, random, tremolo, value, velocity (+ crank, bend on the original). These modulate *other* parameters; wubl has no cross-module modulation yet.
- **Mixer EQ, master drive, tape and tape tricks**: shell features, not modules.

## Counts
14 synth engines, 2 drum engines, 10 effects = **26**.
- **Buildable now: 23.** 11 synths, dbox, 10 effects (5 need an added MIX page), and amp as an effect.
- **Blocked: 3** at first (sampler, drum sampler, vocoder), each needing a protocol or shell change. The vocoder is now built: protocol 0.3 sidechains (issue #5). Sampler and drum sampler remain (issue #4).

## How the modules are built
- `packages/op1`: `defineSynth` (the engine's T1 page, a SHIFT page for dsynth, and the shared **ENV** page (attack, decay, sustain, release) and **PLAY** page (poly, mono, legato, unison; portamento; volume), with 6 voices) and `defineFx` (it owns the dry/wet blend, so MIX 0 is bit-exact dry; effects whose OP-1 page has no mix get MIX on page 2). `op1Surface` draws the screen at up to 30 fps, only while it is on screen.
- Every module has conformance and behaviour tests (`pnpm vitest run devices/op1-*`). `node tests/e2e/op1.mjs` plays each one in the built studio headless and writes the screenshots.
- The guide gives encoder **labels**. What each knob does to the sound is inferred, and each `device.ts` says so in its header.
