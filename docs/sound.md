# Sound commissioning

An agent that cannot make arbitrary audio itself can still write a sound brief, commission it from a generator, measure and hear the candidates (alone and in the song), refine one, adopt it into the sample library and play it on a sampler. The musician does all of this in SAMPLES › GENERATE and SAMPLES › COMMISSIONS. Issue [#69](https://github.com/sandwichfarm/wubl/issues/69).

**The rule throughout: generate sounds and playable instruments, not finished songs.** A generated sound is a *candidate* until someone adopts it, and nothing changes the song until a sound is mapped.

## How it fits the existing studio

| Concern | Reused | New |
|---|---|---|
| Agent tools | `AgentTool`, `runTool` (modes, locks, proposals, one undo step per call), WebMCP and the desktop MCP adapters, `attach()` media (gated per model by #74) | `sound` tool, `apps/studio/src/agent/tools-sound.ts` |
| Audio storage | The content-addressed sample store (`samples.ts`): dedupe, budget, IndexedDB | `SampleInfo.candidate` (hidden until adopted), `SampleInfo.generated` (provenance) |
| Analysis | `characterise` (pitch, envelope, brightness, noise floor…), `loudness`, `stereo`, `onsets`, `masking`, `compare` | `sound/validate.ts`: true peak, DC, clipping, noise floor dB, pitch stability, truncated tail, loop points; checks against the brief |
| Editing | `editSample` (trim, fades, pitch keeping length, normalise) | provenance carried through every edit (`processing_history`) |
| Sampler | keymaps (`setKeymap`, `mapSamples`), the bundled sampler | zones from a multisample's known roots, velocity layers and round robins; `withLayer` (a new track copying a track's notes) |
| Rendering | `ears.render` (offline, stems), the variant swap pattern (`history: false`, restored in `finally`) | `compareInContext` |
| Credentials | the agent key vault (AES-GCM, sealed per id) | provider keys sealed as `sound:<id>` |
| Permissions | agent modes (`guard.ts`), locks, proposals | `sound/policy.ts`: providers, remote, audio sharing, costs, limits, approvals |

## The workflow

```
brief ──estimate──▶ feasibility, cost, time (no job created)
  │
  └─commission──▶ awaiting_approval? ─▶ queued ─▶ generating ─▶ downloading ─▶ analysing ─▶ ready | partially_completed
                                                                                    (or failed / cancelled / expired)
candidate ─▶ preview · analyse · validate · compare (alone / in the song)
          ─▶ refine (new linked commission) · correct (a fixed copy beside it)
          ─▶ adopt (library) ─▶ map (keymap or layer track: one undoable step)
          ─▶ reject (audio deleted unless something uses it)
```

`commission` returns at once with a job id. Generation runs in a bounded background queue (`max_concurrent`, default 2), off the agent's turn and off the audio thread. When a job the agent started finishes, the next result of *any* tool carries `sound_events: [{ job, status, summary }]`, so the agent never has to poll. `status` with `wait_seconds` can also wait for one.

## Providers

`apps/studio/src/sound/provider.ts`:

```ts
interface SoundProvider {
  id: string; name: string;
  capabilities(): Promise<SoundCapabilities>;
  estimate?(r: SoundRequest): Promise<SoundEstimate>;          // { cost | null, unit, seconds, basis }
  submit(r: SoundRequest, signal?: AbortSignal): Promise<ProviderJob>;
  status(jobId: string): Promise<ProviderJobStatus>;           // queued | generating | completed | partial | failed | cancelled
  results(jobId: string): Promise<GeneratedAudio[]>;           // bytes + format (+ model, seed, zone)
  cancel?(jobId: string): Promise<void>;
  refine?(r: SoundRefinement, signal?: AbortSignal): Promise<ProviderJob>;
  resumable?: boolean;                                          // jobs survive a reload on the provider side
}
```

Capabilities say *how* each feature is met: `native` (enforced), `prompt` (asked for in words, nothing guarantees it) or `none`, for `text_to_audio, audio_conditioning, pitch, duration, seed, negative_prompt, variations, multisample, refinement, cancellation, loop`. `feasibility()` turns that into an outcome per wish: `guaranteed`, `corrected-after` (wubl measures and can fix it afterwards, e.g. retune a clearly pitched sound), `requested-only` or `unsupported`, plus blockers. A provider that only reads "D♯4" in a prompt never reports pitch as guaranteed.

| Provider | Where | Cost | Pitch | Seed | Audio in | Licence | Verified |
|---|---|---|---|---|---|---|---|
| `wubl-procedural` | this machine | free | native (lower partials tuned; measured ±2 cents) | native | no | own (wubl's code synthesises it) | yes |
| `elevenlabs` | ElevenLabs API | 40 credits/s × length × candidates | prompt only | none | no | unknown (the API states none) | **no**: needs a key |
| HTTP sound server | any URL | as the server estimates | as the server states | as stated | if the server takes it | as the server states | protocol tested with mocks only |

**wubl procedural** (`sound/procedural.ts`) is not a neural model. It reads the material and mallet words (ceramic, porcelain, wood, metal, glass, skin, string; felt, soft, hard) and synthesises struck sounds by modal synthesis. Sustained tones are additive, and textures, foley, risers and falls are shaped noise. Loops are a bar pattern at the brief's tempo. Pitch, length, attack, decay and seed are exact and it repeats for a seed, but its timbres are limited. It makes the whole workflow usable offline and gives the tests real audio. It is not meant to replace a generative model.

**ElevenLabs** (`sound/remote.ts`): `POST https://api.elevenlabs.io/v1/sound-generation?output_format=wav_48000` with `xi-api-key`, body `{ text, duration_seconds (0.5–30), prompt_influence, loop?, model_id? }`. Each candidate is one request. The negative prompt is folded into the text, since the API has no separate parameter. A 401, 402 or 403 stops the remaining requests. Browser CORS is not documented: if the page cannot reach the API, the error says so.

**HTTP sound server**: put any model or specialist agent behind six JSON endpoints:

```
GET    /capabilities                → SoundCapabilities
POST   /estimate   { request }      → { cost, unit, seconds, basis }
POST   /jobs       { request }      → { id, estimated_seconds? }     (Idempotency-Key header: never charge twice)
GET    /jobs/{id}                   → { state, completed, requested, progress?, error? }
GET    /jobs/{id}/results           → { results: [{ index, format, data (base64) | url (same origin), model?, seed?, zone?, error? }] }
DELETE /jobs/{id}                   → cancel
```

The request is the brief plus the exact `prompt`/`negative` text, `count`, `duration_seconds`, `seed` and `idempotency_key`. It carries `conditioning.wav_base64` only when audio sharing is allowed. Answers are untrusted: capabilities are parsed defensively, job ids are pattern-checked, result URLs must be on the server's own origin, and nothing a server returns can do more than become a candidate.

### Configuring providers

An HTTP estimate can send the same brief and reference audio as generation. Both requests check the current provider, remote and audio-sharing permissions. When permission is missing, a draft still shows feasibility locally and leaves the price unknown. For HTTP providers, only a loopback address such as `localhost`, `127.0.0.1` or `[::1]` can qualify for local execution. Local requests refuse redirects.

SAMPLES › GENERATE › PROVIDERS. Remote providers are off until the musician turns on **allow remote** and enables the provider. Keys are sealed by the agent's key vault (AGENT › KEYS) when it is on. They are opened just before each request, never stored in a project, a commission, a log or a tool result, and stripped from error text (`scrub`).

## Permissions, costs and modes

Settings are the musician's (localStorage `wubl.sound`); the tool has no action that changes them.

| Rule | Default |
|---|---|
| Enabled providers | procedural only |
| Local only / allow remote / allow audio sharing | off / off / off |
| Max cost per request, per project (per unit) | not set |
| Pre-approved budget per project (per unit) | 0: every paid request asks |
| Auto approve sample commissions | off: a request that would wait is approved at once in your name (the cost limits above still refuse) |
| Max candidates (a multisample counts every zone) / max seconds / max refinements | 8 / 30 / 6 |
| Concurrent jobs / timeout | 2 / 180 s |
| Candidate storage / keep unadopted | 64 MB / 7 days |
| Require a known licence | off |
| Keep briefs and prompts in provenance | on |

| Mode | `sound` may |
|---|---|
| SUGGEST | providers, estimate (draft briefs), status, list, preview, analyse, validate, compare |
| ASSIST / COLLABORATE | commission within the limits; paid or unknown-cost requests wait for approval; `map` is guarded like any edit (ASSIST: only picked tracks; COLLABORATE: a proposal) |
| AUTOPILOT | the same, and adopt and map directly. **Paid requests still wait** unless they fit the pre-approved budget; an unknown cost always waits. Auto approve, when you turn it on, lets both go ahead in every mode. |

An agent's request that waits shows in the agent chat as a card, right after the call that made it: provider, size, cost, the reason it waits, the prompt behind PROMPT, and APPROVE and CANCEL. The card reads the same commission SAMPLES › COMMISSIONS shows, so deciding in either place settles both. Its checkbox, **Auto approve sample commissions**, is the same setting as SETTINGS › Sound › Auto approve and SAMPLES › GENERATE › auto approve. With it on, the card still appears, settled as AUTO-APPROVED, so the spending stays in view. The card is one in-chat action (`apps/studio/src/chat-actions/`); an agent can offer one, and only the musician's click can take it.

Locks hold in every mode: `map` onto a locked track is refused. A layer is a new track, so a locked original stays as it was. A lock on the arrangement refuses the layer too.

## Measuring and validating

Each candidate is measured like any sample (`characterise`), and `measureExtra` adds the delivery checks. `validate` compares the measurements with the brief and keeps measurements and judgements apart:

- each check is `pass`, `fail`, `uncertain` or `not_applicable`, and marked `hard` (the brief asked for it) or a preference;
- pitch is checked only when the brief asks for one (±25 cents). A reading with confidence under 0.7 or tonal under 0.4 is `uncertain`, never a fail, and an octave error is reported as possibly the detector;
- noise fails only when the brief says `no_background_noise`; otherwise it is reported as a fact;
- `artistic_character` is always `requires_judgement`;
- suggested fixes (retune by cents, trim silence, fade a cut tail, normalise a clipped one) are applied with `correct`, which makes a *new* candidate linked to the original. The delivered audio is never overwritten.

## Hearing in context

`compare` with a `range` and a reference `track` renders the passage as it is. It then renders it once per candidate, either layered (a temporary track copying the reference track's notes and playing the candidate) or replacing the reference instrument, and puts the project back (`project_restored: true`). With `loudness_match` (the default) every candidate plays at the first one's loudness. Per candidate it reports the level relative to the reference track, change in mix loudness and true peak, the band balance change at matched loudness, width and crest change, masking against the other stems, rhythm alignment (median onset offset) and a mono check. Nothing picks a winner.

## Provenance and licence

Adopting writes `SampleInfo.generated`:

```json
{ "origin": "generated", "provider": "wubl-procedural", "model": "wubl-procedural/1", "commission_id": "snd_0001", "candidate_id": "snd_0001_02",
  "parent_candidate": null, "seed": 827461, "generated_at": "2026-12-16T…", "license": "own", "commercial_use": "yes", "attribution_required": "no",
  "license_basis": "synthesised on this machine by wubl's own code from your brief", "content_hash": "sha256:…", "brief": { … }, "prompt": "…", "processing_history": [] }
```

The licence comes only from what the provider states. ElevenLabs' API states none, so its sounds read `unknown`, and ABOUT gets no licence. Edits add to `processing_history` and update `content_hash`.

## Storage and cleanup

Candidates are ordinary content-addressed samples, so a duplicate delivery is stored once. Rejecting deletes the audio unless something refers to it. Cleanup also expires unadopted candidates after `keep_days` and trims to `candidate_storage_mb`. It checks the open song, its undo and redo history, its variants, every saved project and version, and edit copies, and never deletes audio any of them uses. Adopted sounds are library samples, deleted only with `sample delete`. Generated audio is stored locally like any sample. A project refers to it by hash, so a project file opened on another machine needs the sample exported with it, as for imported samples.

## Example commissions

```json
{ "action": "commission", "provider": "auto", "type": "pitched-one-shot", "name": "Hollow Porcelain",
  "description": "Softly struck porcelain-and-wood percussion, felt mallet, intimate and warm, minimal low-frequency energy.",
  "character": ["warm", "soft", "hollow"], "root_note": "D#4", "duration_seconds": 1.5, "attack_ms": [2, 25], "decay_ms": [600, 1400],
  "dry": true, "isolated": true, "candidates": 4, "seed": 827461,
  "context": { "include_tempo": true, "complement_tracks": [1], "avoid_masking_tracks": [3] } }
```

```json
{ "action": "refine", "candidate": "snd_0001_02", "instruction": "softer attack, shorter decay, less metallic resonance",
  "preserve": ["fundamental pitch", "material character"], "changes": { "attack_ms": [15, 30], "decay_ms": [500, 900] }, "candidates": 3 }
```

```json
{ "action": "commission", "type": "multisample", "name": "Hollow Porcelain", "description": "porcelain and rosewood, soft felt mallets",
  "root_notes": ["C3", "F#3", "C4", "F#4", "C5"], "velocity_layers": [0.25, 0.55, 0.85], "round_robins": 2, "dry": true }
```

```json
{ "action": "map", "candidates_ids": ["snd_0001_02"], "layer_with": 4, "gain_db": -6 }
```

## Implementation report

The §18 scenario runs headless in `tests/e2e/sound.mjs` (38 checks, all passing; transcript `docs/sound/demo.json`). It builds a throwaway project in a fresh browser profile: 112 BPM, D# minor brief, wood kit, sub, felt piano, pad and a prism pluck. Then it drives the `sound` tool exactly as an agent would, over the stub WebMCP:

| Step | Result |
|---|---|
| 1–2 providers, estimate | `wubl-procedural` ready, local, free; the estimate cost 0 and made no job |
| 3–4 commission, keep working | answered in 1 ms with `generating`; `get_session` ran meanwhile |
| 5 receive | 4 of 4 candidates ready |
| 6 measure | all detected D#4, tuning 0 / +2 / 0 / 0 cents, attack 5 ms, decay 285–295 ms, peak −1.9 dBFS, no issues |
| 7 unsuitable | none failed validation, so the largest tuning error (+2 cents) was rejected: a weak test of judgement |
| 8 audition | isolated, loudness-matched (≈ −17.5 LUFS each); in the song layered on the pluck (bars 1–4): −8.1 to −8.3 dB relative to the pluck, +0.2 to +0.4 LU on the mix; project JSON identical afterwards (`project_restored: true`) |
| 9 refine | `seeded-regeneration`; 2 candidates at +3 / +4 cents, decay ≈ 180 ms, nested under their parent |
| 10–12 adopt, map, layer | new track 6 "PLUCK + porcelain wood D#4" plays the adopted sample; the pluck track is unchanged |
| 13 measure in the song | `render_preview`: master −17.7 LUFS, −4.7 dBTP; the layer stem −29.9 LUFS |
| 14 retain or revert | undo removes the layer track, redo brings it back |
| 15 reopen | after saving and reloading the page: the layer, the commissions, the lineage and `sample info` provenance (provider, commission, seed, licence own) |
| approval | with a remote provider allowed and a dummy key, the agent's request waited for approval (≈ 33 credits); cancelled without being sent |
| credentials | the key appears in none of the 60 tool results |

![COMMISSIONS: candidates with measurements, a rejected one, and a refinement nested under its parent](sound/commissions.png)


### Completed and verified

- The workflow end to end on real synthesised audio, as above: commission, background generation, measuring, validation, isolated and in-song comparison with the project restored, refinement with lineage, adoption with provenance, mapping as a layer track, undo and redo, and recovery after a reload.
- Unit tests (`apps/studio/test/sound*.test.ts`, 68): briefs, capabilities and feasibility, procedural pitch (±10 cents under `characterise`), the WAV decoder, the job lifecycle (partial completion, provider failure, timeout, cancellation, retries, no repeated paid submit, duplicates, recovery, project association, cleanup that never deletes used audio), the policy rules (SUGGEST, paid approval even in AUTOPILOT, unknown cost, remote and audio sharing, limits, no self-approval), validation verdicts, and key scrubbing and origin checks.
- Parity: every action has a row in `docs/parity.md`; approving a paid request is the musician's alone.


### Implemented, not verified against a real external service

- **ElevenLabs**: request shape, cost estimate, error handling and key scrubbing are tested against a mocked `fetch` built from the published API reference (2026-12). No request has been made to the live API from this branch (no key). Whether the browser may call the API directly (CORS) is not documented and is untested.
- **HTTP sound server**: tested against mocks. No real inference server implements it yet.
- **Audio conditioning**: the plumbing works (WAV bytes are sent only when allowed), but no provider here can hear audio. Refinement on the procedural provider is `seeded-regeneration`, not audio-conditioned.

### Known limitations

- The procedural generator's timbres are limited (modal, additive, shaped noise), and its description reading is word matching.
- Commissions started before a song is first kept as a project move to it when it is kept, but only those made in the same page.
- Nobody has listened to the sounds yet: the demo measures them, it does not hear them. `preview` with attached audio was not exercised (the stub passes JSON only).
- Measuring runs on the main thread, one candidate at a time (as for imported samples). Large multisamples take a while.
- The ElevenLabs cost is the published rate with a set duration. Without one the cost is unknown, so the request always waits for approval. The actual charge is not read back.
- Cancelling a running remote request cannot refund work already done; the reply says so.

### Remaining work

- Phase 3 in full: timbral-similarity validation across a family, regenerating individual failed zones, cross-project instrument libraries, objectives over a commission.
- Phase 4 (other specialist agents): not started, as the issue asks.
- Reusable generation presets (saved briefs).
- A real hosted or local model verified end to end; an open-model reference server for the HTTP protocol.

### Decisions to revisit

- Commissions and settings live in this browser profile, not in the project (as samples do). Moving a project to another machine moves neither.
- `sound_events` ride on the next tool result of any tool. A client that never calls another tool gets them from `status`.
- Read actions of `sound` run outside the undo transaction, so `compare` and `status wait` never hold it.
