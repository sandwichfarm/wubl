# Module workbench

Agents (and musicians) can inspect and improve modules written in the studio, not only create them. Five tools,
one BENCH pane:

| Tool | What it does |
|---|---|
| `get_module_source` | The JavaScript of a written module and its version history (`version` reads an older one; `from_line`/`to_line` page a long one). |
| `patch_module` | Exact `old_text → new_text` edits (each must occur once) or a whole new `code`. The result is quarantined like `create_module`, kept as a new version with a `note`, and swapped in for the old version on every track (or `only_here`). The instance keeps its id, so params, automation and MIDI maps stay. It is then tested and compared with the version before (`changed: ["dc: fail → pass", …]`). One undo step. |
| `test_module` | The automatic checks below, on any module (written, bundled, loaded) or on draft `code` not installed yet. `checks` picks a subset, `params` tests other settings, `expect` asserts response bands (`[{ hz: [20, 200], max_db: -12 }]`). |
| `profile_module` | ms per 512-frame block idle, with 1/4/16 notes (or silence/noise/the silence after it), cost per voice, params whose extremes change the cost, and what to do. |
| `analyse_module` | One scenario up close: a note or chord, or a sine/noise/impulse/sweep into an effect. Level, DC, stereo, pitch and cents, harmonics 1–8 and THD, stray components, attack/release, response, latency, decay. `attach` returns spectrum, response and waveform pictures. |

Everything runs in a **quarantine frame**: the module is sandboxed as on a track, but never routed to the mixer,
and only sees the device protocol (`configure`, `render` with events and input). Devices now report their own render
time per block (`block.ms`), so CPU is measured inside the module, not round-trip.

## The checks

| Check | How | Fails when |
|---|---|---|
| silence | instruments: before the first note, 100 ms after `panic`, after release; effects: silent input | sound before a note or after panic (warn: a tail that never reaches zero; an effect that makes sound from silence) |
| dc | mean over a held note's sustain; effects: silence and a 220 Hz sine | \|mean\| > 0.01 (warn > 0.003) |
| clicks | curvature spikes at note-on/off, 24 overlapping notes (voice steals) and every param jumping to its extreme and back, compared with the sound's own sharpest edge; plus level steps that happen within ~7 ms (unsmoothed gains, cut-off voices) | any click outside param jumps, or more than two |
| aliasing | instruments: energy off the harmonic series at C6/C7, at defaults and with Hz params at max, against C4; effects: folded harmonics of bin-centred −1 dBFS sines at 2.5/6/11 kHz, at defaults and with drive-like params at max | > −30 dB and 10 dB over C4 (instruments); > −40 dB re the input tone (effects) |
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
edit it and APPLY to make a new version (tested, ⌘Z undoes it).

`tests/e2e/workbench.mjs` runs the whole loop headless: the agent writes FUZZSAW (naive saw, DC, no release,
unsmoothed LEVEL), tests it, reads it, patches it with seven edits, and the new version passes; then a person tests a
bundled effect and edits FUZZSAW by hand.
