# Agent-native workstation: listen, evaluate, refine

What [the feedback from an agent working inside wubl](https://github.com/sandwichfarm/wubl) asked for, and what this change does about it. Every tool is served to the built-in agent, WebMCP and the desktop MCP endpoint alike; `docs/parity.md` maps each to what a person does.

## New features

| Area | Feature | Tool / place | Notes |
|---|---|---|---|
| Ears | Render a stretch (bars, section, scene, clip, loop) with every track's stem in one offline pass, and measure it | `render_preview` | integrated / short-term LUFS, loudness range, true peak (4× oversampled), crest, correlation, width, mono loss, 7-band balance, centroid, LUFS per bar, per-track LUFS and peak, masking, observations |
| Ears | A spectrogram picture (log frequency, bar lines) to the model | `render_preview` / `analyse_audio` `attach: ["spectrogram"]` | Claude gets it as an image in the tool result; chat providers as an image part; MCP as `image` content; never saved with the conversation |
| Ears | A WAV of the render for models that hear | `attach: ["audio"]` | 16 kHz mono; MCP `audio` content, OpenAI-style `input_audio`; Claude is told it was not sent |
| Ears | Spectrum, masking, groove, dynamics, one stem | `analyse_audio` | groove: onsets vs the 1/16 grid, swing, onsets per bar, timing relative to another track (is the bass late on the kick?); dynamics per section (is the drop louder than the build?) |
| Ears | Reference analysis of a stored sample | `analyse_audio what: reference` | loudness, balance, stereo, tempo estimate, key (chroma + Krumhansl), pitch (YIN), length |
| Ears | Compare versions at matched loudness | `compare_audio` | two renders, or saved variants rendered over the same bars (the project is swapped in and put back); band deltas after gain matching, difference in dB, a sentence |
| Ears | EARS pane | right pane › EARS | the last render's numbers, balance bars, loudness per bar, tracks, clashes, observations; RENDER button |
| Musical sense | What happens in the notes | `analyse_music` | key, chords per bar, progression, tension, per-track role / range / density / velocity / timing / repetition, register overlap, motifs, arrangement energy and contrast, observations (kick/bass coincidence, unchanged stretches, notes across chord changes, stuck notes, out-of-key notes) |
| Composition | Drum grids | `write_pattern pattern` | `X x o 1–9 . _ r R f ?` accents, ghosts, ties, ratchets, flams, chance; rows by the module's voice names |
| Composition | Euclidean rhythms | `write_pattern euclid` | hits, steps, rotate |
| Composition | Chords and progressions | `write_pattern chords / roman` | chord symbols (9ths, 11ths, 13ths, alterations, slash chords), Roman numerals in a key, close / open / drop-2 / spread voicings, smooth voice leading, register, bass, strum, rhythm, arpeggiator |
| Composition | Melodies by scale degree | `write_pattern melody` | degrees with accidentals and octave marks, holds and rests, note names |
| Composition | Swing, humanise, probability, transpose | `write_pattern` | seeded: the same seed gives the same notes; all compile to ordinary notes |
| Editing | Select notes and transform them in place | `transform_notes` | selection by pitch / voice / range / bars / beats / offbeat / every n / velocity / top or bottom of chords / chance; 18 ops: velocity, shift, length, transpose (by scale steps too), fit_scale, quantise, humanise, swing, invert, retrograde, strum, thin, ratchet, delete, duplicate, variation, groove_match, voice_lead |
| Editing | Transform into another slot | `transform_notes to_slot` | try a variation without losing the source |
| Batch | Many tool calls as one undo step with a label, all or nothing | `batch_edit` | `$name.field` references to earlier results, dry run, quiet answers; refuses tools that need the musician's yes |
| Batch | Several params at once | `set_params` | unknown ids fail the whole call |
| Batch | Every agent call is atomic | `runTool` | a call that fails rolls back its partial edits and leaves redo alone |
| Arrangement | Named sections with intended energy | `sections` | set, edit, duplicate, remove, move_to |
| Arrangement | Insert / remove bars across every track | `sections insert_bars / remove_bars` | regions (split at the cut), automation, tempo points, markers, loop and later sections move together |
| Arrangement | Shaped automation | `automation curve` | linear, exponential, logarithmic, S-curve, steps, hold, tempo-synced LFO (sine, triangle, square, saw, ramp down); relative to a section |
| Context | A brief saved with the project | `brief` | title, genre, key, bpm, mood, production intentions, constraints, references, prose |
| Context | Track roles, named motifs, notes and decisions with reasons | `brief role / motif / note` | the agent's reasons are kept for the musician and the next session |
| Context | BRIEF pane | right pane › BRIEF | brief, sections with their energy, locks, notes and decisions, variants with RESTORE |
| Control | Locks: tracks, clips, modules, single params, tempo, arrangement, brief | BRIEF pane | checked on every agent edit (`agent/guard.ts`); an agent can read but not change them |
| Control | Agent modes: SUGGEST, ASSIST (picked tracks only), COLLAB, AUTO | AGENT panel mode bar | enforced in the same guard; SUGGEST still listens and analyses |
| Variants | Save, list, diff, restore, adopt one part (track, clip, module, mix, arrangement, tempo), delete | `variant` | saved in the project; compare them with `compare_audio` |
| Prompt | The create → listen → evaluate → refine loop, the brief, locks and modes | `agent/prompt.ts` | |

## Benchmarks

`tests/e2e/ears.mjs` replays fixed tool-call scenarios through the integrated agent with a stubbed model (no network) against a real headless studio, and measures every request: tool definitions, each call's input and result (tokens ≈ characters ÷ 4, as the token meters count). **Before** is `main` at `5cb01ce`; **after** is this branch. The classic scenarios cost the same on both builds; the new tools exist only after.

| Task | Before: calls | Before: tokens | After: calls | After: tokens | Change |
|---|---:|---:|---:|---:|---|
| 2-bar house groove, 4 voices with accents and a ghost | 1 | 541 | 1 | 88 | −84% |
| F#m9 – Dmaj7 – Aadd9 – E6, voiced | 1 | 235 | 1 | 65 | −72% |
| Build a bass track: module, 4 params, name, volume, send, clip | 7 | 266 | 1 | 190 | −86% calls, −29% tokens |
| Every second closed hat ×0.75 | 2 | 1,069 | 1 | 50 | −95% |
| Hear a scene | 3 (peaks only) | 383 | 1 | 387 | same size, now LUFS, true peak, balance, per bar, per track, masking |
| **All five** | **14** | **2,494** | **5** | **780** | **−64% calls, −69% tokens** |

Each call is also a model round trip that re-sends the conversation, so fewer calls save more than the table shows.

The cost: tool definitions grew from 9,025 to 13,644 tokens per request (36 → 47 tools; prompt-cached on Claude). On these five tasks the savings are 1,714 tokens and 9 round trips, against 4,619 more definition tokens on every request. Whether a session comes out ahead depends on prompt caching (Claude caches the definitions) and on how much of it is composition and editing; that was not measured.

Speed: listening went from 2.2 s (play and wait while `get_levels` listens) to 0.9 s for `render_preview` of the same scene. The render and analysis of 7.7 s of audio took 0.48 s (about 16× real time, headless Chromium, stems included).

### What the agent can now perceive

| Planted or asked | Before (`get_levels`) | After |
|---|---|---|
| Master driven into clipping (+6 dB on four tracks and the master) | sample peaks per module | "true peak +14.4 dBTP: it will clip after encoding", "+3.8 LUFS integrated: streaming services will turn it down about 18 dB" |
| Two tracks fighting in the low end | — | masking: "5 BASS and 6 BASS share sub in bars 1–4 (severity 1.00)" |
| Does the bass sit on the kick? | — | groove relative: "tight with track 1 by 1.5 ms" (11 of 14 onsets) |
| Is the drop louder than the build? | — | LUFS per bar and per section |
| Dull or harsh? | — | balance by band against a typical mix ("muffled: high_mid 18.3 dB below…") |
| Key, chords, repetition | — | `analyse_music` (D major on the starter) |
| Two versions, which is better? | — | `compare_audio`, loudness-matched |

Analysis accuracy, from `apps/studio/test/analysis-audio.test.ts` (synthetic signals with known answers): K-weighting coefficients match BS.1770 to 8 decimals; integrated loudness within 0.1 LU; true peak of an inter-sample peak within −0.5..+0.1 dBTP; onsets within 2 ms; triplet swing read as 0.33 ± 0.02; a 110 Hz saw read as A2.

## Not in this change

Deferred, with the reason:

- Mid/side, latency compensation, flatten: still deferred. (Groups, up to 32 tracks, 8 effects per chain, returns A–H, strip automation and freeze have since landed; the agent drives them with track add / add_group / delete / group / ungroup / output / freeze / unfreeze, the returns tool, set_track sends and automation chain "mix".)
- New bundled modules (parametric and dynamic EQ, multiband, transparent compressor, transient shaper, imager, convolution reverb, true-peak limiter): modules of their own.
- A searchable sample library with metadata and similarity: the reference analysis is the start; indexing and search come next.
- A module workbench (read and patch a written module's source, test its frequency and impulse response, clicks, DC, CPU) and a larger DSP SDK.
- Proposed changes shown before they apply, with per-change accept and reject: variants plus "undo this turn" cover it for now.
- Not measured with a real model: the scenarios are scripted. Whether a model uses the loop well is the next thing to measure.
- Media to non-Claude providers and through the desktop MCP endpoint never ran. A text-only model that asks for a spectrogram may have its next request refused.
- AUTO is enforced exactly like COLLAB; the mode reaches the model through `brief get` and the refusals, not the system prompt.
- Locks and modes are checked on project edits and on undo. Library actions that are not project edits (deleting a saved project, a sample or a preset) are refused in SUGGEST but not checked against locks.
- The `analyse_audio` reference path (a stored sample) is unit-tested in the library but was not run in the e2e.
