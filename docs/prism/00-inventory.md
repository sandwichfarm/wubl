# prism: feature inventory against Serum

**prism** is wubl's wavetable synth. Its goal is Xfer Serum's functionality and workflow (Serum 1, the classic plugin), written from scratch as a wubl module. It uses its own name, colours and procedurally generated wavetables, and contains no Xfer content.

**Source.** Xfer ships the Serum 1 manual only inside the plugin, not on the web (support.xferrecords.com, article 32). Xfer's Serum 2 web manual has no control reference. So this list is compiled from working knowledge of Serum 1 and checked against the Serum 2 overview pages. It is not a transcription of the manual.

**Status key.**
- **built**: works the same way as in Serum.
- **adapted**: the same job, done differently; the reason follows.
- **gap**: not built; the reason follows. Gaps are tracked in the follow-up issue.

## Platform limits that shape the adaptations

- **Only parameters persist.** The shell saves parameter values and never calls a module's `getState`. So everything a patch holds (matrix, FX order, drawn LFO shapes, voicing) is a parameter. That gives undo, autosave and per-note locks for free.
- **At most 256 parameters** per module. prism uses all 256.
- **Events are only note on/off, param, note FX and panic.** There is no pitch bend, mod wheel or aftertouch, so these can't be mod sources.
- **Modules get the pointer, not the keyboard.** There are no text fields: no typed values, formula entry or preset naming.
- **No file access in a module frame,** so no wavetable or noise-sample import.
- **Render budget:** 1.5 ms per 512 frames, shared with every other module. Unison and polyphony caps come from a measured worst case.

## Oscillators A and B

| Feature | Status |
|---|---|
| Wavetable menu | **adapted**: 16 original tables, procedurally generated, 64 frames each and band-limited per octave. No import (no file access). |
| WT POS | **built**: crossfades between neighbouring frames. |
| OCT, SEM, FIN | **built** |
| CRS (continuous coarse pitch) | **adapted**: a mod destination, A/B PITCH (±24 st). |
| UNISON voices 1–16, DETUNE, BLEND | **built**; the cap is measured. |
| PHASE, RAND | **built**; RAND is seeded, so export equals playback. |
| PAN, LEVEL | **built** |
| Warp: OFF, SYNC, SYNC WIN, BEND+, BEND−, BEND±, PWM, ASYM+, ASYM−, ASYM±, FLIP, MIRROR, QUANTIZE | **built** |
| Warp: FM, AM, RM (from the other oscillator) | **built**: A takes B as modulator, and B takes A. |
| Warp: REMAP 1–4 (drawn curves), FM from noise or sub | **gap**: drawn curves don't fit the parameter budget. |
| Wavetable editor (draw, formula, FFT, import) | **gap**: no keyboard, no file access, no persistence beyond parameters. |
| 3D wavetable view | **built**: frames stacked in depth, current frame lit, warp applied to the drawn frame. |

## Sub and noise

| Feature | Status |
|---|---|
| SUB: shape (SINE, RND RECT, TRI, SAW, SQR, PULSE), OCT, PAN, LEVEL | **built** |
| SUB: DIRECT OUT (bypasses the filter) | **built** |
| NOISE: sample menu | **adapted**: generated noises (WHITE, PINK, BROWN, BLUE, DIGITAL, CRACKLE). No sample import. |
| NOISE: PITCH, PAN, LEVEL, key track | **built** |
| NOISE: one-shot samples | **gap**: no samples. |

## Filter

| Feature | Status |
|---|---|
| CUTOFF, RES, DRIVE, FAT/VAR, MIX, PAN, key track | **built** |
| Routing buttons A, B, N, S | **built** |
| Types (18): LP12, LP24, HP12, HP24, BP12, BP24, NOTCH, PEAK, LADDER, ACID, DIRTY, COMB+, COMB−, FLANGE, PHASER, FORMANT, RING MOD, S&H | **built**: one of each Serum family (normal, multi, flanges, misc). |
| Serum's 75-plus type list (MG/multi combos, French/German LP, EQ types, diffusor…) | **gap**: the families are covered, not every variant. |

## Envelopes

| Feature | Status |
|---|---|
| ENV 1–3: ATTACK, HOLD, DECAY, SUSTAIN, RELEASE | **built** |
| Curves on attack, decay and release | **built** (one curve knob per stage). |
| ENV 1 drives the amp | **built** |
| Drag the envelope's nodes in its graph | **built** |

## LFOs

| Feature | Status |
|---|---|
| LFO 1–4 with shapes | **built**: SINE, TRI, SAW UP, SAW DN, SQUARE, S&H, SMOOTH RANDOM, and DRAW. |
| Drawing your own shape | **adapted**: DRAW has 8 draggable nodes joined by lines and rounded by SMOOTH. Serum's free points with per-segment curves don't fit the parameter budget. |
| Modes TRIG, ENV (one-shot), OFF (free) | **built**: OFF is one running cycle every note joins; PANIC (sent before every export) resets it, so exports are deterministic. |
| RATE in Hz or BPM-synced (bars and notes, triplet and dotted) | **built** |
| RISE, DELAY, SMOOTH, start PHASE | **built** |
| Grid snapping while drawing | **adapted**: nodes snap to 1/8 on Y with SHIFT. |

## Modulation

| Feature | Status |
|---|---|
| Drag a source (ENV, LFO, MACRO, VELO, NOTE…) onto a knob to assign it | **built** |
| Drag the knob's modulation ring to set the amount; right-click to list and remove its modulators | **built** |
| Matrix: SOURCE, AMOUNT, DESTINATION, TYPE (uni/bi) | **built**: 12 slots. |
| Matrix: 32 slots, AUX SOURCE, CURVE, OUTPUT | **adapted**: 12 slots, with no aux, curve or output column (parameter budget). |
| Sources: ENV 1–3, LFO 1–4, VELO, NOTE, MACRO 1–4, NOTE RAND 1–2 | **built** |
| VELO and NOTE curve editors (reshaping the source before the matrix) | **gap**: no curve parameters left; VELO and NOTE act linearly. |
| Per-slot curves on a modulation | **gap**: as above. |
| Sources: mod wheel, aftertouch, pitch bend | **gap**: the shell sends no such events. |
| Destinations | **built**: 42, covering oscillators, sub, noise, filter, LFO rates, master and the main FX controls. |
| Macros 1–4 | **built** |

## Voicing and global

| Feature | Status |
|---|---|
| POLY count, MONO, LEGATO | **built** |
| PORTAMENTO time | **built** |
| Portamento ALWAYS vs legato-only switch | **adapted**: set by the voicing mode (POLY and MONO always glide, LEGATO glides between overlapping notes). No separate switch, because the parameter budget is spent. |
| Unison mode (LINEAR, SUPER, EXP, RANDOM) and WIDTH | **built** |
| Unison RANGE, STACK (octave/fifth stacking) and WT POS spread per unison voice | **gap**: parameter budget. DETUNE sets the range. |
| Portamento CURVE and SCALED (time by interval) | **gap**: parameter budget; the glide is linear in pitch. |
| Master tune, mono/stereo switches, MPE | **gap**: parameter budget; MPE also needs events the shell doesn't send. |
| MASTER volume | **built** |
| Pitch bend range | **gap**: no pitch bend events. |
| Oversampling or quality | **adapted**: always band-limited by the table mips; no switch. |

## FX rack

All 10 modules are reorderable by drag; their order is stored as ten parameters.

| Module | Status |
|---|---|
| HYPER/DIMENSION | **built**: DETUNE, RATE, MIX. |
| DISTORTION | **built**: TUBE, SOFT, HARD, DIODE, LIN FOLD, SIN FOLD, DOWNSAMPLE, RECTIFY; DRIVE, MIX. Pre/post filter is a **gap**. |
| FLANGER | **built**: RATE, FEEDBACK, MIX. |
| PHASER | **built**: RATE, FREQ, FEEDBACK, MIX. |
| CHORUS | **built**: RATE, DEPTH, MIX. |
| DELAY | **built**: BPM-synced TIME, FEEDBACK, NORMAL/PING-PONG, MIX. |
| COMPRESSOR | **built**: THRESHOLD, RATIO, MIX, and a MULTIBAND mode. |
| EQ | **built**: low shelf, mid and high shelf gains. |
| FILTER | **built**: prism's filter types, CUTOFF, RES, MIX. |
| REVERB | **built**: SIZE, DAMP, WIDTH, MIX. |
| The finer controls of each module (separate L/R delay times, chorus feedback, reverb pre-delay…) | **gap**: parameter budget. |

## Interface

| Feature | Status |
|---|---|
| Header: preset browser (◀ name ▶, menu) and MASTER | **built**, with 16 factory presets; the name shows `*` once edited. Saving named presets is a **gap** (no keyboard); the studio saves the patch with the project. |
| Tabs OSC, FX, MATRIX, GLOBAL | **built** |
| OSC tab: SUB and NOISE on the left; OSC A and B in the middle; FILTER on the right; a strip of ENV/LFO/VELO/NOTE/RAND tabs below, with VOICING; MACROS and a keyboard showing held notes along the bottom | **built** |
| Playing the on-screen keyboard | **gap**: a module can't send notes to the shell (the studio's keys and keyboard play it). |
| Value tooltips while dragging, double-click to reset, scroll to nudge, SHIFT for fine | **built** |
| Typing a value (double-click in Serum opens a text box) | **gap**: no keyboard. |
| Resizable interface | **built** by the studio's module window. |
