# Production modules

Issue #46, stacked on [mix-tools.md](mix-tools.md) (#45, which added declared latency): seven bundled effects for
standard mixing and mastering, so neither the musician nor the agent has to write them. Each is an ordinary module in
`devices/<id>/` and is in BROWSER › EFFECTS. The studio's agent is told to use them before writing its own
(`apps/studio/src/agent/prompt.ts`).

| Module | What it is | Params | Latency |
|---|---|---|---|
| fx-eq | 8-band parametric and dynamic EQ, with a curve | LOW CUT / HIGH CUT `lc_/hc_` `on f q`; low shelf `ls_`, bells `p1_`–`p4_`, high shelf `hs_` with `f g q dyn thr`; OUT, MIX | 0 |
| fx-comp | compressor, single-band or 3-band | THRESH RATIO KNEE ATTACK RELEASE MAKEUP AUTO MIX LINK, MODE SINGLE / MULTI, X LOW, X HIGH, per-band LOW / MID / HIGH threshold offsets | 0 |
| fx-saturate | 4× oversampled saturation | TYPE TAPE / CONSOLE / TUBE, DRIVE 0–12 dB, TONE, OUT, MIX | 21 frames (0.44 ms) |
| fx-transient | transient shaper | ATTACK ±100 %, SUSTAIN ±100 %, OUT, MIX | 0 |
| fx-imager | stereo width with a mono low end | WIDTH 0–200 %, MONO BELOW 0–500 Hz, BAL, OUT, MIX | 0 |
| fx-convolve | convolution reverb on synthetic IRs | ROOM ROOM / HALL / PLATE, DECAY 0.2–6 s, DAMPING, PREDELAY 0–100 ms, WIDTH, MIX | 0 (see below) |
| fx-limit | true-peak limiter with loudness meter | INPUT −12…+24 dB, CEILING −12…0 dBTP (default −1), RELEASE, MIX | 112 frames (2.33 ms) |

Latency is declared in each definition, so the studio lines up every other path (mix-tools). MIX 0 on every one of
them is bit-exact dry; on the two with latency the dry signal is the input delayed by exactly the declared figure.

## fx-eq

![fx-eq surface](production-modules/fx-eq.png)

Eight biquads in series: a low cut (high-pass), a low shelf, four bells, a high shelf and a high cut (low-pass). The
cuts have ON, FREQ and Q. The shelves and bells have FREQ, GAIN ±24 dB and Q, plus DYN and THR: when the band's own
level goes over THR the band gets up to DYN dB more gain (±24 dB), so a bell can duck a harsh resonance only when it
rings, or a shelf can lift only when quiet. OUT trims, MIX blends.

The surface (560 × 280) draws the summed response with the exported `curveDb`, the same code path as the audio, and
one handle per band: drag for frequency and gain, wheel for Q, double-click to reset a gain or toggle a cut. While a
dynamic band is moving, its live curve is drawn dashed in orange. The header reads out the band under the pointer.
Above: low cut at 40 Hz, low shelf −3 dB, bells at 300 Hz −4 dB, 900 Hz +3 dB, 3.2 kHz −6 dB Q 4 (dynamic −6 dB over
−30 dB, hovered), high shelf +4 dB at 9 kHz, high cut at 16 kHz.

Measured: rendered gain against the drawn curve, 4 settings × 13 frequencies, max error 0.0000 dB.

## fx-comp

Feed-forward compressor with a soft knee, AUTO makeup and stereo LINK. MODE MULTI splits into three bands at X LOW /
X HIGH (Linkwitz–Riley, sums back flat) and compresses each with the same settings plus a per-band threshold offset.

Measured: a −8 dBFS sine, THRESH −20, RATIO 4 comes out at −16.988 dBFS (ideal −17, error 0.012 dB); in MULTI −16.70.
It has no surface: gain reduction is exported as meters for one later.

## fx-saturate

Three erf-based curves (TAPE odd harmonics, CONSOLE a gentler knee, TUBE asymmetric with even harmonics) run 4×
oversampled, with DRIVE 0–12 dB (output compensated, so DRIVE changes colour more than level), TONE (a ±9 dB high
shelf at 2.5 kHz), OUT and MIX. The dry path is delayed to match (integer delay plus a Thiran all-pass).
Declares 21 frames of latency; the measured group delay is 21.25 frames.

Measured: THD for TAPE rises with DRIVE from −34.6 dB to −15.0 dB.

## fx-transient

Level independent: a fast peak follower and two followers derived from it (one slow to rise, one slow to fall) tell
onsets from tails, so ATTACK and SUSTAIN (±100 %) act on how the signal moves, not on a threshold. Gain is clamped to
±18 dB.

Measured: ATTACK +100 lifts the onset by 15.7 dB while the sustain changes 0.00 dB.

## fx-imager

Mid/side WIDTH 0–200 %, MONO BELOW (a Linkwitz–Riley crossover on the side signal, so the lows go mono and the rest
keeps its width), BAL, OUT, MIX.

Measured: WIDTH 0 gives L === R exactly; WIDTH 100 is bit-exact.

## fx-convolve

Two uniformly partitioned FFT convolvers (256-frame head, 2048-frame tail) on impulse responses synthesised in the module (no third-party IRs): ROOM, HALL and PLATE
characters, DECAY sets RT60, DAMPING darkens the tail, PREDELAY, WIDTH, MIX (default 30 %). Changing ROOM, DECAY, DAMPING
or PREDELAY rebuilds the IR in slices and crossfades to it over 4096 frames. About 14 MB is preallocated.

It declares no latency: the convolver's 256-frame delay is taken out of the predelay, so the shortest predelay is
5.3 ms. The dry path is not delayed.

Measured: DECAY set against T30 measured from the IR: 0.5 → 0.503 s, 1.0 → 1.004 s, 1.8 → 1.805 s, 3.0 → 2.999 s,
6.0 → 6.006 s.

## fx-limit

![fx-limit surface, driven 18 dB hot](production-modules/fx-limit.png)

Lookahead limiter: 2 ms fixed lookahead, peak detection on an 8× oversampled signal (4× let peaks through on noise),
INPUT gain, CEILING in dBTP, RELEASE, MIX. Declares 112 frames of latency. The surface (480 × 240) has IN and OUT peak
meters with the ceiling marked, a gain-reduction meter with its recent maximum, and BS.1770 loudness: momentary,
short-term and integrated LUFS (click to restart integrated). Above: a loud keys loop with INPUT +18 dB, about 5 dB
of gain reduction, OUT under −1 dBTP.

Measured: true peak of the output with an independent 8× meter is the ceiling −0.05 dB at −1, −0.1, −6 and −3 dBTP.

## Tests

- `devices/<id>/test/conformance.test.ts` for each module, and `apps/studio/test/production-modules-a.test.ts` /
  `-b.test.ts` for the measurements above, through the workbench (`apps/studio/test/bench-definition.ts`).
- `apps/studio/src/bench/suite.ts`: the DRY check offsets by the declared latency.
- `tests/e2e/production-modules.mjs` (headless): all seven on one track after keys, streaming with no underruns,
  the EQ surface with the settings above, the limiter driven hot (GR, OUT under the ceiling, integrated LUFS), and
  BENCH › TEST on each from the BENCH pane. `WUBL_SHOTS=1` writes the pictures here.

![BENCH › TEST on fx-limit](production-modules/bench-fx-limit.png)

Workbench CPU, ms per 512-frame block: eq 0.046, comp 0.126, saturate 0.396, transient 0.015, imager 0.009,
convolve 0.28, limit 0.23 (budget 1.5 per module).

## Not in this change

- Nobody has listened to any of them. Every claim here is a measurement.
- fx-comp has no surface; its gain reduction is exported but not drawn.
- fx-convolve gets WARN from the workbench: the stability check reads a 6 s tail as possible self-oscillation. It is
  the reverb's tail, not ringing, but the check was not changed.
- The SDK's `Oversampler(4, 23).latency` reports 22 frames; the measured group delay is 21.25. fx-saturate declares
  21 on its own. The SDK rounding was left as it is.
- fx-saturate's DRIVE stops at 12 dB.
- fx-eq has 8 fixed bands (no adding or changing band types), no linear-phase mode, no spectrum analyser behind the
  curve, and no sidechain for the dynamic bands.
- fx-limit's lookahead is fixed at 2 ms; there is no dither or output format.
- fx-convolve does not load user IRs.
- The chain cards in CHAIN get cramped with eight modules on a track (labels overlap); that is the studio's card
  layout, not these modules.
