# prism

![prism's OSC page, playing a chord](../screenshots/prism-osc.png)

**prism** is wubl's wavetable synth. It aims at Xfer Serum's functionality and its way of working: two wavetable oscillators with unison and warp, sub and noise, one multi-type filter, envelopes and LFOs you drag onto any knob, a mod matrix, and a reorderable FX rack.

It is written from scratch. It has its own name and colours, and its wavetables are generated in code. It contains no Xfer material.

What prism covers, and what it doesn't, is listed feature by feature in **[00-inventory.md](00-inventory.md)**, with the reason for each gap.

**Nobody has listened to it yet.** The tables, filters, FX and presets are tuned by reading and checked by tests, not by ear.

## Using it

Open it with **⧉** on its chain card (or FIND → "Open prism in a window"). The window opens scaled to fit the screen; drag its corner to resize it. It has four tabs: **OSC**, **FX**, **MATRIX** and **GLOBAL**.

**Modulation works as in Serum.**
- Every source has a **⊕** handle: the ENV, LFO, VELO, NOTE and RAND tabs, and each MACRO. Drag a handle onto a knob to fill a slot in the matrix.
- A coloured ring then shows the modulation on the knob: orange for envelopes, green for LFOs, blue for macros, white for the rest.
- Drag the ring (or ALT-drag the knob) to set the amount of the modulator picked in the tabs.
- Right-click a knob to list its modulators and remove them.

**Editing.**
- **Envelopes:** drag the nodes for times and sustain, and the small dots on a segment for its curve.
- **LFOs:** set SHAPE to DRAW, then drag the 8 nodes (SHIFT snaps).
- **FX:** drag a module's header onto another module to move it in the chain.

![The mod matrix after dragging sources onto knobs](../screenshots/prism-matrix.png)

![The FX rack, reordered](../screenshots/prism-fx.png)

## How it works

```
per voice:  OSC A (≤16 unison) ┐                     ┌─ routed A/B/N/S ─ FILTER ─┐
            OSC B (≤16 unison) ├─ warp, level, pan ──┤                           ├─ × ENV 1 ─→ main bus
            NOISE, SUB ────────┘                     └─ not routed ──────────────┘
            SUB with DIRECT OUT ─────────────────────────────────── × ENV 1 ─→ direct bus
after:      main bus ─ FX rack (10 modules, any order) ─┐
            direct bus ─────────────────────────────────┴─ MASTER ─ soft ceiling ─ out
```

**The patch is all parameters.** The shell saves only parameter values, so the matrix, FX order, drawn LFO nodes and voicing are all parameters too: 256 of them, the protocol's limit. A test checks the count. In return, undo, autosave and per-note parameter locks cover the whole patch.

**Wavetables** (`src/tables.ts`).
- There are 16 tables of 64 frames, each made procedurally: additive spectra, or a cycle sampled and run through an FFT.
- Each frame is stored as a harmonic spectrum. A band-limited cycle per octave (a "mip") is made from it on first use and then cached.
- WT POS crossfades between neighbouring frames, and a note reads the mip with the most harmonics that stay below Nyquist.
- A table builds in at most about 8 ms and a mip in about 0.04 ms. In the studio, prism builds all 16 tables in idle moments after it starts, so picking one later (a preset, the menu) is a cache hit, not work inside a render.
- A test plays note 100 on a saw frame and finds every non-harmonic bin below −60 dB.

**Warps.**
- The smooth phase warps (BEND, ASYM, MIRROR) are read from a 129-point map, rebuilt only when the warp or its amount changes.
- SYNC, PWM, FLIP and QUANTIZE are computed directly.
- FM, AM and RM take the other oscillator's unison sum: B hears A in step, and A hears B one sample late.

**Modulation** runs at control rate, every 32 samples per voice.
- Sources are 3 envelopes, 4 LFOs, velocity, note, 4 macros and 2 per-note randoms.
- Each matrix slot adds amount × source (or × (2·source − 1) when BI) to the destination's 0..1 travel.
- Levels and pans ramp across each tick, and ENV 1 (the amp) runs per sample.
- FX and MASTER destinations follow the most recent note, as Serum's do.
- After the last note the FX keep running until their output has been silent for half a second, so long delay and reverb tails finish.

**Determinism.** All randomness (unison phases, RAND, S&H, noise) comes from seeded generators. An LFO in OFF (free) mode runs on prism's own clock, which PANIC resets; the studio sends PANIC before every export, so exporting twice gives the same bytes (the e2e checks this with a free LFO).

## Performance

Cost per 512-frame block, measured in Node on this machine (the protocol's guide is 1.5 ms):

| Patch | ms/block |
|---|---|
| INIT, one note | 0.20 |
| 8 notes, both oscillators with 1 unison voice, every section and FX on | 0.61 |
| 8 notes, 8 unison voices on both, every FX | 0.93 |
| 8 notes, 16 unison voices on both, every FX (256 oscillator voices) | 1.38–1.46 |
| the same with BEND+ warp | 1.59 |
| the same with A FM-ed by B | 1.80 |
| conformance flat out (16 unison, every section, ladder filter) | 1.57 |

So unison keeps Serum's 16 voices. Only the last three rows, with everything at maximum on 8 notes at once, go past the guide. Those patches also max out Serum's own CPU meter. The studio e2e plays 9-voice unison chords, then an LFO-modulated patch, with prism's window open, and gets no underruns.

## Tests

- `test/params.test.ts`: the patch fits the protocol, and every mod destination names a real parameter.
- `test/conformance.test.ts`: conformance at defaults, including the time budget, and with every section on.
- `test/behaviour.test.ts`:
  - flat-out conformance;
  - exact zeros before any note with every FX on;
  - PANIC clears delay and reverb tails within a block;
  - no aliasing;
  - WT POS, unison stereo, all 15 warps and all 18 filter types change the sound;
  - LP24 darkens;
  - every one of the 42 mod destinations moves the output;
  - ENV 2 opens the filter;
  - a 1/4 LFO runs at 2 Hz at 120 BPM;
  - POLY 1 versus chords, LEGATO versus MONO, portamento glides;
  - FX order matters, and each FX module changes the sound;
  - sub DIRECT bypasses the filter;
  - 16 notes of 16-voice unison stay under full scale.
- `test/presets.test.ts`: every factory preset uses real parameters within their ranges, plays, and stays bounded.
- `tests/e2e/prism.mjs` (headless studio):
  - it streams and sounds;
  - no underruns with the window open;
  - ⧉ on its chain card stays visible beside 22 pages and opens the window, which fits the screen;
  - the preset menu works, and a preset load is one undo step;
  - dragging a source onto a knob assigns it, and the ring drag sets the amount;
  - DRAW nodes, envelope nodes and a MACRO ⊕ drag, and right-click → remove;
  - dragging an FX header reorders the rack;
  - the matrix menus work;
  - no underruns with an LFO-modulated preset playing and its views moving;
  - exporting twice with a free LFO gives identical, non-silent files;
  - SPACE still reaches the studio afterwards.
