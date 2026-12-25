# Module workbench

## Write and audition one HTML file

1. Select the destination track and open **BENCH › + FLOW**. Edit the included SINE instrument or paste a
   complete [FLOW](https://flow.wubl.one/) document. It works offline without a compiler or dependencies.
2. Press **AUDITION** to hear a one-second preview. Studio sends a note to an instrument or a sine to an
   effect. The preview runs in quarantine and leaves the song untouched. **SAVE HTML** downloads the draft.
3. Use **ADD TO TRACK** to run the admission checks and place the module. An instrument replaces the one on
   that track. An effect joins the chain. Save the project as a `.wubl.zip` to take the module with the song.
4. Open **SOURCE** to edit it again. **A/B** plays the original, then the draft at matched loudness.
   **APPLY** makes a new local version for every instance in the song. Undo restores the previous version.

The document has a title, an optional template for controls and a single
`<script type="application/flow">` block. Use `window.flow.define` with the `wubl.audio/1` profile.
Studio supplies the controls declared in `params` and `pages`. The restricted processor can exchange signals
and process stereo samples. It has no DOM, network, storage or global `wubl` SDK.

For agents, send `create_module` a name, `format: "flow"`, the complete file in `code` and an optional track.
The [SINE example](../apps/studio/src/agent/flow-instrument.ts) is also in the tool description. The draft
tools below accept the same `format` and `code`. Omitting `format` on creation keeps the older JavaScript SDK.

## Fork a historical module

Open **SOURCE › FORK AS FLOW** and paste a complete rewrite. Keep the role, parameter IDs, ranges, defaults,
note effects, sample and sidechain support. **FORK** asks for approval to save a separate local document.
Every track still uses the original. Compare the sound with **A/B**, then use **SWITCH THIS SLOT** to review
the comparison and approve a change to that instance. Studio preserves its ID, parameter values, automation
and MIDI mappings. It refuses incompatible controls and opaque processor state that needs a migration.
Undo restores the original. Neither step publishes anything.

Agents can read the original with `get_module_source`. Use `patch_module` with `fork: true`, `format: "flow"`
and the complete `code`. After comparing the result, pass only `track`, `chain` and the new local ID in
`adopt_fork` to `patch_module`. The musician confirms each decision in Studio. Signed source always needs a
fork. When the editable source is unavailable, ask the author for it before offering a rewrite.

## Workbench tools

| Tool | What it does |
|---|---|
| `get_module_source` | Exact FLOW HTML or historical Workbench JavaScript, the format, whether edits require a fork and the available history. Use `version` for an earlier revision or `from_line` and `to_line` for an excerpt. |
| `patch_module` | Exact `old_text → new_text` edits (each must occur once) or a whole new `code`. The result is quarantined like `create_module`, kept as a new version with a `note`, and swapped in for the old version on every track (or `only_here`). The instance keeps its id, so params, automation and MIDI maps stay. It is then tested and compared with the version before (`changed: ["dc: fail → pass", …]`). One undo step. |
| `test_module` | The automatic checks below, on any module (written, bundled, loaded) or on draft `code` not installed yet. `checks` picks a subset, `params` tests other settings, `expect` asserts response bands (`[{ hz: [20, 200], max_db: -12 }]`). |
| `profile_module` | ms per 512-frame block idle, with 1/4/16 notes (or silence/noise/the silence after it), cost per voice, params whose extremes change the cost, and what to do. |
| `compare_modules` | A/B at **matched loudness**: two versions of a written module (`version`, `version_b`), a draft against the installed one (`code`), or two different modules (`module_b`, or `track_b`/`chain_b`). The same material goes through both (a chord and a run, or a beat into effects), B is gain-matched to A by integrated loudness (LUFS, DC taken out), and the result gives the offset taken out, B − A per band (sub to air), crest and width changes, and a null test. `attach: ["audio"]` returns A then B. |
| `analyse_module` | One scenario up close: a note or chord, or a sine/noise/impulse/sweep into an effect. Level, DC, stereo, pitch and cents, harmonics 1–8 and THD, stray components, attack/release, response, latency, decay. `attach` returns spectrum, response and waveform pictures. |

Tests run in **quarantine** under the same admission rules used for playback. Studio keeps the test instance
off the mixer. CPU figures use in-module render time when the device reports it.

## The checks

| Check | How | Fails when |
|---|---|---|
| silence | instruments: before the first note, 100 ms after `panic`, after release; effects: silent input | sound before a note or after panic (warn: a tail that never reaches zero; an effect that makes sound from silence) |
| dc | mean over a held note's sustain; effects: silence and a 220 Hz sine | \|mean\| > 0.01 (warn > 0.003) |
| clicks | curvature spikes at note-on/off, 24 overlapping notes (voice steals) and every param jumping to its extreme and back, compared with the sound's own sharpest edge; plus level steps that happen within ~7 ms (unsmoothed gains, cut-off voices) | any click outside param jumps, or more than two |
| aliasing | instruments: energy off the harmonic series at C6/C7, at defaults and with Hz params at max, against C4; effects: folded harmonics of bin-centred −1 dBFS sines at 2.5/6/11 kHz, at defaults and with drive-like params at max | > −30 dB and 10 dB over C4 (instruments); > −40 dB re the input tone (effects) |
| polyphony | instruments: the 12 notes of C5–B5 start 80 ms apart and are held; the fundamentals still sounding at the end count the voices (no note's harmonic lands on another's fundamental in one octave) | newer notes lost while older ones still play (warn); fewer than 4 voices (warn); mono modules are reported, not failed |
| tuning | A4 must be 440 Hz | > 25 cents (warn > 5); octave transposition is reported, not failed |
| response | effects: Welch H1 transfer from noise, latency by cross-correlation, coherence | silent, a peak over +12 dB (warn), or an `expect` band missed |
| dry | effects with a MIX param: MIX 0 must equal the input (after 0.3 s for a smoothed MIX) | off by more than 1e-5 |
| stability | every param at min and max, all min, all max, three random settings, driven hard | NaN/Infinity, peak > 4, output that keeps growing (warn: an effect that self-oscillates after its input stops) |
| level | a six-note chord at full velocity, or a −1 dBFS sine | > 4 (warn > 1) |
| cpu | in-module render time across every scenario, plus a loaded one | > 1.5 ms per 512 frames (warn > 0.75) |
| determinism | two fresh instances, same input | any sample differs |
| blocks | 4096- vs 333-frame render calls | any sample differs |

The thresholds were calibrated on modules with one planted flaw each (`tests/e2e/fixtures/modules.mjs`): each flaw
fails its own check, and the agent's example module, a smoothed low-pass and FUZZSAW once patched pass every check
(`apps/studio/test/bench.test.ts`). The click check found that the example module shown to agents set RES and LEVEL
without smoothing; it smooths them now.

## In the studio

The **BENCH** view of the right pane shows the last result: verdict, each check with its number and fix (and `was …`
after a patch), the response or spectrum, aliasing per note or tone, CPU per scenario, the profile and the analysis,
and the version list. TEST, PROFILE and ANALYSE act on the selected module. SOURCE shows a written module's code;
edit it and APPLY to make a new version (tested, ⌘Z undoes it), or FORK to keep it as a new module of its own
(`patch_module fork: true`), leaving the original in place. A/B PREV compares the version before with this one at
matched loudness and shows B − A per band.

`tests/e2e/flow-authoring.mjs` checks the HTML editor, previews, export, the two fork decisions, undo, agent
creation and a project reopened in a fresh browser profile. `tests/e2e/workbench.mjs` checks historical
JavaScript. The agent writes FUZZSAW (naive saw, DC, no release,
unsmoothed LEVEL, always stealing voice 1), tests it, reads it, patches it with seven edits, and the new version passes; then a person tests a
bundled effect and edits FUZZSAW by hand.

## DSP SDK for JavaScript modules

Bundled modules use `@wubl/device`. Historical JavaScript modules use the global `wubl` in their SDK wrapper.
These blocks allocate when built. `packages/device/test/dsp-more.test.ts` checks each
against a known answer.

| Block | What it is | Checked by |
|---|---|---|
| `Biquad` | RBJ cookbook: lowpass, highpass, bandpass, notch, peak, low/high shelf, allpass; `response(hz)` for drawing curves | measured gain = `response()` at 100 Hz, 1 kHz, 5 kHz for six types; −3.01 dB at a low-pass cutoff |
| `Ladder` | 24 dB/oct transistor ladder, tanh stages, resonance to self-oscillation, `drive` | passband within 1.5 dB, > 30 dB down three octaves up, bounded at full resonance |
| `Allpass1`, `AllpassDelay` | first-order phase shifter; Schroeder diffuser | flat magnitude; impulse energy 1 |
| `Crossover` | Linkwitz–Riley 4th order, `.low` + `.high` | the bands sum flat within 0.05 dB; low band < −24 dB two octaves up |
| `EnvelopeFollower`, `compressorGain` | peak/RMS follower with attack and release; soft-knee static curve | 10 ms attack reaches 63 % in 10 ms; 4:1 above threshold |
| `Oversampler` | 2× / 4× polyphase sinc around any nonlinearity, `latency` reported | transparent for a linear function; a hard clipper's alias at 13 kHz drops > 15 dB |
| `Fft` | in-place radix-2 complex FFT and inverse | a cosine lands in its bin; the inverse restores the input |
| `Convolver`, `makeImpulse` | uniformly partitioned FFT convolution (any IR length, latency = block); seeded synthetic rooms | equals direct convolution; rooms are deterministic and unit energy |
| `detectPitch` | YIN, with a clarity | a 110 Hz saw within 5 cents; noise → null |
| `hermite`, `readStereo`, `SamplePlayer` | 4-point interpolation; sample playback at a rate with loops | rate 2 plays an octave up and stops at the end |
| `Grains` | seeded granular cloud: size, density, position, pitch, spray, spread | repeatable, fills the output |
| `Wavetable` | morphing single-cycle frames, linear in both axes | a sine→square morph lands between |
| `Lfo`, `syncHz`, `DIVISIONS` | sine, triangle, saw, square, S&H; `sync(ctx.frame, bpm, '1/8')` locks phase to the song | phase at a known song position |
| `Pluck` | Karplus–Strong string with a fractional all-pass delay (in tune) | within 10 cents of 220 Hz, decays |

These exist so a module doesn't reimplement a filter or an FFT badly; the agent's prompt lists them.
