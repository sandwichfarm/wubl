# fx-squash

![fx-squash's surface in the studio](screenshots/fx-squash.png)

**fx-squash** is a three-band upward and downward compressor: the "squash it flat, then turn it up" effect electronic producers put on basses, leads, vocals and whole buses. It is wubl's own module, written from scratch, with its own name, sound and surface.

## Why this one

We looked for the plugins electronic producers actually reach for. There is no formal usage survey; the best evidence is editorial roundups and community lists. Two names come up again and again: **Serum** (Xfer), the default wavetable synth, and **OTT** (also Xfer), a free three-band upward/downward compressor that started as a preset of Ableton Live's Multiband Dynamics. OTT is the one that ends up on almost everything, it is one small, well-defined process, and it is exactly the kind of effect a wubl module does well: render ahead, sample-accurate, no live-latency concern. So fx-squash does that job.

What the research established about this kind of processor:

- It splits the sound into **low, mid and high** bands. The well-known Ableton preset puts the crossovers at about **88 Hz** (so the low band is just the sub) and **2.5 kHz**.
- In each band it compresses **both ways at once**: loud parts down (*downward*), quiet parts up (*upward*). One control sets each side's strength; at 0 % upward it only turns loud parts down, and the reverse.
- **Depth** blends the processed signal with the dry one (producers often run it well below 100 %), and **Time** scales attack and release together: fast is tight, slow lets transients through.
- The factory setting is aggressive on purpose; it brings up room, tails and noise along with the note.

We could not find published threshold, ratio or timing values for the Ableton preset, so fx-squash's are our own tuning, chosen by ear and checked by the tests below.

Sources: [EDMProd on OTT](https://www.edmprod.com/ott-plugin/), [MusicRadar: what is OTT compression](https://www.musicradar.com/music-tech/plugins/its-loud-in-your-face-and-got-more-punch-than-a-kangaroo-at-boxing-practice-what-is-ott-compression-and-how-do-you-use-it), [SampleFocus OTT guide](https://blog.samplefocus.com/blog/ott-compression-guide-what-it-is-and-how-to-use-multiband-compression), [Mixelite on OTT](https://mixelite.com/blog/ott-compression/), [Sound On Sound on Multiband Dynamics](https://www.soundonsound.com/techniques/multiband-dynamics-plug), [KVR: OTT](https://www.kvraudio.com/product/ott-by-xfer-records), [WeRaveYou: plugins producers use in 2026](https://weraveyou.com/2026/04/10-plugins-producers-actually-use-2026/), [Splice: top plugins 2024](https://splice.com/blog/top-plugins-2024/).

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

**The surface** shows the three bands live: the band's level (grey), its threshold (dashed), and what the compressors are doing right now, white rising for UP and orange falling for DOWN. Drag a band up or down to set its gain, drag a bar along the bottom sideways, double-click either to reset it.

## Tests

- `devices/fx-squash/test/conformance.test.ts`: conformance (also flat out), DEPTH 0 is bit-exact passthrough, the bands sum back flat, 34 dB of input range comes out as less than 8, UP alone lifts quiet and leaves loud, DOWN alone narrows from the top, the noise floor is left alone, HIGH moves only the high band, the output never passes full scale, TIME slows the response, and the gain curve itself.
- `tests/e2e/squash.mjs` (headless): in the built studio after an instrument, it streams with no underruns while its surface is drawn, lifts soft playing by more than 6 dB, stays under full scale, and writes the screenshots in `docs/screenshots/`.
