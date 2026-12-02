# MVP and roadmap — step 1 of 4

> **Execution status (Dec 1 2026): MVP built. Awaiting your hands-on check ("I can make music").**
> Evidence: `pnpm test` (engine, protocol, SDK, every device's conformance) and `pnpm test:e2e`. The latter runs headless Chromium with real sandboxed frames, kehto routing and the worklet.
>
> | Acceptance | Result |
> |---|---|
> | 1 open, no account; devices bundled or by napplet address | yes; a real published napplet resolves and is verified by kehto, and non-devices are stopped after 8 s with no hello |
> | 2 session 8 × 8, instrument + 0–2 FX | yes; 24 devices (8 × poly→delay→reverb) stream |
> | 3 step sequencer + piano roll, 1–16 bars | yes |
> | 4 quantised clip/scene launch, tempo 20–300, swing | yes; onsets are sample-exact through export (every gap exactly 24000 frames at 120 bpm) |
> | 5 computer keyboard + Web MIDI into the selected track | yes; Web MIDI is untested on hardware |
> | 6 four colour-coded encoders drawn from the device's declaration | yes |
> | 7 mixer: volume, pan, mute, solo, master meter | yes |
> | 8 save/load locally, export WAV | yes; autosave survives a reload, files round-trip, and two exports are byte-identical |
> | 9 three first-party devices | five (drums, poly, fx-filter, fx-delay, fx-reverb), plus acid, built by an agent from the skill alone |
> | 10 skill + template; a new device adopted without shell changes | yes (`skills/build-device`; acid proved it) |
> | Performance | 0 underruns over 30 s at the 40 ms horizon with 24 devices while views switch and encoders turn; no main-thread task over 50 ms |
>
> **Where the build differs from the plan (said plainly):**
> - **Drums are synthesised,** not a sample kit.
> - **The keymap moved** to avoid collisions: piano on the Z/A rows (tracker style), encoders as hold Q/W/E/R + ↑/↓, mute/solo on Shift+M/S, and ENTER on an empty slot creates a clip.
> - **Not built yet:** ~~the tracker view, the `/` command finder, record-quantise and recording live notes into clips~~ — all built in the pane-shell pass (Dec 2 2026). The timeline and the DECK pane ([#1](https://github.com/sandwichfarm/wubl/issues/1)) followed (Dec 2 2026). Still open: editor grids other than 1/16, per-clip swing, automation lanes on the timeline.
> - **The LIVE readout** shows ~75 ms in headless runs at the 40 ms horizon, because it includes the output device's latency. The 31–51 ms figure was scheduling lead only.
> - **Only measured in headless Chromium.** Firefox, Safari, background tabs, real audio hardware and Web MIDI devices are untested. The 8 ms long-task rule is only checked at the browser's 50 ms long-task granularity.
> - **Device frames share one renderer process.** A hung device starves the others until the watchdog stops it (~1.5 s).
> - Devices loaded by address get kehto's default domain set, which is inert because the shell provides no relays, signer or network.
> - The NAP-INC spec questions went to napplet/naps **Discussion #161**, because issues are disabled there.

> Name: **wubl**. Status: **approved 2026-12-01**. MVP as written; audio model **B** (render-ahead PCM over INC channels); spike approved alongside mockups.
> Process: **MVP** → mockups → architecture (decision matrix) → execute. Each step pauses for approval.

## What we are building

A malleable, Ableton-Live-shaped music workstation that is a NIP-5D shell composed from kernl
(`@kernlize/*`) and kehto (`@kehto/*`). Every instrument and effect is a sandboxed, nostr-agnostic
**device napplet** that speaks NAP-INC to the shell. The shell owns time, mixing and the UI chrome,
and reshapes itself around whatever devices are loaded. It feels like OP-1 × M8 × Live: loud colour,
four encoders, cursor-grid navigation, session clips.

## The MVP, in one sentence

> You open it in a browser, drop a drum device, a synth and an effect onto tracks, program patterns,
> launch clips and scenes in time, tweak every device live from keyboard or mouse, mix, save, and
> export a WAV. In other words, you can make a track.

### Acceptance test ("I can make music")

1. Open the app. No account or relay is needed; devices come bundled and also resolve from a napplet address.
2. Session view: **8 tracks × 8 scenes**. Each track has one instrument device and 0–2 effect devices.
3. Step sequencer (drums) and piano-roll (synths) clip editors, plus a 1–16 bar clip length.
4. Clip and scene launch, quantised to the bar, with a global tempo (20–300 BPM) and swing.
5. Play notes live from the computer keyboard (and Web MIDI if present) into the selected track.
6. Device parameters on four colour-coded encoders (OP-1 style); the shell draws them from the device's declaration.
7. Mixer: volume, pan, mute, solo, master meter.
8. Save and load a project locally. Export the current scene loop, or the scene sequence, to WAV.
9. Ships with **three first-party device napplets**: `drums` (sample kit), `poly` (subtractive synth), and `fx` (filter, delay, reverb).
10. Ships with a **skill and template** with which a third party (or an agent) can build a new device napplet and see it adopted by the shell without shell changes.

### MVP priorities mapped to deliverables

| You said is important | MVP deliverable | How we know it's done |
|---|---|---|
| Timing and accuracy | Shell-owned sample clock and lookahead scheduler. Every event carries a sample timestamp, and nothing plays "on message arrival". | Offline render test: note onsets land on the computed sample (0 samples jitter for sequenced notes). 10-minute run with no drift versus the ideal grid. Quantised launch lands exactly on the bar. |
| Performance | AudioWorklet mix engine, zero allocation in the audio path, bounded INC traffic, a "studio" guard profile | 8 tracks × (instrument + 2 FX) with no dropouts while the UI is being used, measured by an underrun counter. UI at 60 fps. Live key-to-sound latency: **measured by the spike at ~31–51 ms typical, ~161 ms to survive 100 ms stalls**, not the ≤ 30 ms first guessed; see `docs/01-architecture.md` D5. |
| Core engine | Transport, clock, scheduler, clip/scene model, mixer, render graph, offline render, project format | Pure engine package with its own test suite, runnable headless (offline render) |
| Design philosophy | `DESIGN.md`: principles, visual language, interaction grammar, device-adaptation rules | You approve the mockups, and the shell follows the doc |
| Skills to build napplets for this shell | `skills/build-device/SKILL.md`, a device template, a device SDK (thin, over `@napplet/shim`) and a conformance harness | A new device built only from the skill loads and plays, and its controls appear in the shell |

### Explicit non-goals for the MVP

Social anything. Nostr beyond resolving napplets. Arrangement/timeline view. Audio recording.
Automation lanes. Time-stretch/warping. VST/AU binary hosting. Collaboration. Mobile layout (it should
not break, but is not designed for). A plugin store UI (address paste and bundled devices only).

## Decision that shapes everything: where does a device's audio come from?

What I verified before proposing anything:

- **NAP-INC** (merged, `napplet/naps@377bf93`) gives topics and point-to-point **channels**. Channels
  are "pre-authorised, for sustained data streams", validated once on open. The wire carries no
  timestamps; payloads are `any`.
- **No NAP covers audio routing or shell-hosted DSP.** `worker` (draft, NEEDS WORK) is JSON-only with no
  shared memory or transferables. `media` is playback session control, and `capture` is finite mic
  recording. Under the track rules, anything else is a **spec gap**.
- **kernl's applet CSP is fixed.** It is `script-src 'unsafe-inline' 'wasm-unsafe-eval'` with
  `worker-src 'none'`, so a device frame **cannot load an AudioWorklet** (no blob: or data: modules).
  It can still use built-in Web Audio nodes and main-thread JS or WASM. D-003 forbids loosening the sandbox.
- **kernl's guard classes `inc.*` as `control`.** Such traffic is never deferred when hidden (good), but is rate-limited to
  12/s focused and 3/s unfocused in `strict`. A DAW needs a custom "studio" limits profile for INC.
- `@kernlize/core` 0.31, `@kehto/runtime` 0.31, and `@napplet/shim` 0.43 are published on npm, so a separate repo can consume them.

The options:

| | A. Each device plays its own audio | B. Render-ahead PCM over INC channels | C. Shell hosts device DSP | D. Declarative device graphs |
|---|---|---|---|---|
| How | Each frame has its own AudioContext. INC carries notes and params only. | Each device renders audio blocks ahead of time, from timestamped events, in its own frame (JS or WASM), and streams PCM to the shell over an INC channel. The shell mixes them in its AudioWorklet. | The device ships WASM DSP. The shell runs it inside its own AudioWorklet. | The device sends a graph description (oscillators, filters, envelopes, samples) as data. The shell's engine instantiates it. |
| In spec today | yes | **yes. This is exactly what INC channels are for.** | **no (spec gap; needs a new NAP)** | yes (data over INC) |
| Timing | poor (N clocks drift, no shared transport) | **sample-accurate for sequenced notes**; live play pays the render-ahead horizon (first guess ~30–60 ms; **measured ~31–161 ms**, see architecture D5) | sample-accurate, lowest latency | sample-accurate |
| Mixing / FX chains / export | no shared bus, no FX on instruments, no export | yes; deterministic offline export | yes | yes |
| Device freedom | full | **full (any JS/WASM DSP)** | full | limited to the engine's vocabulary |
| Tests NAP-INC for real | weakly | **heavily: sustained binary streams, channels, backpressure** | barely | moderately |
| Risk | dead end | throughput and jank of PCM over the kehto router; main-thread render in frames | security review plus a protocol proposal; code in the shell's origin | engine scope creep |

**Recommendation: B is the device model, with the clock, scheduler and mixer in the shell's AudioWorklet.**
It is fully on-spec, it keeps devices free to run any DSP, it gives sample-accurate sequencing and
deterministic export, and it is the most honest stress test of NAP-INC. The one weakness is live-play
latency, which equals the render-ahead horizon. It is measurable and tunable, and C is the forward path. C
becomes a NAP proposal (e.g. "NAP-DSP") once the MVP shows where B hits its ceiling. D is kept as a
possible later convenience ("patch" devices), not the foundation.

**Proposed de-risking:** a throwaway spike, run in parallel with the mockups, on a kehto/kernl shell
with 8 device frames, each streaming stereo PCM blocks over INC channels into an AudioWorklet. It
measures throughput, underruns, horizon versus glitch rate, payload encoding (typed array versus
JSON-safe), and guard interaction. Its numbers feed the architecture decision matrix in step 3.

## Roadmap

### Pre-execution (approval-gated)
1. **MVP and name** (this doc)
2. **Mockups**: session grid, device rack with four encoders, clip editors, mixer, the shell adapting to devices, and the colour/type system
3. **Architecture**: package layout, engine, INC device protocol (topic and channel conventions), the guard "studio" profile, project format; decision matrix with forward compatibility (C/NAP-DSP, WORKER, native wrappers), and spike results

### MVP execution milestones
- **M1 Engine core**: clock, transport, scheduler, clip/scene model, AudioWorklet mixer, offline render, timing test harness
- **M2 Shell**: composition over kernl/kehto, mounting device napplets, the studio guard profile, INC router hooks, bundled devices
- **M3 Device protocol and SDK**: parameter declaration, event and PCM block contract on INC channels, capability/version handshake, conformance harness
- **M4 First-party devices**: `drums`, `poly`, `fx`
- **M5 Session UI**: grid, launch, clip editors, encoders, keyboard-first navigation, computer-keyboard and Web MIDI input, mixer
- **M6 Persistence and export**: project save/load and WAV export
- **M7 Skills**: build-a-device skill, template, docs; proved by building a fourth device from the skill alone
- **M8 Polish and performance pass**: profiling, design pass, and the acceptance test above

### After the MVP (forward compatible, not committed)
- ~~Arrangement view~~ (built, #1), automation lanes, audio recording (NAP-CAPTURE), sample import (NAP-FS)
- Modulator devices (LFO/envelope napplets driving other devices' parameters over INC)
- MIDI-effect devices (arpeggiator, chord, generative) as pure INC event transformers
- **NAP-DSP proposal** (option C) for zero-latency shell-hosted WASM DSP; device offload via NAP-WORKER
- Device discovery and publishing via the napplet catalog; device presets
- "Runs anywhere" packaging: desktop (Tauri), installable PWA, a hardware-controller mapping layer
- Collaboration and sharing (explicitly last)

## Name

What I checked (Dec 1 2026): unscoped npm name; whether `<name>.run`, `.fm`, `.app` and `.com` resolve in DNS
(this indicates registration but does not prove it); exact-name GitHub repos; and no collision in `sandwichfarm`.

| Name | Why | npm | DNS resolving | exact GitHub repos |
|---|---|---|---|---|
| **knobl** | knob + the kernl "-l". The encoder is the instrument. | free | .com only | 0 |
| **patchl** | patch (synth patch, patch bay, napplet patches) + "-l" | free | none | 0 |
| **wubl** | funky, loud, short | free | .com only | 1 |
| **looml** | loop + loom (weaving devices together) + "-l" | free | .com only | 1 |

I lean towards **knobl**. You can also propose your own; I will run the same checks.
