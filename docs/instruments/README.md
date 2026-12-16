# Living instruments: the foundation

LI-001 builds six acoustic instruments (FELT, GUT, SKIN, BOW, BREATH, BRASS) on one shared library. This page describes the foundation that phase 0a (#85) ships in `@wubl/device`:

- the **acoustic library**, exported from `@wubl/device` and therefore also from the `wubl` global that runtime modules use;
- the **verification kit**, `@wubl/device/verify`, which any device's vitest can import;
- the **scaffolding**: device stubs, the instrument e2e runner and the render tooling.

All of it is plain TypeScript with no dependencies. Per-sample methods allocate nothing. Every primitive is deterministic and seeded, and none of them read the wall clock or `Math.random`.

![Identity traits](foundation/identity-traits.png)

## The acoustic library

| Area | Export | What it is for |
|---|---|---|
| Identity | `AcousticIdentity(seed, model, parent?, kinship?)` | A deterministic instrument: `hash`, `unit`, `bipolar`, `normal`, `spread(domain, index, amount)` per key or part. `member(i, kinship)` gives a related player (traits correlated by kinship); `with(seed)` gives another instrument of the same model. |
| | `mix32`, `hash32`, `hashString`, `toUnit`, `toNormal`, `normalCdf` | The counter-based hashing behind it (integer arithmetic: the same bits in every engine). |
| Variation | `eventSeed(identity, note, position, explicit?)` | The seed of one note event. An explicit non-zero seed (the `VAR` note fx) wins. |
| | `StableVariation(identity, sampleRate, restSeconds = 1.5)` | Seeds notes by their position in the phrase, so editing one note leaves the others' variation alone (see *Stable variation* below). Call `at(frame)` from the processor's `at` hook and `onset(note, explicit?)` from `noteOn`. |
| | `Variation(seed)` | A small seeded stream for one event: `unit`, `bipolar`, `normal`. |
| Organic motion | `OrganicModulator(sampleRate, { seed, rate, octaves, persistence, shared, sharedSeed })` | Smooth, correlated motion in [−1, 1] (layered value noise), not white noise. `shared` mixes in a common intention, for section players. `seek(t)` matches what `next()` would have produced. |
| Resonators | `Waveguide(sampleRate, lowestHz?, maxSections?)` | A string or bore. `tune({ frequency, t60, t60High, highHz, inharmonicity, sections, reflection })` sets pitch; every filter's phase delay is included, so tuning stays within a cent. `reflection: -1` gives a closed pipe. `setContact(β)` splits it at a contact point for bowing; `peek()` and `contactVelocity()` serve reeds and bows. Also `setFrequency`, `setDamping`, `peakGain`, `clear`, `active`. |
| | `Dispersion`, `FractionalDelay`, `designLoss`, `lossDelay`, `allpassDelay`, `stiffPartial`, `dispersionSections` | Its parts: an allpass cascade fitted to the inharmonicity B, a 4-point Lagrange delay, and a loss filter designed from T60 at two frequencies. |
| | `ModalBank(sampleRate, maxModes)` | Modes as complex one-pole phasors: `setMode(k, hz, t60, gain)`, `setModes`, `setDrive`, `strike(amount)` (a retrigger adds energy rather than restarting the mode), `damp`, `energy`, `process(x)`. It sounds on the first sample and ends in exact zero. |
| | `BodyResonator(sampleRate, maxModes?, maxDiffuseMs?)` | A body: modes detuned per identity, plus an optional diffuse tail (a 4-line FDN). `process(x)` returns the body's contribution only. |
| | `CouplingMatrix(size, { bound = 0.9, peakGain })` | Energy exchange between resonators. It is held to a small-gain bound (Frobenius norm × peak gain ≤ bound < 1) whenever it is set, so coupling cannot run away. |
| Excitation | `Exciter(sampleRate, maxMs?)` | `hammer(vel, { hardness, contactMs, admittance })`: a felt-law blow, shorter and brighter when harder. `strike(vel, { hardness, contactMs })`, `pluck(vel, { width, position, period })` (with the comb from the plucking point) and `noise(vel, { ms, hz, q, seed })`. Pulses add up if retriggered. |
| | `Friction(seed?)` | Bow and string friction: `process(bowVelocity, stringVelocity)`, with `pressure`, `rosin`, `stick` and `reseed(seed)` for repeatable rosin grain per note. |
| | `MechanicalNoise(sampleRate, slots?)` | Event-triggered sounds (keys, dampers, pedals, frets): `trigger({ level, hz, q, decay, click, thumpHz }, seed)`. Silent unless triggered, and it ends in exact zero. |
| Capture | `Radiator(sampleRate, { size, beaming, angle })` | Radiation: small sources lose lows, and off-axis listening loses highs. It adds no delay. |
| | `MicPair(sampleRate, sources, { size, reflections })` | Two microphones, set with `setPerspective({ distance, position, width, air })`. Sources are placed along the instrument (`setSource(i, { x, spread, mechanical })`). Geometry sets the gains and delays; delays are relative to the nearer mic, so no latency is added. Distance adds early reflections. It adds no noise, has no feedback, and stops in exact zero. |
| Performers | `PlayerModel(module \| ReportCollector, mode)` | FREE, ASSIST or HUMAN. `resolve(problem)` adjusts only when the mode allows it (ASSIST: minor problems; HUMAN: any) and reports `adjusted`; otherwise it reports `infeasible` and the part is played as written. |
| | `BreathPerformer(sampleRate, identity, { capacity, inhale, stability }, player?)` | Air pressure, a reserve, effort and onsets. Running out is reported once per note and never cuts a written note. |
| | `Ensemble(sampleRate, identity, { players, kinship, timingMs, tightness, tuningCents, driftCents, vibrato, order, physical })` | Section players: related identities, `onsets(seed, into)` (the earliest player is on the beat), `assign(notes, into)` in part order, per-player vibrato and drift (`next()`, `cents(i)`), and `rendered(tier)`, the number of players modelled physically. |
| Reports | `ReportCollector(module, capacity?)`, `ReportEntry`, `PerformanceReport`, `REPORT_KINDS` | Bounded and JSON-safe entries of four kinds: `inferred`, `adjusted`, `infeasible` and `limited`. Inferred entries are summarised by default. Getting reports to the agent is phase 0b's job. |
| Quality | `QUALITY_PARAM`, `qualityTier(v)`, `qualityDetail(tier, { sketch, play, render })` | SKETCH, PLAY and RENDER change detail, never decisions: the same onsets, the same reports. |
| Common params | `IDENTITY_PARAM`, `AGE_PARAM`, `PERFORMER_PARAM`, `RECORDING_PARAMS`, `VARIATION_FX` | Shared parameter specs (`identity`, `age`, `performer`, `distance`/`position`/`width`/`air`) and the `var` note fx. |

`packages/device/test/fixtures/instruments.ts` holds five small instruments built only from the library: `struck`, `string` (the reference), `bowed`, `wind` and `section`. They pass `checkDevice` and the whole kit, and serve as worked examples.

### Notes for device authors

- **Sound on the note-on sample.** `checkDevice` requires the first non-zero output on the exact note-on frame. A waveguide's first output arrives one travel time later, so mix in a little of the excitation itself, as the fixtures do (`wg.process(e) + 0.2 * e`). That is the contact sound of the hammer, pluck or bow.
- **`at(frame)` hook.** `DeviceProcessor.at?(frame)` is new in 0a. The core calls it with the absolute frame of the events about to be applied, just before each one. Use it to give `StableVariation` (or anything else) event times that do not depend on the block size.
- **Pages hold at most four params.** The protocol rejects bigger pages, so split `RECORDING_PARAMS` and the like across pages.
- **Determinism across engines.** Identity hashing is integer arithmetic and bit-exact everywhere. Audio is bit-exact within one JavaScript engine. Between Node and Chromium it is not: `Dispersion.fit` is a golden-section search, and a near-tie in one of its comparisons resolved differently, moving the fitted coefficient by 4e-9 (the final bracket width) and a waveguide's output by about 5e-7. That is the same sound, but not the same bits. The e2e smoke test checks that the difference stays below 1e-5 (−100 dB).

### Stable variation

The protocol has no song position: `ctx.frame` is a free-running audio clock. Seeding a note by its frame would change the whole song's variation whenever playback starts somewhere else. Instead, `StableVariation` seeds each note by its distance in milliseconds from the start of its phrase, where a phrase starts after at least `restSeconds` with no onsets. The seed also covers the note number and identity, and an explicit `VAR` fx overrides it.

So the same song plays the same way from any start point that is at the start of a phrase. Editing, adding or removing one note leaves every other note's variation alone. One exception: an edit that opens or closes a rest of `restSeconds` or more moves the notes of that phrase. Seeding by song position or note identity needs a protocol change and is deferred.

## The verification kit (`@wubl/device/verify`)

```ts
import { verifyInstrument } from '@wubl/device/verify';
it('passes the kit', () => {
  const r = verifyInstrument(definition, { note: 48 });
  expect(r.checks.filter((c) => !c.ok)).toEqual([]);
});
```

`verifyInstrument(def, options)` runs every check below. Each check is also exported on its own, and every check returns `{ name, ok, detail, metrics }`.

| Check | What fails it |
|---|---|
| `checkDeterminism` | Two renders of the same passage that differ. |
| `checkBlockSizes` | Output that changes with the block size (128, 1024, 37, or a ragged mix from 1 to 2048 frames, against 512). |
| `checkClockOrigin` | Output that depends on where the audio clock started. |
| `checkVelocityCharacter` | Velocities 0.2, 0.5 and 0.9 that, once matched for loudness, differ by less than `minDb` in spectrum and envelope: velocity must change the character, not just the volume. |
| `checkMemory` | A note right after another that sounds exactly like one from silence (a physical instrument remembers). |
| `checkIdleSilence` | Anything other than exact zero before the first note, or a tail that has not fallen below −120 dBFS. |
| `checkStableVariation` | Editing or removing one note changes the others. Physical memory is told apart from reseeding. Devices whose performer carries state forward (breath, bow direction) pass `carriesState: true`. |
| `checkStability` | Non-finite or runaway output under a seeded fuzz of dense notes and parameter jumps, or failure to recover. |
| `checkStateRoundTrip` | `state.get` then `state.set` mid-render, on a fresh instance, that does not continue identically. |

The kit also exports what the checks are built from: `DeviceSession` (drives a device core with any block sizes and clock origin, with `getState`/`setState`), `renderDevice`, `withParams`, and analysis helpers (`rms`, `peak`, `toDb`, `bandPower`, `character`, `characterDistance`). Wall-clock budgets stay in `checkDevice` (`@wubl/device/conformance`), which runs in the timed vitest project.

![Velocity character](foundation/velocity-character.png)

## Scaffolding

- **Device stubs:** `devices/{gut,skin,bow,breath,brass}` each have a `package.json` and a README. With no `src/main.ts`, they are not bundled.
- **e2e:** `node tests/e2e/instruments.mjs [id]` runs every `tests/e2e/instruments/*.mjs`, or one by id, against one studio preview server (`WUBL_PORT` honoured) and one headless Chromium. A test file exports `title` and `run({ url, root, browser, check, open })`. `open(query?)` returns `{ page, errors, context }` for a fresh studio with every device streaming. The runner is part of `pnpm test:e2e`. The first test, `foundation`, loads a runtime module built from the library through the `wubl` global, plays it, and checks that the library computes the same numbers in the browser as in Node.
- **Rendering:** `scripts/instruments/lib.ts` renders a device through the protocol to a 16-bit WAV, an MP3 and a log-frequency spectrogram (MP3 and spectrograms need ffmpeg). Device scripts import from it and run through `node scripts/instruments/run.mjs <script.ts> [args]`, which bundles them with esbuild, because Node's type stripping refuses parameter properties. `scripts/instruments/foundation-plots.ts` makes the figures on this page, headless.

![OrganicModulator against white noise](foundation/organic-vs-noise.png)

![A struck ModalBank](foundation/modal-strike.png)

[`foundation/modal-strike.mp3`](foundation/modal-strike.mp3): the `struck` fixture playing one bar at three velocities, a rolled chord and repeated strikes on a ringing bar. Nobody has listened to it yet.
