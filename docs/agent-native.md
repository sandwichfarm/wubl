# Agent-native workstation: listen, evaluate, refine

What [the feedback from an agent working inside wubl](https://github.com/sandwichfarm/wubl) asked for, and what this change does about it. Every tool is served to the built-in agent, WebMCP and the desktop MCP endpoint alike; `docs/parity.md` maps each to what a person does.

## New features

| Area | Feature | Tool / place | Notes |
|---|---|---|---|
| Ears | Render a stretch (bars, section, scene, clip, loop) with every track's stem in one offline pass, and measure it | `render_preview` | integrated / short-term LUFS, loudness range, true peak (4× oversampled), crest, correlation, width, mono loss, 7-band balance, centroid, LUFS per bar, per-track LUFS and peak, masking, and an assessment kept apart from the numbers (see [Reading measurements in context](#reading-measurements-in-context)) |
| Ears | A spectrogram picture (log frequency, bar lines) to the model | `render_preview` / `analyse_audio` `attach: ["spectrogram"]` | Claude gets it as an image in the tool result; chat providers as an image part; MCP as `image` content; never saved with the conversation |
| Ears | A WAV of the render for models that hear | `attach: ["audio"]` | 16 kHz mono; MCP `audio` content, OpenAI-style `input_audio`; Claude is told it was not sent |
| Ears | Spectrum, masking, groove, dynamics, one stem | `analyse_audio` | groove: onsets vs the 1/16 grid, swing, onsets per bar, timing relative to another track (is the bass late on the kick?); dynamics per section (is the drop louder than the build?) |
| Ears | Reference analysis of a stored sample | `analyse_audio what: reference` | loudness, balance, stereo, tempo estimate, key (chroma + Krumhansl), pitch (YIN), length |
| Ears | Compare versions at matched loudness | `compare_audio` | two renders, or saved variants rendered over the same bars (the project is swapped in and put back); band deltas after gain matching, difference in dB, a sentence |
| Ears | EARS pane | right pane › EARS | the last render's numbers (dimmed with ? when too short or repetitive to read, and why), readings with stance and confidence against the profile or your targets (picker), balance bars, loudness per bar, tracks, clashes; RENDER button |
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
| Context | A brief saved with the project | `brief` | title, genre, key, bpm, mood, production intentions, constraints, references, prose, reference targets |
| Context | Reference targets: your own ranges, a chosen genre profile, or ranges measured on a reference recording | `brief targets` · BRIEF pane › REFERENCE TARGETS | LUFS, true peak, loudness range, crest, tilt, width and four band groups; they replace the genre profile when judging a mix |
| Context | Track roles, named motifs, notes and decisions with reasons | `brief role / motif / note` | the agent's reasons are kept for the musician and the next session |
| Context | BRIEF pane | right pane › BRIEF | brief, sections with their energy, locks, notes and decisions, variants with RESTORE |
| Control | Locks: tracks, clips, modules, single params, tempo, arrangement, brief | BRIEF pane | checked on every agent edit (`agent/guard.ts`); an agent can read but not change them |
| Control | Agent modes: SUGGEST, ASSIST (picked tracks only), COLLAB, AUTO | AGENT panel mode bar | enforced in the same guard; SUGGEST still listens and analyses |
| Variants | Save, list, diff, restore, adopt one part (track, clip, module, mix, arrangement, tempo), delete | `variant` | saved in the project; compare them with `compare_audio` |
| Prompt | The create → listen → evaluate → refine loop, the brief, locks and modes | `agent/prompt.ts` | |

## Modes: COLLAB vs AUTO, and proposals

| Mode | What the agent may change | How changes land |
| --- | --- | --- |
| SUGGEST | nothing | refused; it listens, reads and recommends |
| ASSIST | only the tracks the musician picked | applied directly |
| COLLAB | anything not locked | each tool call's change is a **proposal**: it plays at once (so it can be heard and rendered) and waits for the musician; once 12 wait, every further edit is refused with "stop here and ask" |
| AUTO | anything not locked | applied directly (plain undo); a 100-step budget instead of 40; a turn that changed the song without a render_preview / compare_audio / objective after its last change is sent back once to listen and refine |

Proposals (`apps/studio/src/agent/proposals.ts`, the PROPOSALS block of the AGENT panel): a summary line, one row per change with
the tracks and parts it touched (those track heads are outlined in GROOVE; hovering a row narrows the highlight), **A/B** (hear the
project without that change, click again to hear it with), **ACCEPT** / **REJECT** per change, **ACCEPT ALL** / **REJECT ALL**, and
**UNDO** for the last decision. Rejecting takes just that change out even when later changes followed, by a three-way revert over
the project (lists with ids, such as tracks, clips and modules, are matched by id); when a later pending change wrote the same value,
the reject is refused and names the reason, so the later one is rejected first. A batch_edit is one proposal. The agent learns the
outcome in two ways: its next message starts with a note of what was accepted and rejected, and the `proposals` tool lists every
status. Tested in `apps/studio/test/agent-proposals.test.ts` and `tests/e2e/agent-proposals.mjs` (screenshots in `docs/agent-proposals/`).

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
| Master driven into clipping (+6 dB on four tracks and the master) | sample peaks per module | technical, 0.95: "true peak +14.4 dBTP: it clips, and will clip again after lossy encoding"; info: "at +3.8 LUFS, services that normalise to −14 LUFS play it about 18 dB quieter" |
| Two tracks fighting in the low end | — | masking: "5 BASS and 6 BASS both carry sub in segments 1–4 (overlap 1.00); fine if one is meant to sit under the other" |
| Kick landing on the sub (the starter, pushed hot) | — | masking: "1 KIT and 2 SUB both carry sub in segments 1–4 (overlap 0.73)". Sub and bass are judged in 85 ms windows, so short coincident hits count; before that change this render reported KEYS × PAD and SUB × KEYS in the bass band instead and missed the kick. A stem more than 12 dB under the mix in a band, or below −40 dBFS there, does not count, and returns are never paired with tracks |
| Does the bass sit on the kick? | — | groove relative: "tight with track 1 by 1.5 ms" (11 of 14 onsets) |
| Is the drop louder than the build? | — | LUFS per bar and per section |
| Dull or harsh? | — | tilt and band groups against the genre profile or your targets, read against the brief ("little top end … the brief asks for this ("dark"), so it reads as intended") |
| Key, chords, repetition | — | `analyse_music` (D major on the starter) |
| Two versions, which is better? | — | `compare_audio`, loudness-matched |

Analysis accuracy, from `apps/studio/test/analysis-audio.test.ts` (synthetic signals with known answers): K-weighting coefficients match BS.1770 to 8 decimals; integrated loudness within 0.1 LU; true peak of an inter-sample peak within −0.5..+0.1 dBTP; onsets within 2 ms; triplet swing read as 0.33 ± 0.02; a 110 Hz saw read as A2.

## Not in this change

Deferred, with the reason:

- Mid/side, latency compensation, flatten: still deferred. (Groups, up to 32 tracks, 8 effects per chain, returns A–H, strip automation and freeze have since landed; the agent drives them with track add / add_group / delete / group / ungroup / output / freeze / unfreeze, the returns tool, set_track sends and automation chain "mix".)
- New bundled modules (parametric and dynamic EQ, multiband, transparent compressor, transient shaper, imager, convolution reverb, true-peak limiter): modules of their own.
- A searchable sample library with metadata and similarity: now in [samples.md](samples.md) (measured traits, search, edits, multisampling, granular playback, and production objectives).
- A module workbench (read and patch a written module's source, test its frequency and impulse response, clicks, DC, CPU) and a larger DSP SDK.
- Proposed changes shown before they apply, with per-change accept and reject: variants plus "undo this turn" cover it for now.
- Not measured with a real model: the scenarios are scripted. Whether a model uses the loop well is the next thing to measure.
- Media to non-Claude providers and through the desktop MCP endpoint never ran. A text-only model that asks for a spectrogram may have its next request refused.
- AUTO is enforced exactly like COLLAB; the mode reaches the model through `brief get` and the refusals, not the system prompt.
- Locks and modes are checked on project edits and on undo. Library actions that are not project edits (deleting a saved project, a sample or a preset) are refused in SUGGEST but not checked against locks.
- The `analyse_audio` reference path (a stored sample) is unit-tested in the library but was not run in the e2e.

## Reading measurements in context

Analysis informs the musician's judgement; it does not replace it. `analysis/audio.ts` measures and `analysis/judge.ts` reads, and the two stay apart in every result:

- **Measured**: the numbers. Each one comes with a reliability (0..1) for the length and kind of audio it was taken from, and the reason when that is low. Minimum durations: integrated loudness 3 s, crest and stereo 1 s, spectrum 2 s, clashes 4 s, loudness range 30 s *of music that changes*. A loop, scene or clip, or bars whose loudness varies by less than 1.5 LU, counts as repeating. Its loudness range is reported but never read, so "1.4 LU over 8 s of a four-bar groove" is no longer called compression.
- **Readings**: interpretations. Each has a confidence, a stance and a basis:

  | Stance | Meaning | Example |
  |---|---|---|
  | `technical` | true for any style | clipping, cancellation in mono, silence |
  | `outside` | departs from your targets or the genre profile | "quieter than usual at −19.4 LUFS, as a mix before mastering often is" |
  | `warned` | departs in a direction the brief warns against | "not too dark" in the constraints |
  | `intended` | departs in a direction the brief asks for | "little top end … the brief asks for this ("dark", "smoky")" |
  | `info` | worth knowing, not a judgement | streaming normalisation, two parts sharing a band |

- **Context**: what the readings were judged against. In order: your targets (`brief.targets`, set in the BRIEF pane or with `brief targets`, typed or measured on a reference recording), a profile you picked, a profile the brief's genre picks (lo-fi, house/techno, bass music, hip-hop, pop, rock, ambient, acoustic/jazz/classical), or a general one. The built-in profiles are rough ranges for finished masters, not calibrated against a measured corpus, so confidence from them is capped (0.7 for a genre match, 0.5 for the general profile). Intent is read from the brief's genre, mood, production notes, constraints and prose, and a negation before a word ("avoid overly bright", "not too dark") turns it into a warning.

Confidence:

- `outside`, `warned` and `intended` = reliability of the measurement × how far outside the range it is (0.4 at the edge, 1 at a clear miss) × trust in what it was judged against (your targets 1, measured on a reference 0.9, a genre profile 0.7, the general profile 0.5). A shortfall in loudness or an excess of crest against a profile of finished masters gets a further 0.6, because an unmastered mix normally reads that way. An `intended` reading is never surer than the departure itself: a keyword in the brief is a hint about intent, not proof of it.
- `technical` is fixed per fact (clipping 0.95, mono cancellation 0.9, phase 0.75) × the measurement's reliability.
- Tools list readings at 0.2 or above and count the rest as `unsure`; the EARS pane shows them all.

Intent words in `production` notes count only for their area: "low end: warm" says something about the low end, not that the top should be dark.

Two more rules remove readings that used to be wrong. Band shares are zero-sum: a sub-heavy or dark mix is short of mids and highs *because* of its lean. The lean is reported once (tilt, the low end or the top end), and deficits on the far side of it are not reported again as "muffled", "dull", "scooped" or "no air". Low loudness range alone reads as "little change in loudness" and suggests compression only when crest is also low. A single stem and a reference recording get measurements and technical facts, never mix-balance readings.

The same dark, sub-heavy render of a four-bar loop under a dark dubstep brief, before and after:

| Before | After |
|---|---|
| "loudness range 0.7 LU: dynamics are very compressed" · "muffled: high_mid is 22.3 dB below a typical mix's share" · "dull: presence is 24.6 dB below a typical mix's share" | caveat: LRA not read (a 7.7 s loop) · outside 0.34: quieter than usual, as a mix before mastering often is · outside 0.24: crest above the profile, likewise · intended 0.78: little top end, which the brief asks for |

Cost, measured by `tests/e2e/ears.mjs` as above: tool definitions grew from 13,644 to 14,059 tokens; hearing a scene (`render_preview`) from 387 to 563 tokens per result, for the caveats, the context and the readings' confidence, stance and basis.

Tests: `apps/studio/test/analysis-judge.test.ts` (both cases above, targets, profiles, negation, stems, technical facts) and the context checks in `tests/e2e/ears.mjs` (targets by the agent, typed in the BRIEF pane, picked in EARS and measured on a reference recording; EARS re-reads the last render without rendering again).
