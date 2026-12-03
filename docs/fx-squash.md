# fx-squash

![fx-squash's surface in the studio](screenshots/fx-squash.png)

![fx-squash in its own window](screenshots/fx-squash-window.png)

**fx-squash** is a three-band upward and downward compressor: the "squash it flat, then turn it up" effect electronic producers put on basses, leads, vocals and whole buses. It is wubl's own module, written from scratch, with its own name, sound and surface.

## Why this one

We looked for the plugins electronic producers actually reach for. There is no formal usage survey, only editorial roundups and community lists, so we read the sources rather than trusting search summaries:

- **Serum** (Xfer) leads the synth lists: "the default wavetable synthesizer in electronic music for close to a decade", and it "sits in nearly every electronic producer's template" ([WeRaveYou, 2026](https://weraveyou.com/2026/04/10-plugins-producers-actually-use-2026/); also first in [Splice's 2024 list](https://splice.com/blog/top-plugins-2024/)).
- **OTT** (Xfer, free) is the effect: "synonymous with modern electronic music" ([EDMProd](https://www.edmprod.com/ott-plugin/)). It began as a Live 8 preset for Ableton's Multiband Dynamics, designed by Claes Johansson, that "made its way into thousands of tracks", and Xfer released a standalone emulation in 2012 ([MusicRadar](https://www.musicradar.com/music-tech/plugins/its-loud-in-your-face-and-got-more-punch-than-a-kangaroo-at-boxing-practice-what-is-ott-compression-and-how-do-you-use-it)).

We picked the OTT job over Serum because it is one small, well-defined process that ends up on almost everything, and it is exactly what a wubl module does well: render ahead, sample-accurate, no live-latency concern. A Serum-class wavetable synth is a much bigger build and a good next candidate.

What the sources establish about this kind of processor:

- It splits the sound into **low, mid and high** bands, with crossovers at **88.3 Hz** (so the low band is just the sub) and **2.5 kHz**; in OTT they are fixed (EDMProd, MusicRadar).
- In each band it compresses **both ways at once**: loud parts down (*downward*), quiet parts up (*upward*). EDMProd reads the preset as near-infinite downward ratios ("Infinity:1" on the highs, "1:66.7" on mids and lows) and 4:1 upward, with a few dB of input gain and +5.7 to +10.3 dB of output gain per band.
- **Depth** blends the processed signal with the dry one, and **Time** scales attack and release together ([SampleFocus](https://blog.samplefocus.com/blog/ott-compression-guide-what-it-is-and-how-to-use-multiband-compression), [Mixelite](https://mixelite.com/blog/ott-compression/)).
- The factory setting is aggressive on purpose; it brings up room, tails and noise along with the note.

fx-squash follows that shape (30:1 down, 4:1 up, crossovers at 90 Hz and 2.5 kHz by default, but adjustable) with its own thresholds, timing and makeup. **Those values are a first tuning: they are checked by the tests below, but nobody has listened to the module yet.**

## How it works

```
in ─ IN gain ─ split (LR4 @ X LOW, X HIGH) ─┬─ LOW  ─ detector ─ up/down gain ─ makeup ─ LOW gain ─┐
                                            ├─ MID  ─ detector ─ up/down gain ─ makeup ─ MID gain ─┼─ sum ─ OUT ─┐
                                            └─ HIGH ─ detector ─ up/down gain ─ makeup ─ HIGH gain ┘             │
in ──────────────────────────────────── dry (phase-matched) ─────────────────── DEPTH blend ─ ceiling ─ out
```

- **Split:** Linkwitz-Riley 24 dB/oct crossovers. The low band also goes through the upper crossover's allpass, so the three bands sum back flat (tested within ±0.25 dB from 40 Hz to 14 kHz).
- **Detector:** per band, stereo-linked power with per-band attack and release (low 45/280 ms, mid 22/260 ms, high 12/140 ms at TIME 50 %; TIME scales them from ×¼ to ×4).
- **Gain:** one threshold per band (−34, −36, −32 dB) shared by both directions, with a 6 dB soft knee. Above it, 30:1 down; below it, 4:1 up, capped at +30 dB and faded out below −78 dB so the noise floor isn't dragged up. Makeup (17, 19, 15 dB) scales with DOWN, so with UP and DOWN at 0 the module is level-neutral. The curve is evaluated every 16 samples and ramped between.
- **Blend:** DEPTH 0 is the input, untouched. Above that, the dry part is the split summed back unprocessed, which has the same phase as the wet part, so a partial DEPTH doesn't comb at the crossovers.
- **Ceiling:** linear to 0.8, then a soft shoulder that never passes full scale.

Cost: about 0.034 ms per 512-frame block in Node (the budget is 1.5 ms).

## Controls

| Page | Q (blue) | W (green) | E (white) | R (orange) |
|---|---|---|---|---|
| SQUASH | DEPTH 50 % | TIME 50 % | UP 100 % | DOWN 100 % |
| BANDS | LOW 0 dB | MID 0 dB | HIGH 0 dB | OUT 0 dB |
| SPLIT | IN 0 dB | X LOW 90 Hz | X HIGH 2.5 kHz | |

**The surface** is plain HTML in the module's own frame: three band faders, four SVG knobs, three preset buttons and an output meter. Each fader shows the band's level (grey), its threshold (dashed), its gain (pink), and what the compressors are doing now: white rising is UP, orange falling is DOWN. Drag a fader or a knob up and down, or scroll a knob; double-click either to reset it. LIGHT, MEDIUM and HEAVY set DEPTH, TIME, UP and DOWN together, and light up when those values are in force. Every control goes through the studio, so the encoders and PARAMS follow it. Open it in its own window with ⧉ on its chain card (drag the title bar to move it, the corner to resize, × to close), or press UI on the card to show it inside the chain in place of the encoders. The controls take the pointer but not the keyboard: the studio keeps the keyboard, so SPACE and the note keys still work after you click in the module.

## Tests

- `devices/fx-squash/test/conformance.test.ts`: conformance (also flat out), DEPTH 0 is bit-exact passthrough, the bands sum back flat, 34 dB of input range comes out as less than 8, UP alone lifts quiet and leaves loud, DOWN alone narrows from the top, the noise floor is left alone, HIGH moves only the high band, the output never passes full scale, TIME slows the response, and the gain curve itself.
- `devices/fx-squash/test/onsets.test.ts`: real `drums` and `keys` through it at the defaults, at full DEPTH and at the fastest TIME. At rest each band sits at full makeup, so hits overshoot until the attack catches them: under 1 % of samples reach the ceiling (measured 0.13–0.33 %), and never for more than 5 ms (measured up to 1.8 ms).
- `tests/e2e/squash.mjs` (headless): in the built studio after an instrument, it streams with no underruns while its surface is drawn, lifts soft playing by more than 6 dB, stays under full scale, is HTML whose real controls take the pointer (knob and fader drags set their params, double-click resets, a preset button sets four params and lights up), leaves the keyboard with the studio (SPACE still works after a click in the module), shows in its chain card (UI) and in its own window (⧉), whose title bar moves it, corner resizes it and × closes it, with the controls still working inside, and writes the screenshots in `docs/screenshots/`.
