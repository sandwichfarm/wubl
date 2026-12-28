# Architecture

## Current processor path

The [Rust engine](rust.md) schedules in absolute sample frames. Studio supplies the graph, inputs, mixer clock and an initial 40 ms render horizon. The browser AudioWorklet and native output callback consume scheduled audio. Guest code runs ahead of those callbacks. A 512-frame request across an instrument, inserts and buses keeps the same frame interval throughout. Offline export can group consecutive intervals for processors that explicitly support it.

| Component | Responsibility |
|---|---|
| [Standalone FLOW](https://flow.wubl.one/) | Versioned private sessions, work and results, signals, cancellation, credit and revocation. The [source lock](../vendor/flow.json) selects one [public source tree](https://github.com/sandwichfarm/flow) for host and tooling. |
| [Wubl audio profile](../site/dev/protocol/standalone.md) | The `wubl.audio/1` contract maps device controls onto signals and timed renders onto stereo little-endian Float32 work. Events keep absolute sample times. |
| [Device host](../packages/host/src/flow-mount.ts) | Creates an isolated HTML frame or a supervised Wasm worker, binds one private standalone FLOW session per instance and disposes resources on retirement. |
| [Studio](../apps/studio/src/audio/studio.ts) | Resolves the selected artifact, validates device capabilities, schedules and routes blocks, owns permissions and retires stale sessions. |

### Package boundaries

The independent FLOW package implements the port, negotiation, restricted document interpreter and compiled execution. It has no Wubl dependency. Wubl keeps device and application policy in workspace packages.

| Package | Owned decisions |
|---|---|
| [`@wubl/host`](../packages/host/package.json) | Select the binding, check pins, supervise it, own reservations and deliver validated blocks. [Channel recovery](../packages/host/src/restore-channel.ts) bounds retained messages and [reconciles unconfirmed events](../packages/host/src/sink-events.ts). The application chooses when to remount the device. |
| [`@wubl/protocol`](../packages/protocol/README.md) | Map audio semantics, validate complete intervals, check reports, prove sample bounds and choose the authorized spans. |
| [`@wubl/device`](../packages/device/README.md) and [the compiled device crate](../flow-guests/device) | Adapt the same controls and timed render calls to each guest. The [historical HTML adapter](../packages/device/src/legacy-binding.ts) translates older callbacks inside the frame. Individual processors implement their own DSP. |
| [`@wubl/engine`](../packages/engine) | Plan the graph and clock, sum in deterministic order and lend or consume exact sample ranges. |

Studio schedules a render and decides when no reader remains. It passes a semantic render and an ownership grant to the host. A device, project or port message cannot manufacture that grant or select a more privileged session.

For Workbench, Studio chooses the source and mounts it off the project graph. [`@wubl/host/audition`](../packages/host/src/device-audition.ts) owns the handshake, encoding, ready barrier and block matching for the test handle. A transferable Workbench stimulus is copied because later trials reuse its original samples. During normal playback, Studio delegates interrupted channel recovery to [`@wubl/host/recovery`](../packages/host/src/restore-channel.ts).

### Admission and reconfiguration

The [host](../packages/host/README.md) waits for one device introduction. FLOW's Ready opens a session. The audio profile's `ready` answers a particular `configure`. Every reconfiguration invalidates earlier work for that instance and any chain using it, including a result waiting for another stage. An old acknowledgement in the inbox cannot make the new configuration playable. Unrelated chains continue.

The [host queue](../packages/host/src/flow-queue.ts) holds up to 256 commands and charges at most 16 MiB, separately from FLOW session credit. A sample upload has one outstanding chunk. Controls and renders waiting for its acknowledgement keep their order. A cancelled request already sent to a guest continues to occupy its slot until the session retires it. Recovery preserves pending events and closes a route whose duplicate intervals make ownership ambiguous.

### One block from source to output

1. Establish the exact artifact, profile and projection once. Use a fresh generation and a bounded request table. The current binding negotiates separate buffers. Archived standalone HTML retains its approved packed or native carrier. Older Napplet HTML uses a native FLOW session through the guest adapter. Controls and work stay ordered.
2. The source renders into its destination. On the reviewed HTML path, that is a fresh zeroed allocation. Transfer the result to the host and validate its exact size, interval, generation, samples and any reports. A compiled guest writes into private linear memory. Its adapter copies the result out before re-entry, reusing a consumed carrier of the same size where possible.
3. Use a typed view of the accepted samples. Finish synchronous taps and reserve later reads before the final handoff. A whole fixed allocation with exclusive ownership can transfer to the next processor. An earlier reader borrows or receives an exact snapshot. Sidechains, dry blends, retry and recording still need stable data. A partial view cannot expose neighboring samples.
4. A finite summed main above ±4 needs a private copy for that ordinal. Only the same unchanged sample at the same position can return above the generated-audio limit. Retain the evidence through cancellation until true retirement. Do not retain it for ordinary bounded input.
5. Commit accepted audio and its reports in dependency order. A restricted document's pending paint additionally needs acknowledgment of the current job. Keep these bindings page-owned when synchronous acceptance is required. Edits invalidate stale work. No callback can restore a revoked generation.
6. Submit the completed interval to the worklet or native sink, or commit the exact offline row. A transport reply alone cannot establish that the mixer played the block on time.

The [implementation checks and application comparisons](../tests/bench/standalone/README.md) separate direct transfer from browser-internal copying, private interpreter or compiled memory boundaries, graph snapshots and final sink costs.

### Which bytes can run

`pnpm generate` builds the engine, [pinned runtime](../vendor/README.md), [Wasm guests and historical registry](../scripts/build-flow-guests.mjs), then the [HTML registry](../scripts/build-devices.mjs). Only the reviewed entries in [`scripts/device-registry.ts`](../scripts/device-registry.ts) receive application pins. The primary collection contains 50 HTML modules. Acid and Saturate also have independently pinned Wasm implementations. A compiled implementation shares the module’s position in the graph and can use a host-drawn surface. Switching implementations is explicit.

Only the application’s own pin for the exact bytes admits a direct build. An imported digest, project field or valid signature cannot grant that authority. Untrusted FLOW HTML uses the restricted single-document runner. Compiled guests undergo ABI and memory checks in an isolated worker. Studio owns motion consent and fullscreen. Torus receives authorized, frame-stamped controls and records the resulting scene movement.

[Surface permissions](../apps/studio/src/audio/torus-controls.ts) belong to the verified streaming handle. Studio revokes access on the original handle during recovery. The temporary queue cannot acquire these permissions. After the replacement channel sends a matching introduction, Studio can reattach fullscreen listeners. Motion requires fresh consent. Stopping a device cancels recovery and ends that guest’s lifetime.

A separately reviewed document and JavaScript processor can qualify as a pair for supervised worker execution. The opaque frame authenticates the worker and hands off its private channel. Ordinary processing bypasses the supervisor. The package limits this placement to four instances. Custom documents, historical pins and general signed modules cannot request it. Refusal ends that launch. A project continues to identify its original artifact.

Unpinned old projects keep the pre-FLOW built-ins they name. For an earlier standalone build, the [archive](../packages/host/src/archive.ts) verifies the saved address, protocol, projection and digest against its own approvals. Its compressed entries load on demand. The [archive inventory](../packages/host/history/README.md) records each version’s carrier and controls. The native Torus trial supports interaction only on a live track and predates Studio-mediated motion and fullscreen. The integrated native Torus retains both controls. A saved project that selects an earlier version does not automatically acquire the current version's optimized layout or execution policy.

A [signed Web manifest](tooling.md) with one uppercase `T=flow` selects standalone HTML under the [NIP-5D split proposal](https://github.com/dskvr/nips/blob/501b802fe1c8ec953f510ff8652bbbff3d1425b9/5D.md#protocol-selection). Wasm uses an immutable kind 1063 file event. A missing Web selector or one `T=napplet` selects the historical Web authoring interface. Ambiguous selectors fail before launch. A guest’s `transport` hint cannot change the selection.

[Publication checks](../packages/host/src/resolve.ts) verify the signed event, saved pin and original blobs before execution. A multi-file publication's aggregate digest can differ from its decoded index page. The [mount check](../packages/host/src/legacy-publication.ts) binds that page to the verified identity in memory. A saved copy retains the original event and bytes. Editing the HTML requires fresh admission as a separate source.

[Song import](../apps/studio/src/song-file.ts) binds [verified historical attachments](../apps/studio/src/audio/signed-devices.ts) before consulting the mutable address. For each attached version, the imported project and saved variants record the signed event ID, digest, protocol and projection on previously unpinned references. Explicit pins and prior refusals remain intact. Missing attachments leave address-only references discoverable. Damaged attachments cannot trigger discovery. See [signed module resolution](../site/dev/tooling/publishing.md#reopen-a-signed-module) for the rejection and re-export rules.

The [historical frame](../packages/host/src/legacy-supervision.ts) installs a guard and [guest adapter](../scripts/flow/README.md) before parsing the document. Older NAP-FLOW and inbound INC callbacks use one private native FLOW session. The adapter converts historical PCM inside the guest, waits for one matching reply and keeps reports with that result. There is no INC audio route. Kehto supplies sandbox policy helpers and an optional worker bridge. The device receives no general messaging service. Historical DOM scripts share browser rendering time and lack the strict interpreter’s execution budget. Among Napplet documents, only the original reviewed Torus on a live track retains its in-frame consent UI.

Projects preserve the chosen binding, projection, exact digest and applicable signed identity. Reopening checks the original bytes. An unavailable or incompatible version requires recovery or a deliberate fork. [Workbench](module-workbench.md) preserves editable source separately and offers an audition before switching a slot. See the [current architecture walkthrough](../site/dev/start/architecture.md) for scheduling and [tooling](tooling.md) for conformance.

## Original design and spike measurements

The remainder of this page records the initial INC experiment, its proposals and subsequent design notes. The INC channels, loopback endpoints and spike results below describe historical implementations. Use the [current processor path](#current-processor-path) above for runtime behavior.

> Status: proposed, awaiting approval. Evidence: `docs/spike-report.md` (spike, Dec 1 2026).
> Inputs: `docs/00-mvp-and-roadmap.md` (approved: MVP scope, audio model B), mockups v1 (approved).

## 0. What the spike proved, and what it changed

**Proved (raw kehto 0.31, Chromium):**
- 8 sandboxed device frames rendered ahead and streamed Float32 PCM over **real kehto INC channel routing** into the shell's AudioWorklet with **0 underruns**, across N 1–16, block size B 256–2048 and horizon H 20–100 ms, with no jank.
- **141/141 impulses landed on the exact sample.**
- Float32Arrays survive kehto routing bit-exact, which makes them the cheapest encoding (~0.013 ms/block).
- Shell main-thread load is 2–7 % at N=8.

**Changed (it contradicts what was approved, so it has to be stated plainly):**
1. **Live latency is ~31–51 ms with a well-behaved shell, and up to ~161 ms to survive 100 ms stalls. It is not ≤ 30 ms.** Event → audible ≈ H + B/sr + ~5 ms. Sequenced playback is unaffected, because it is sample-accurate and scheduled ahead. Playing live from the keyboard will feel late. See D5.
2. **All device frames share one renderer process.** A stall in one device starves all of them. A 100 ms stall makes every device underrun at H ≤ 60, and H=150 was clean. So we need per-device watchdogs, and we have to pick a horizon.
3. **kernl, as published, blocks the model.** The guard classes `inc.*` as `control`, with budgets of 3/12/27 msg/s for an unfocused applet. Devices are quarantined in 3–9 s, and there is no custom-limits API. The npm stack pins kehto 0.30.1, where instances of one device share a d-tag sender and can't be given channels. The firewall also rejects a shell-side sink.
4. **kehto has no host INC endpoint.** The spike faked one with a loopback session. kehto also rate-charges and silently drops channel emits, which conflicts with NAP-INC's "MUST NOT perform per-message validation after open".

**FX chains (measured):** each effect hop adds < 1 ms, so lead does not grow with chain depth (D5).

## 1. Shape

```
shell page (wubl)
 UI (Svelte, canvas hot widgets) ──intents──► Store (project state)
                                               │
 Engine (pure TS): transport · scheduler · clips/scenes · fixed-point musical time
   ▲ sample clock (worklet → port)             │ event windows [t, t+lead] per device
   │                                           ▼
 AudioWorklet mixer ◄── rings ◄── Block router ◄──► Device host (kernl kernel + wubl module)
   per-track gain/pan/mute/solo, meters,         │   NAP-INC channels (shell = host endpoint)
   underrun counter, master out                  ▼
                              device frames (sandboxed napplets, one shared process)
                              drums · poly · fx/filter · fx/delay · fx/reverb
                              render PCM blocks ahead from timestamped events
```

Render pacing is driven by the shell, not by device timers. The worklet's sample clock ticks the engine, the engine sends event windows, and devices render on receipt. This keeps background-tab timer throttling (1 Hz `setTimeout`) out of the audio path. It hasn't been tested on a real desktop yet, so it is a risk.

## 2. Packages (pnpm workspace in `sandwichfarm/wubl`)

| Package | Kind | Responsibility |
|---|---|---|
| `@wubl/engine` | pure TS, no DOM | musical time (fixed-point), transport, scheduler, clip/scene model, quantised launch, project format, deterministic offline render |
| `@wubl/protocol` | pure TS | device protocol messages, version and encoding negotiation, validators |
| `@wubl/worklet` | AudioWorklet | rings, mixer, meters, underrun counter, sample-clock publisher |
| `@wubl/device` | napplet-side SDK | `defineDevice({...})`: hello, params, render-on-receipt loop, channel handling, surface helpers |
| `@wubl/host` | shell-side | device host: mount, channels, block router, watchdog; the seam to kernl/kehto |
| `apps/studio` | the shell | UI, input (keys, Web MIDI), persistence, export |
| `devices/*` | napplets | drums, poly, fx-filter, fx-delay, fx-reverb |
| `skills/build-device` | skill + template | building a device; conformance harness |

## 3. Decision matrix

Scores run from 1 (poor) to 5 (best). Weights: timing ×3, performance ×3, core engine ×2, forward compatibility ×2, effort ×1.

### D-A · How wubl composes kernl (the decision the spike forced)

| Option | Timing | Perf | Engine | Fwd-compat | Effort | Weighted | Notes |
|---|---|---|---|---|---|---|---|
| **A1. Upstream first: fix kehto and kernl, consume them by local link until released** | 5 | 5 | 5 | 5 | 2 | **52** | Fixes are listed below. You are admin on kernlize/web, kehto/web and napplet/naps. wubl stays honestly "built on kernl", and the fixes benefit every kernl shell. The PRs follow those repos' AGENTS.md (specs first, 100 % coverage, slop gate). |
| A2. Build on kehto 0.31 directly, adopt kernl later | 5 | 5 | 5 | 3 | 4 | 48 | Fastest path to sound. We use `@kernlize/guard`'s CSP and frame lock but not its pipeline. Weakens "using kernl" for the MVP, and kernl's grants and consent are skipped for devices. |
| A3. Today's npm kernl (`relaxed`, B=2048) | 1 | 2 | 3 | 2 | 3 | 22 | Not viable. Only the message rate passes, and there is still no shell sink and no addressable instances. |

**Decided (your direction, Dec 1 2026): A2, standard kehto until further notice, with kernl adoption planned.** kernl has features wubl will need (grants, consent, firewall, secrets, resolution, window manager) that would cost too much maintenance to rebuild. So:
- wubl builds **no** kernl look-alikes. Where it needs one of those features before the switch, it uses the plain kehto primitive or defers the feature.
- Every kehto touchpoint sits behind `@wubl/host` (`DeviceHost`: resolve, mount, open channel, host endpoint, guard policy, revoke). Switching to kernl replaces that one package.
- The device protocol, engine, worklet and devices don't depend on kehto or kernl at all. Devices see only `@napplet/shim` plus NAP-INC.
- kernl's guard work (U4–U7) is in progress separately. wubl tracks it but doesn't depend on it.

Upstream changes A1 needs (each its own PR, and **none opened without your go-ahead**):

| # | Repo | Change |
|---|---|---|
| U1 | kehto (nice-to-have; the MVP uses the loopback seam) | First-class host endpoint: `runtime.registerHostEndpoint(id, { deliver })` (replaces the loopback hack) |
| U2 | kehto | Established channels are not rate-charged or silently dropped (aligns with NAP-INC "MUST NOT perform per-message validation after open"). If a budget is kept, it is separate and host-configurable, and overflow closes the channel with a reason instead of dropping silently. |
| U3 | kehto | INC topics don't require the `relay` grant |
| U4 | kernl | **In progress (your own agent on kernl, Dec 1 2026):** the guard becomes configurable and modular, and can be dropped entirely. wubl consumes it by local link and does not touch the kernl repo for U4. Original proposal, for reference: **make the guard modular** (your direction). Today the kernel hard-wires it: `kernel/src/kernl.ts:141-144` always builds `createGuardPipeline(createGuardConfig(profile))`, and `KernelBaseOptions.guard` accepts only `{ profile }` (`types.ts:447`). Proposal: split the guard into the **floor**, which stays in the kernel and can't be loosened per D-003 (sandbox, CSP, frame lock, oversize drop), and **policy modules** a host names, like other D-068 modules: op-class classifier, rate budgets, visibility gating and quarantine policy. `kernlPreset` keeps today's strict guard as the default policy. wubl ships a `studio` guard module: an `inc:stream` class for established-channel emits with a high budget, excluded from quarantine counting, and the shipped policy for everything else. |
| U5 | kernl | Lazy envelope size estimate (no `JSON.stringify` outside the classes that cap size) |
| U6 | kernl | Bump to kehto ≥ 0.31 (endpoint-id senders; distinct instances) |
| U7 | kernl | A way to admit a host endpoint (shell sink) through the firewall |
| S1 | naps | Issue: NAP-INC `payload: any`. Should runtimes preserve structured-clone types (typed arrays), with an optional transfer hint? **This is a spec gap; we would report it, not invent anything.** |
| S2 | naps | Issue: is rate-limiting established channels conformant? (paired with U2) |

### D1 · Where the scheduler runs

The spike showed the shell main thread is in the delivery path regardless, because kehto routes on it. So a Worker scheduler would save little.

| Option | Timing | Perf | Fwd-compat | Effort | Weighted |
|---|---|---|---|---|---|
| **Main thread, ticked by worklet clock messages, with a main-thread long-task budget** | 4 | 4 | 4 | 5 | 37 |
| Shell Worker plus SAB clock | 4 | 4 | 4 | 3 | 35 |
| Inside the worklet | 5 | 3 | 3 | 2 | 32 |

A hard rule follows from it: **no main-thread task may run longer than 8 ms.** The UI renders hot widgets on canvas, and heavy work (waveforms, export) goes to Workers or OfflineAudioContext. This rule also shapes D6.

### D2 · PCM transport, main thread → worklet

The shell transfers an owned stereo Float32 buffer to the AudioWorklet. An insert can transfer its input to the host's first port only after the last local reader has finished. The dry/wet blend, sidechain receivers, latency alignment, bus sums, captures and export taps keep the samples they still need. Electron uses a copy across its IPC boundary and a binary PCM packet on the ordered pipe to the Rust helper.

Within a frame the bundled NAP-INC shim synchronously snapshots a block on `MessagePort.postMessage`. The renderer can clear and reuse that scratch on the next request. The in-process `createDeviceCore` API gives its receiver a fresh output by default, so holding an earlier block is safe. Both paths avoid copying the render into a second f32 scratch. See the [PCM ownership tests](../packages/device/test/core.test.ts).

### D3 · PCM encoding on INC

**Float32Array, negotiated in `hello`.** It is the cheapest and bit-exact on kehto. That typed arrays survive is runtime behaviour, not NAP-INC contract (S1), so the protocol negotiates `encoding: "f32" | "i16b64"`, with base64 Int16 as the fallback. It is also the cheapest encoding while kernl's `JSON.stringify` remains (U5).

### D4 · The shell's INC seam

The host creates loopback endpoints and opens an authorized INC channel to each device. It uses up to 30 channels per sink, below Kehto's 32-channel window limit. The hardware-independent mixer capacity is 64 tracks, eight returns and the master. Effects are separate devices, so a project can contain more modules than tracks.

The opt-in [sink worker](kehto-placement.md) can own the loopback ports, advance compatible effect chains and deliver PCM over its own port. The mixer must first acknowledge a host-issued track and generation token. Pending replies use the ordered shell path. A planned topology change preserves the old generation up to the first block of the replacement, while revocation closes it immediately. Only the host controls this route. A module keeps its sandbox and gets no mixer port.

When an insert has no processing delay, the worker can retain that block's dry samples while the device renders the stereo, mid or side input. The worker applies the blend before sending the next request. The worker imports Studio's stateless mixing functions through `@wubl/engine/slot`. Studio keeps the delay lines for latency compensation and the graph for dependencies such as sidechains and returns. Offline rendering uses Studio throughout.

### D5 · Block size, horizon, and live play

Effect chains measured (24 frames, 8 × instrument → fx → fx, B=512): each hop costs **0.2 ms p50 and 0.4–0.6 ms p99**, so the minimum lead is **the same at depth 0, 1 and 2**. Lead depends on jank, not on chain depth. Shell main thread at N=24, depth 2: ~7.7 %.

| Condition | Minimum lead for 0 underruns | Horizon that passed |
|---|---|---|
| quiet shell | ~31 ms | H=20 |
| 16 ms jank every 100 ms | ~51 ms | H=40 |
| 100 ms stall every 2 s | ≤ 161 ms | H=150 |

**Live playback uses 512 frames at 48 kHz.** The adaptive horizon starts at 40 ms. The scheduled input path adds a block, giving approximately 51 ms of lead before device output latency. A manual lock disables proactive boosts, starvation boosts and automatic recovery.

The [load governor](../apps/studio/src/audio/load.ts) runs off the mixer clock. A short worker calibration times four Poly voices and the cost of cloning a stereo render and reply. A valid local measurement lasts 30 days and is invalidated by changes to browser, visible CPU count, sample rate, block size or calibration revision. Recalibration is available from **LOAD** and `playback_performance`. An unavailable worker leaves the conservative default available internally. Before an addition, the projection uses an unreduced measurement for that kind when possible and labels a Poly reference estimate otherwise. For acoustic modules, a block qualifies only if the whole block was rendered at the default tier. The timestamp identifies the requested tier even when a late reply crosses a change in quality.

**Duplicate track** and the agent's `playback_performance` projection with a one-based `track` sum the additional module costs over the shared load estimate. Bypassed inserts and frozen devices add no live DSP. An empty track shows the current load and track count. Neither action reserves CPU time. The 64-track mixer limit still applies, and a copy at capacity needs an empty track.

Every 250 ms the governor combines recent module timings, delivery time to the last mixer ring, clock jitter, outstanding work, XRUNs and native callback pressure. A module's last render cost stops contributing to the current load when an insert is bypassed, its source is frozen or the graph no longer schedules it. Calibration and previously measured costs by kind remain available for projections. Renderer pressure includes clock-handler time divided by the actual audio time advanced, including clocks that arrived together. A 128-block window supplies p99 reply and p5 deadline margin. A stalled delivery stays visible until a block completes or transport resets. Native callback pressure uses the observed buffer and device rate, plus a cumulative over-budget count that survives meter coalescing. Two warning observations can raise the horizon by one block, with a cooldown and a ceiling of 150 ms. Starvation adds 10 ms at most once every 12 audio blocks. This limits the extra work to one block per chain at a time, even if a burst of late meter reports arrives together. After ten clean seconds the governor gives back 10 ms, then another 10 ms every two seconds down to 40 ms. With sustained headroom, at least 100 completed blocks, a full-rate display and unchanged quality, it can reduce the lead from 40 to 30 and then 20 ms. Each step needs five seconds of stable playing. A miss or a pressure boost delays another attempt by at least 30 seconds. The helper rejects stale reduction requests and holds a manual lock independently. Diagnostics expose actual buffering, expensive tracks and an explicit freeze action.

At play start, [the scheduler](../apps/studio/src/audio/startup-pacing.ts) gives early instrument and insert chains time to finish. For the first 12 blocks or 250 ms, whichever comes first, it aims for two unfinished blocks. It always dispatches through the next two blocks within the mixer target and defers at most three blocks. When a return feeds active master effects, the first two blocks have an extra serial dependency. The scheduler gives the first one priority while the two-block safety floor permits it. A final ring delivery can refill the window in a microtask. The next clock still advances playback if a device fails to reply. Stopping, moving the frontier or receiving a newer clock invalidates a queued refill. The first note, horizon, missing-block counters and offline dispatch keep their usual timing.

Display work drops from 60 to 30 or 15 updates per second under pressure, then recovers in steps. Scheduling and recording remain audio-clocked. Optional adaptive quality lowers a single eligible acoustic tier at a time, retaining the requested value and automation. Disabling it restores the current requested tier. Offline work uses the project's original state and independent scheduler.

The native mixer accumulates stereo samples one ring at a time into a fixed array for up to 128 project frames. A span ends at each callback or 128-frame boundary, whichever comes first. This preserves the summation order for every sample and lets queued gain edits, late blocks and revoked routes take effect at the next callback. Playback and capture use the same missing-input mask. A normal listen request rejects missing audio. Fault diagnostics can request the actual captured samples and a missing-frame count, limited to the requested final frame.

| Live-play option | Latency | Effort | Status |
|---|---|---|---|
| **Adaptive horizon (MVP)** | ~31–51 ms typical, ~161 ms after stalls | low | measured |
| Live lane: devices roll back and re-render queued blocks on a late live note | ~5–10 ms quiet, ~20–25 ms with jank (estimated) | high (state rollback in every device) | post-MVP; protocol reserves it |
| Portable device DSP | < 10 ms target | protocol and host support | separate research |

The load meter is advisory. Devices still send `ready` before the shell streams to them, avoiding the 32-event prelude buffer.

### D6 · UI framework

| Option | Perf | Effort | Fwd-compat | Notes |
|---|---|---|---|---|
| **Svelte 5, with canvas for meters, the grid playhead and rolls** | 5 | 4 | 4 | fine-grained updates and a tiny runtime, which fits the 8 ms long-task rule |
| Solid | 5 | 3 | 4 | similar performance, smaller ecosystem |
| React | 3 | 4 | 4 | reconciliation cost at 60 fps |

### D-B · Bundled devices

On kehto (now): `@wubl/host` mounts bundled device bytes as `srcdoc` directly through kehto's shell, under the same sandbox and CSP and with the hash recorded. After the kernl switch: kernl's `KernelBaseOptions.builtins` (`kernl:<id>`, no relay lookup). Devices from outside resolve by napplet address, which is the only nostr surface wubl uses.

### D7 · Project format and persistence

`wubl.project/1` JSON. Devices are referenced by napplet address plus verified artifact hash; bundled devices use a built-in id plus hash. Device state is an opaque blob obtained through `state.get`/`state.set`. Projects are stored in IndexedDB and can be exported and imported as files. WAV export uses the same deterministic render path as playback, faster than realtime where devices allow (devices render on receipt).

## 4. Device protocol v0.6 (over NAP-INC)

There is one channel per device, opened by the shell to the device's endpoint (the shell mounted it, so it knows the endpoint id). No topics are used.

| Message | Dir | Fields |
|---|---|---|
| `hello` | device → shell | `protocol` (semver), `role` (instrument/effect), `params`, `pages`, `surface?`, `voices`, `encodings`, `latency`, `noteFx?` (0.2), `sidechain?` (0.3), `samples?` (0.4), `performance?`, `reports?` (0.6) |
| `configure` | shell → device | `sampleRate`, `blockFrames`, `channels`, `encoding`, `lead` |
| `render` | shell → device | `t0`, `frames`, `events[]` (`{ t, kind, … }` absolute sample frames: `on`, `off`, `param`, `fx` (0.2), `zone` (0.4), `panic`), for effects `input` (PCM), and for devices that declared one `sidechain` (PCM, 0.3) |
| `block` | device → shell | `t0`, `frames`, `pcm` |
| `report` | device → shell | (0.6) `t0`, `frames`, `entries`, `summary`, `dropped`: performance report entries for that render, sent before its `block` |
| `param` | both | `id`, `value`, `t?`. A surface edit flows back; the shell owns the value. |
| `state.get` / `state.set` | shell ↔ device | project save and load |
| `sample.load` / `sample.drop` | shell → device | (0.4) a sample's interleaved stereo PCM by content address, or permission to forget it |
| `meter` | device → shell | optional readouts for the surface |

The shell sends each device one `render` per block and the device replies with exactly one `block`. That makes backpressure implicit, the watchdog trivial (an unanswered render means the device is starved), and timers irrelevant. Effects are the same contract with `input`.

**0.2: note FX and parameter locks.** Protocol 0.2 is backward compatible: the shell accepts any 0.x `hello`, and a 0.1 device simply declares no note FX.

- `hello.noteFx?: NoteFxSpec[]`, where each spec is `{ id, name, min, max, default, step?, options?, unit? }`. `name` is 1–3 characters, uppercase (`SLD`, `ACC`), and `id` is unique among the device's note FX and never starts with `p:`. `checkHello` rejects anything else.
- The render event `{ t, kind: 'fx', note, id, value }` modifies the note-on of `note` at the same `t`. The shell sends only ids the instrument declared, and only for notes that carry a value. The device uses `default` for the others. At one frame the order is `panic`, `off`, `param`, `fx`, `on`.
- Parameter locks are a shell feature, and devices need nothing for them. A clip note may carry `fx: [{ id: 'p:<paramId>', value }]`. The scheduler sends the lock as an ordinary `param` event at the note-on frame, before the `fx` and `on` events. At the note's release (its off, a retrigger, a clip change, stop or panic) it sends the base value: the project's value, or else the device's declared default. Overlapping locks on one param are last-writer-wins, and the base value comes back only when no note holding a lock on that param is still sounding. Locks never change the project's stored params.

**0.3: sidechains.** Protocol 0.3 is backward compatible in the same way: a 0.1 or 0.2 device declares no sidechain and never receives one.

- `hello.sidechain?: true` says the device takes a modulator input (the vocoder is the first). Any other value fails `checkHello`.
- The user picks the source per device, stored as `DeviceRef.sidechain`: another track's id or `'live'`. The renderer, the loader and the UI all read it through one pure function, `resolveSidechains` (`packages/engine/src/sidechain.ts`). It drops a source on the device's own track, a track id that is gone, and any choice that would close a loop. With a loop, the lower-numbered track keeps its source.
- A track source is that track's **chain output, pre-fader**: mute, volume and pan don't affect it, so a muted voice track can still drive a vocoder. A bypassed instrument still feeds it.
- It is the **same block**, with no added latency. The sidechained instrument's `render` for `t0` is sent once the source track's last stage has replied for `t0`; a `SidechainRouter` holds those renders until then. Every waiting render is sent exactly once: with the block, or with no `sidechain` (silence) when the block will never come. That covers a source device that stopped or was removed, a block already late at the audible frame, and the start or end of an export. Chains of sidechains work (A → B → C). The added cost is one extra hop of the horizon, not a block of latency.
- `render.sidechain` is the same encoding and length as `block.pcm`, frame-aligned with the render. No field means silence. Only devices that declared `sidechain` receive it. In 0.3 the shell delivers it to instruments; the field is role-agnostic so effects can follow without a protocol change.
- **Live input.** Picking `LIVE` asks for the microphone, from that click. Capture runs in a second worklet (`packages/worklet/src/capture.ts`), which posts 512-frame chunks into a jitter buffer (`LiveFifo`). The buffer fills to 4 blocks before giving audio, refills after an underflow, and drops the oldest audio past 16 blocks. Live audio reaches the instrument about the lead plus about 43 ms late, and it is silence in an export, which stays deterministic. A project saved with a `LIVE` sidechain never asks for the mic on load: the inspector shows ARM.
- **Render-ahead and capture.** A voluntary 10 ms increase can request another 512-frame input block before the producer can supply it. At equal capture and playback rates the queue cannot replenish that reserve during steady playback. While a live sidechain is arming or consuming input, the governor defers proactive increases. It still measures pressure, accepts manual locks, trims excess lead and responds to actual starvation. Monitoring or recording without a live sidechain leaves the policy unchanged. A native increase sent before a routing change can still reach the mixer. LOAD and `playback_performance` report input queue errors separately from mixer XRUNs.

**0.4: samples.** Protocol 0.4 is backward compatible: a device that does not declare `samples` never receives a sample or a zone.

- `hello.samples?: true` says the device plays samples (the bundled `sampler` is the first). Any other value fails `checkHello`.
- `sample.load {id, frames, pcm}` hands over a sample by content address (`sha256:…`): interleaved stereo `Float32Array` at the configured rate. The shell sends each sample the device's track uses once per instance, before any render that needs it. `sample.drop {id}` lets the device forget one.
- The render event `{ t, kind: 'zone', note, sample, start, frames, semis, gain, reverse? }` says which part of a loaded sample the note-on of `note` at the same `t` plays; it always comes right before that `on`.
- Sample bytes never enter the project, `state.set` or the undo history. NAP-RESOURCE is the planned route for delivering them. See [audio.md](audio.md).

**0.6: performance descriptions and reports** (LI-001 §13, §14.3). Backward compatible: a device that declares neither field sends and receives exactly what it did before.

- `hello.performance?: PerformanceSpec` describes what an instrument can play, for an agent writing for it: `range` (`lowest`, `highest`, `comfortable`), `articulations`, `expression`, `polyphony` (`physical`, `unconstrained`), `performer` (`modes`, the options `param` that picks one, `constraints`), and `model`, `identity` and `articulationFx` naming the param or note FX that carry them. `models` overrides range, articulations, expression and polyphony per option of the `model` param. `checkHello` checks every id it names.
- `hello.reports?: true` says the device sends `report` messages: what it `inferred`, `adjusted` (under an enabled performer mode), played although `infeasible`, or was `limited` in (polyphony, QUALITY), as entries with the event's frame, note, detail, mode and suggestion. A report precedes the `block` of the render it belongs to and is never a reply on its own; it is sent only when there is something to report. The shell validates it (`checkReport`), ignores reports from a device that did not declare them, places entries by bar and beat, and keeps the latest per module: the agent reads them with `check_performance`, `render_preview` mentions infeasible and limited ones, and the module window lists them.
- In `@wubl/device` a definition declares `performance` and `reports: true`, and its processor exposes its `ReportCollector` (a `PlayerModel`'s `.report`) as `reports`. The core stamps entries with the frame of the event being applied, sends them after each render that added any, and clears the collector.

Per-note values live in the project as `Note.fx`. The shell side has three more parts:

- **Load by address.** `Studio.probe(address)` resolves and verifies the napplet, then mounts it in quarantine: on no track and never routed to the mixer. It waits up to 8 s for a valid `hello`, configures the device, and requires exactly one correct block from one silent test render within 1.5 s. The quarantine instance is always closed. The verified bytes stay cached for the real mount.
- **Bypass.** A bypassed effect stays mounted but is skipped in its chain. A bypassed instrument silences its track like mute.
- **Mixer.** `project.masterVolume` (dB) is the master gain, applied the same way in the worklet and in export. The metronome is clicks mixed in the worklet after the master gain, never in export.

## 5. Timing model

- The AudioWorklet or Rust output callback owns the sample clock. A structural mix edit stamps the first block of the new plan. Already buffered audio keeps its old direct or bus assignment until that frame. Fader-only moves remain immediate.
- A track index can change owners between a render request and its reply. The router binds each stage to the session that received the request. When the same tracks change order, requests follow the original processors. Each block keeps its original mixer ring, bus graph and compensation history. The new positions apply at the next block boundary. When a processor goes away, the router cancels its requests and releases the dependent sidechains and bus sums with silence for just those inputs. A moved group or return cannot use the ring reassigned to its replacement. The diagnostic `cancelledChains` counts these interruptions. The governor still checks surviving chains for stalls, counts incomplete timing observations under `retiredMeasurements` and excludes them from its percentiles. Mixer gaps, worker faults and callback overruns keep their own counters.
- Musical time → sample frames uses a fixed-point accumulator (zero drift over hours).
- Every event carries an absolute sample frame. The worklet plays block `t0` at frame `t0`.
- A late block is replaced with silence, counted, and shown as **Starved**. A device that misses `k` blocks is marked **Stopped** and its track muted; the song continues.

## 6. Forward compatibility

The shell negotiates the device protocol on `hello.protocol` and ignores unknown messages. Released Kehto APIs determine where the authorized INC router and loopback endpoints can run. [Placement and dependencies](kehto-placement.md) tracks the remaining conditions for host peers, transfers and sandboxed guest workers.

The portable napplet binding and a wubl-specific synchronous DSP interface are separate experiments. Both are outside the live performance path. Loading either in production would require an explicit compatibility and authorization decision across the protocol, runtime and device tooling.

## 7. Testing

- **Engine:** vitest, property tests on musical-time arithmetic, sample-exact offline golden renders.
- **Integration:** a headless Playwright harness taken from the spike, measuring underruns, slack and onset accuracy, run in CI.
- **Device conformance:** a harness in `@wubl/device`, which the skill tells third parties to run.
