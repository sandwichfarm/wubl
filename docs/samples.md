# Samples and objectives

What this branch adds (issue #47): stored samples are measured and can be searched, described, edited, mapped across keys and velocities, and played as grains. An agent or a person can also pursue a production goal in measured iterations. As with the agent-native tools ([agent-native.md](agent-native.md)), every tool is served to the built-in agent, WebMCP and the desktop MCP endpoint. `docs/parity.md` maps each one to what a person does.

![The SAMPLES pane: search, chips, a selected sample's measurements, ABOUT, EDIT and the keymap](samples/samples-pane.png)

## New features

| Area | Feature | Tool / place | Notes |
|---|---|---|---|
| Measure | Every stored sample is measured in the background | `apps/studio/src/audio-work.ts` `measureSoon` / `measureMissing` | Runs one sample at a time on a timer (300 ms after the store changes, 2 s after startup) on the main thread. `search` waits for it to finish. Traits are stored with the sample's metadata (never in the project) and measured again when `TRAITS_VERSION` changes. Stretch copies (`derived`) are skipped. |
| Measure | Pitch: fundamental in Hz, root note, cents off, confidence, source | `apps/studio/src/analysis/sample.ts` | YIN when its confidence is at least 0.8. Otherwise, for a low-heavy hit (transient > 0.4), the strongest partial from 30 to 200 Hz after the hit (`pitch_source: low-partial`, confidence 0.6). Null when neither applies. |
| Measure | Category guess with a confidence | `sample.ts` `categorise` | kick, snare, clap, hat, cymbal, perc, tom, bass, lead, keys, pad, fx, drum-loop, music-loop, texture. `vocal` is a category a person can set, but the guess never returns it. A category a person sets overrides the guess everywhere. |
| Measure | Kind: one-shot, loop, sustained | `sample.ts` | loop: at least 1.2 s, at least 4 onsets and a tempo found. sustained: sounds longer than 1.5 s with transient < 0.6. Anything else is a one-shot. |
| Measure | Envelope: sounding length, attack, decay, transient 0..1 | `sample.ts` | Measured on a 5 ms RMS envelope. `sound_ms` runs from the first to the last frame within 40 dB of the peak. `lead_silence_ms` / `tail_silence_ms` count frames below −60 dBFS. |
| Measure | Brightness, noisiness, noise floor, bands, width, LUFS, peak | `sample.ts` | The same 7 bands as `render_preview` |
| Measure | Key and tempo for loops | `sample.ts` | bpm only for loops (folded into 70–180). Key only for loops and sustained material that is at least 1.5 s, not noisy and clearly tonal (chroma + Krumhansl, confidence ≥ 0.6). A drum-like loop gets no key. |
| Measure | Character words | `sample.ts` | warm, bright, dark, dusty, punchy, soft, short, long, tonal, noisy, wide, mono, sub, airy, clean, each from fixed thresholds on the traits |
| Measure | Similarity vector | `sample.ts` `distance` | 16 numbers: length, brightness, noisiness, transient, attack, fundamental, tonal, noise floor, 7 band shares, width. Weighted Euclidean distance. |
| People | Tags, licence, attribution, source, category | `sample describe`, SAMPLES › ABOUT › SAVE | Stored in `SampleInfo.about` and never inferred. `describe` can also rename the sample (`SampleInfo.name`, not part of `about`). An edited copy inherits its source's `about`, licence included. |
| Search | Words, filters, similarity | `sample search`, SAMPLES pane search box and chips | Known words map to traits: categories and synonyms (bd, hh, 808, lofi → dusty…), character words, loop / one-shot, notes such as A1. Other words are matched against name, tags, attribution and source. Deterministic. |
| Search | Hard filters | `sample search filters` | `duration_ms`, `fundamental_hz`, `root`, `bpm`, `brightness`, `transient`, `tonal`, `noise_floor` as `[min, max]` (null = open); `category`, `kind`, `key`, `license`, `tags`. `license: "commercial-use"` passes own, cc0, public-domain, cc-by, cc-by-sa, royalty-free and commercial. |
| Search | Rank by similarity to a sample | `sample search like`, SAMPLES › FIND SIMILAR / right-click › Find similar | Adds up to 4 to the score by vector distance |
| Search | Every measurement plus what people said | `sample info`, SAMPLES › select a sample | The pane shows pitch, fundamental, category (or GUESS n%), kind, sounding length, attack, transient, brightness, noise floor, LUFS, bpm, key and character words |
| Edit | Edited copy: region, trim silence, zero-crossing snap, fades (linear or smooth), normalise, pitch shift that keeps the length, reverse | `sample edit`, SAMPLES › EDIT › MAKE COPY | `apps/studio/src/sample-edit.ts`. Edits apply in a fixed order: region, trim, snap, pitch, reverse, fades, normalise. The source stays, and the copy is stored and measured. With `track` + `slot`, that audio clip switches to the copy. |
| Edit | Move a clip's region off silence and onto zero crossings, no copy | `sample tidy` | Changes only `clip.audio.start/frames` |
| Keymap | Multisampling: key ranges, velocity ranges, root, fine tune, gain, reverse, round robin (cycle or seeded random) | `sample map`, SAMPLES › KEYMAP | `packages/engine/src/keymap.ts`. Up to 128 zones. Note clips, timeline regions and the live keyboard play through the keymap; an audio clip on the same track still plays its own sample. Samples in a keymap load with the track and count as in use, so `delete` refuses them. Any device that declares `samples` can play one, and the protocol is unchanged (the scheduler sends the existing `zone` event). |
| Keymap | Layouts: pitched, kit, single, your own zones, clear | `sample map layout`, KEYMAP › PITCHED / KIT / SINGLE, drag a sample onto a key | pitched: needs a detected root with confidence ≥ 0.6 for every sample (else refused). Key ranges split halfway between roots, the outer ones reach 12 keys out. Samples at one root become velocity layers when more than `layer_db` (default 3) apart in loudness, and round-robin alternatives when closer. kit: one key each from note 36 (C2). single: one sample over every key. `add` keeps existing zones; `replace` swaps a non-sampler instrument for the sampler. |
| Granular | Sampler MODE GRAIN | sampler PARAMS › SHAPE › MODE, GRAIN and CLOUD pages; `set_params` | `devices/sampler/src/device.ts`. GRAIN 5–500 ms, DENSITY 1–200 /s, SCAN 0–100 %, SPEED −200–200 % (0 freezes, negative runs backwards), SPRAY 0–1000 ms, JITTER 0–1200 ct, SPREAD 0–100 %. Time and pitch are independent. The randomness is seeded, so a render repeats exactly. Plays while the key is held, from any zone or keymap. A voice holds at most 24 grains at once, so high DENSITY with long GRAIN skips grains. |
| Studio | SAMPLES right pane | right pane › SAMPLES (view id `samples`) | `apps/studio/src/ui/Samples.svelte`: search, category chips, commercial-use toggle, preview, tick several to map, drag onto a cell or a key, right-click menu, ABOUT, EDIT, KEYMAP with zones drawn on a keyboard (C1–C8) |
| Objectives | State a goal, what to preserve and what to evaluate; render a baseline | `objective start`, BRIEF › OBJECTIVES › START | `packages/engine/src/objectives.ts`, `apps/studio/src/objectives.ts`. Range: a section or bars, else the default render range. Saved in the project context. |
| Objectives | Measure an attempt against the baseline and the last try, check preserve drift, keep a snapshot | `objective iterate`, OBJECTIVES › ITERATE | `note` (what changed) is required. `judged` takes the agent's verdicts on criteria no probe covers. |
| Objectives | The table so far | `objective status`, OBJECTIVES table | Per criterion: baseline, each iteration, vs baseline, vs previous, and whether it moved the intended way |
| Objectives | Keep the baseline, an iteration or the current state, with a reason | `objective finish`, OBJECTIVES › KEEP BASE / KEEP n | The project is swapped to the chosen snapshot. The reason is saved as a decision note in the brief. |
| Objectives | Abandon, list | `objective abandon / list`, OBJECTIVES › ABANDON | |
| Check | End to end | `tests/e2e/samples.mjs` | The end-to-end check, headless against the built studio, through a stub WebMCP. It imports synthesised one-shots, tones and a loop, then searches, describes, makes an edited copy, builds a pitched keymap with velocity layers and renders it (again in GRAIN mode). It also runs an objective on the starter song with two iterations and a decision. It writes the screenshots below. |

![Sampler in MODE GRAIN](samples/sampler-grain.png)

![A keymap on the SAMPLES pane](samples/samples-keymap.png)

## How the measurements are made

All of it runs in `characterise` (`apps/studio/src/analysis/sample.ts`) on interleaved stereo at 48 kHz.

- **Only the first 30 s is analysed** (`ANALYSE_SECONDS = 30`). `seconds` still reports the full length.
- **sound_ms, attack_ms, decay_ms**: from a 5 ms RMS envelope. Attack runs from −20 dB of the peak up to the peak. Decay runs from the peak down to −40 dB.
- **transient** (0 soft .. 1 hard click): 60% from attack time (log scale up to 300 ms) and 40% from how far the peak stands above the average of the sounding part.
- **brightness** (0 dark .. 1 bright): spectral centroid on a log scale from 150 Hz to 6 kHz.
- **noisiness** (0 pure tone .. 1 white noise): spectral flatness from 100 Hz to 16 kHz over the sounding part.
- **noise_floor** (0..1): how flat the spectrum is above 4 kHz in the quietest fifth of the sound, weighted by its level relative to the peak. It is meant to catch hiss, crackle and room noise. It is 0 for samples of 0.15 s or less.
- **pitch**: YIN between 40 Hz and 2 kHz. It needs about 68 ms of audio, so shorter sounds get no YIN pitch. A low-heavy percussive sound falls back to its strongest partial from 30 to 200 Hz (`low-partial`). With no clear pitch, the root is null and nothing is invented.
- **tonal** (0 noise .. 1 clearly pitched): YIN confidence reduced by noisiness. Without a YIN pitch it is at most 0.3.
- **key**: chroma (65 Hz–5 kHz) against Krumhansl major and minor profiles. Only for loops and sustained material, under the conditions in the table.
- **bpm**: a vote over onset intervals, folded into 70–180. Loops only. Half or double tempo is possible.
- **category**: a heuristic guess with a confidence (`categorise`). It uses a few fixed thresholds on kind, transient, sounding length, centroid, low and high band shares, noisiness, tonal and fundamental. Confidences run from 0.25 to about 0.9, so treat them as a rough ranking, not a probability. There is no acoustic/electronic classification and no instrument recognition beyond these rules: a piano and a synth pluck with the same envelope and brightness get the same guess. `vocal` is never guessed. A person can always set the category.
- **character**: fixed thresholds on the traits above (for example `dusty` = noise_floor ≥ 0.35 with noisiness < 0.5).
- **Licence, tags, attribution and source are never inferred.** They exist only if a person or the agent, told by a person, sets them with `describe` or ABOUT.
- **Search** reads only metadata, never PCM. A sample not yet measured can match only by name and tags.
- **Keymap velocity is 0..1** (`vlo`, `vhi`), as in note velocities. The SAMPLES pane's zone list shows it scaled to 0–127. Automatic velocity layers are hard splits: one layer ends 0.001 below where the next begins.

## Objectives

An objective holds a goal, the things it must not break, the things to listen for and an iteration budget. Each iteration renders the same stretch with stems and measures every criterion against the baseline and the previous try. It also reports how far each preserve item drifted and keeps a project snapshot. The agent's tool and the BRIEF pane's OBJECTIVES section call the same code.

![OBJECTIVES in the BRIEF pane](samples/objectives.png)

```json
{"goal":"Improve the impact of the drop","preserve":["main melody","bass character","overall darkness"],"evaluate":["contrast with preceding section","transient clarity","low-frequency separation","stereo expansion"],"max_iterations":4}
```

Each phrase goes through the rule lists in `apps/studio/src/objectives.ts` in order, and the first regex that matches wins. A phrase that matches none is `judged`: the agent listens and reports better, same or worse with a reason. In this example every phrase matches a rule, so none is judged.

| Phrase | Rule matched | Probe | Better |
|---|---|---|---|
| goal: "Improve the impact of the drop" | none: the goal is never probed | | |
| evaluate: "contrast with preceding section" | CRITERIA 1 (`contrast`) | `contrast_lu`: integrated LUFS of the range minus that of the stretch before it: the previous section for a section range, the same number of bars before for a bars range | up |
| evaluate: "transient clarity" | CRITERIA 4 (`transient`) | `crest_db`: crest factor of the whole render | up |
| evaluate: "low-frequency separation" | CRITERIA 2 (`low.?(end\|freq).*(separ…)`) | `low_masking`: the worst masking severity between tracks in the sub and bass bands | down |
| evaluate: "stereo expansion" | CRITERIA 5 (`stereo`) | `width` of the render | up |
| preserve: "main melody" | PRESERVE 1 (`melod`) | `notes:` of the lead track | drift = share of notes added or removed |
| preserve: "bass character" | PRESERVE 2 (`bass.*character`) | `sound:` of the bass track | drift = number of instrument params changed, +1 if its effects changed, 100 if the instrument changed |
| preserve: "overall darkness" | PRESERVE 6 (`dark`) | `centroid`: spectral centroid of the render | drift = % change from the baseline |

Points to know before relying on these numbers:

- **Contrast needs a range.** The stretch before is rendered only when the objective has a `range` (a section or bars) and something comes before it. The example JSON has no `range`, so "contrast with preceding section" maps to `contrast_lu` but reads null on every iteration. The same happens when the range is the first section or starts at bar 1. Pass `range: { "section": "drop" }` (or bars) for contrast to be measured.
- The lead and bass tracks are found by role in the brief first, then (for the melody) by the first named motif's track, then by track name or instrument kind. If no track matches, drift is null and the item shows as not measured.
- `crest_db` and `width` describe the whole render, not one instrument. Crest factor stands in for "transient clarity" and can move for other reasons, such as limiting or a louder pad.
- `low_masking` is 0 when no two tracks clash in the sub or bass band, and up to 1 when they do. The render is made with stems so masking can be measured.

`kept()` decides whether a preserve item survived the latest iteration:

- `notes:`, `sound:` and `tempo`: drift must be exactly 0. Moving one note of the melody, or turning any knob on the bass instrument or its effects, counts as not kept.
- `centroid`: within ±10% of the baseline. This is two-sided: getting much darker also counts as not kept.
- `loudness`: within ±1 LU.
- `judged`, or a drift that could not be measured: no verdict (null).

The tool's `status` gives drift and the kept verdict for the latest iteration only. The BRIEF table prints drift for every iteration (✓ for 0, — when not measured) and marks only the latest in red when not kept. In the screenshot, "keep main melody" shows — because the starter song has no track found as the lead. A criterion that moved less than 0.05 reads "unchanged".

**The numbers are evidence. Nothing picks a winner automatically.** No step compares iterations or steers toward a number. `finish` takes `choose` (`"baseline"`, an iteration number, or `"current"`, the default) and a required `reason`. The project becomes the chosen snapshot; the brief and its notes are kept. The reason is saved as a decision note ("<goal>: kept iteration n (<what changed>)", why = the reason). Finished objectives keep only the chosen snapshot.

Limits: one objective open at a time, 1–12 iterations (default 4), the last 6 objectives kept in the project. The BRIEF pane shows the last 3.

## Not in this change

- Velocity crossfades between layers: layers are hard splits.
- A waveform zone editor with drag handles. In the pane, a zone can only be removed or added by dropping a sample on a key. Key range, velocity range, root, tune and gain are set through `sample map zones`.
- Sample libraries beyond this browser's store: no shared or online library, no sync between machines.
- Acoustic/electronic classification, instrument recognition, and any guess at `vocal`.
- Not measured with a real model: no model has been seen using `sample` or `objective` well.
- No UI calls `sample tidy`. The SAMPLES pane has no numeric filters, region or fade-curve edit, or rename; the agent tool has them.
- The licence list in the pane omits `public-domain` and `commercial`, which `commercial-use` accepts. They can be set only through `describe`.
- Objectives started or finished from the BRIEF pane are recorded as `by: agent`. The pane's KEEP buttons always give the reason "chosen by the musician".
- `finish` with `choose: "current"` records the last iteration's number but does not swap the project back. Edits made after that iteration stay.
- Measuring runs on the main thread, one sample at a time. A large store takes a while to measure the first time.
- Past 30 s, `tail_silence_ms` only measures the silence at the end of the analysed 30 s window; any silence after that is not measured.
