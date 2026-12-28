---
title: "Architecture"
description: "How Studio schedules audio on one clock, isolates HTML and WebAssembly processors and mixes the results on the web and desktop."
---

# Architecture

```text
studio page (apps/studio)
 UI (Svelte 5) ──► Store (project) ──► Scheduler (@wubl/engine)
                                          │ BlockPlan per 512 frames: events at absolute frames
   clock ▲ (frame, every 512 frames)      ▼
 AudioWorklet mixer (@wubl/worklet) ◄── Studio block router + watchdog (apps/studio/src/audio/studio.ts)
   one ring per chain, by frame            │ work   ▲ result     private session per instance
                                           ▼        │
                        DeviceHost (@wubl/host) ── private FLOW session
                                                    ├── HTML frame or Wasm worker
                                                    └── historical HTML with guest adapter
```

`scripts/flow-source.mjs` checks out the [public FLOW source](https://github.com/sandwichfarm/flow) at the complete revision in [`vendor/flow.json`](https://github.com/sandwichfarm/wubl/blob/feat/standalone-flow/vendor/flow.json). `pnpm generate` builds the Rust engine, the pinned runtime and the two application registries. Studio, desktop and Live use local files during playback.

[Standalone FLOW](https://flow.wubl.one/) supplies ordered work, cancellation, limits and a private port. The [`wubl.audio/1` profile](/protocol/standalone) supplies the stereo format and device controls. Studio owns routing, state, permissions and scheduling. Historical HTML keeps its own callback interface inside the sandbox. The original INC measurements in `docs/01-architecture.md` describe the earlier experiment.

## Follow a buffer

The host selects the port format when the session opens. On the current path, control messages keep their own encoding. Audio travels in separate buffers with the request or result. A reviewed HTML device writes into a fresh, zeroed destination. The host checks it and uses a Float32 view of the same bytes. With no remaining reader it can transfer the entire allocation directly to an effect.

A send, a sidechain, a recording tap and a dry blend can all extend the lifetime of those samples. The graph finishes synchronous reads first and reserves a snapshot where a later consumer still needs one. A summed main with a sample above ±4 also needs private evidence for unchanged bypass. A borrowed slice cannot expose the rest of the original allocation.

An interpreted document executes in a private heap. A compiled device uses its own checked memory regions. Moving data across those boundaries requires isolation copies. The graph sees the same intervals and validated samples on either side. A block enters the final mix only after the required stages have completed.

## The shell owns the clock

There is one clock: the audio callback's sample counter. In the browser it is the AudioWorklet `currentFrame` (`packages/worklet/src/mixer.ts` posts `{ t: 'clock', frame }` every 512 frames); in the desktop app the native Rust engine sends the same clock messages (`DesktopAudio` in `apps/studio/src/audio/backend.ts`).

Render pacing follows that clock, never device or page timers (`Studio.onAudio` → `Studio.pump`), so background-tab timer throttling stays out of the audio path. A module has no `AudioContext` and no timers that matter: it renders when asked.

## The scheduler

`Scheduler` (`packages/engine/src/scheduler.ts`) drives the Rust planner compiled to WebAssembly. Its `frontier` is the first frame the studio has yet to request from devices. `Scheduler.next()` returns a `BlockPlan` for `[frontier, frontier + blockFrames)`: per-track note events, per-instance param events, `bpm` and `playing`. Everything the user does lands at the frontier or later, never in a block already sent.

Musical time is integer ticks (`PPQ = 960`) mapped to frames from a tempo anchor every time (`frameAt` in `packages/engine/src/time.ts`), so there is no accumulated rounding over a long song. Event order inside a block is in [Timing and the horizon](/protocol/timing#event-order).

## The render horizon

The studio asks for blocks until the frontier is a lead ahead of the audible frame:

```text
leadFrames = round(horizonMs × sampleRate / 1000) + blockFrames
```

The render horizon starts at 40 ms. The Rust [horizon policy](/protocol/timing#the-horizon) can trim it to 30 or 20 ms after sustained headroom, or raise it toward 150 ms under pressure. A manual lock fixes the horizon. On desktop the native mixer supplies the target frame.

Rendering ahead absorbs short delays in the host, a frame or a worker. Sequenced playback stays sample-exact. Live notes enter at the frontier and sound about one lead later. See [Timing and the horizon](/protocol/timing).

## The worklet mixer

The AudioWorklet (`packages/worklet/src/mixer.ts`) runs the Rust mixer compiled to WebAssembly. The mixer holds each chain’s PCM in a ring. It addresses each ring by absolute frame (`frame % 65536`). A block with `t0` is written at `t0` and plays at frame `t0`. A late or missing block leaves silence in its slot and the mixer counts a starved quantum for that ring. The worklet applies the strip gains, the master gain and the metronome, and posts meters with the starved counts. When the master chain is live, the shell has already summed every strip into the last ring, so the worklet plays only that ring and meters the others.

Blocks reach the worklet by `port.postMessage` with transfer. Offline export (`Studio.exportWav` and `Studio.exportStems`) drives the same modules with the same sample clock. The Rust export code sums the stems in order and writes the WAV data.

## Effects and chains

An instrument track holds one instrument (chain slot 0) and up to eight effects. The studio renders a chain one stage at a time for the same `t0`. The instrument's `block` becomes the next effect's `render.input` (`Studio.onBlock`, `nextStage`). Bypassed and stopped stages are skipped. Sidechains wait for the source track's finished chain output for the same `t0` (`SidechainRouter` in `packages/engine/src/sidechain.ts`), so they add no block of latency.

## Routing: sends, returns and the master chain

`packages/engine/src/routing.ts` gives every chain one index, shared by the shell, the worklet and the native mixer:

| Index | Chain | Holds |
|---|---|---|
| 0–63 | tracks, including groups | an instrument or a group sum, then up to eight effects (`TRACK_FX`) |
| 64–71 | returns A–H | up to eight effects (`BUS_FX`) and a strip (volume, pan, mute) |
| 72 (`MASTER_CHAIN`) | the master chain | up to eight effects after the whole mix |

Each track has a send to each return, in dB, pre- or post-fader. Returns and the master chain have no instrument; their effects are ordinary effect modules and get ordinary `render` messages with `input`.

Effects render ahead of playback, so the bus sums do too. For each block, `MixGraph` collects the tracks' chain outputs, sums children into their groups and routes sends to returns. A group can feed another group. The shell runs each bus sum through its effects and sends the result to the corresponding ring. The worklet meters all active rings and mixes only those marked `direct`, so a strip routed through a group is heard once. Sums run in ring order in both playback and export.

For a module, a bus changes nothing in the protocol: it is one more chain whose renders arrive a stage later within the same horizon. Sidechain sources are track chain outputs or the live input; a return or the master chain is not a sidechain source.

## Tempo automation and follow actions

The scheduler maps ticks to frames through a compiled tempo map (`packages/engine/src/tempo.ts`): jumps, or ramps in 1/16 steps, clamped to 20–300 BPM. A module sees this only as `render.bpm`, the scheduler's current tempo segment when the block is planned, which can change from one block to the next; note and param frames already account for the ramp. Follow actions (`Scheduler.followAction`: what a scene does after it has played for its `follow.bars`, with an optional `chance` drawn from a seeded generator, so export stays deterministic) are planned in musical ticks like launches.

## Processor isolation

Studio checks the selected protocol, projection and exact bytes before mounting a processor. Each instance receives a fresh private session. A late result from an earlier instance cannot fulfill a replacement’s request. A failing device stops its path while the other tracks continue.

- **Standalone HTML** uses `window.flow`. Imported documents execute one inert script in a restricted runner. Only exact application pins from the reviewed build allow the direct JavaScript runtime. A document’s own hash, signature or guest greeting never grants direct execution.
- **WebAssembly** uses a supervised worker with private memory and a bounded mailbox. Unpinned code is metered. The host can select the interpreter explicitly for reference checks. A compiled device can ask Studio to draw a surface. Acid supports pointer and arrow-key filter edits. Saturate uses the ordinary parameter controls.
- **Historical Napplet Web** runs inside a supervised opaque frame. Its guest adapter supports the old NAP-FLOW and inbound INC callbacks on one native FLOW session. The document retains its DOM surface and shares browser rendering time. It does not receive the strict interpreter’s time or heap limits. A missing Web selector remains historical. See [publishing](/tooling/publishing) for signed selectors.

The [reviewed list](https://github.com/sandwichfarm/wubl/blob/feat/standalone-flow/scripts/device-registry.ts) controls which HTML modules enter the application. `scripts/build-flow-guests.mjs` builds the independent Wasm choices for Acid and Saturate and verifies the historical registry. A project pins the selected version. An old project that identifies a built-in by name alone retains its pre-FLOW version. A saved standalone pin can load an approved earlier build from the packaged archive. Reopening checks the original bytes and never silently changes implementation.

The bounded worker trial covers one separately authorized pair of a reviewed Saturate document and its JavaScript processor. At 32 or more eligible effects, a fresh graph can place up to four of them in dedicated supervised workers. They continue to use the same keyboard controls and ordered calls. A user edit, signature or project field cannot authorize this placement. Restricted HTML always stays under interpretation.

Studio owns sensor consent and fullscreen for current builds. Among Napplet documents, only the exact original pre-FLOW Torus retains its in-frame consent UI on a live track. The visible stage of the current Torus can request tilt. **Allow tilt** permits bounded readings timestamped on the sample clock. A clip stores the resulting scene movement. Fullscreen requires a fresh gesture on a focused, visible stage.

[Surface access](/protocol/standalone#compiled-surfaces-and-motion) belongs to the verified handle. Studio revokes access when recovery starts, when the device stops or when it leaves the graph. The temporary recovery queue cannot prompt the user. A matching streaming session can regain fullscreen status updates. Tilt needs new consent.

An archived standalone Torus keeps its own controls. The packed builds support host mediation. The native archive predates that support and gets no direct sensor or fullscreen access.

## The host package

`@wubl/host` (`packages/host/src`) exposes one device API to the static web build, desktop and Live. The WebAssembly used to build the host engine is independent of each guest’s implementation.

Studio accesses authoring checks through `@wubl/host/authoring`, historical built-ins through `@wubl/host/archive` and embedded artifacts through `@wubl/host/artifact`. The registry generators use `@wubl/host/build`. The underlying FLOW ports, frame policies, encoders and mailbox operations stay in packages.

| Export | Does |
|---|---|
| `DeviceHost` | Mounts the selected frame or worker and returns a `DeviceHandle` with `send`, `onMessage`, `onClosed`, `close` and a hash. Only frame projections have a `frame`. |
| `resolveDevice` | Resolves a `naddr1…` or `nevent1…` address and verifies the signed identity, format, binding and artifact digest. |
| `isNappletAddress`, `DEFAULT_RELAYS` | Address test and relays queried by default |

`Studio` (`apps/studio/src/audio/studio.ts`) owns quarantine and the watchdog. A chain worker can advance compatible stages and forward blocks directly to the mixer. For signed historical HTML, the host checks the document against its verified publication before installing the [guest adapter](/protocol/versioning#identifying-the-binding). The original signed event and blobs stay intact. Edits create a separate source that has to pass admission again.

On [song import](/tooling/publishing#reopen-a-signed-module), Studio gives a verified historical attachment an exact pin before address lookup. The pin identifies the event, digest, protocol and projection. An address-only reference without a pin or attachment still uses discovery.

## Packages

| Package | Role |
|---|---|
| `@wubl/protocol` | message types, `checkHello`, `negotiateEncoding`, PCM encode/decode, param mapping |
| `@wubl/device` | the device SDK: `DeviceDefinition`, `runDevice`, DSP helpers, `checkDevice` |
| `@wubl/engine` | musical time, scheduler, project model, mixer math, sidechain routing, WAV |
| `@wubl/worklet` | the AudioWorklet mixer and the live-input capture worklet |
| `@wubl/host` | FLOW sessions, frame and worker supervision, verified archive access and address resolution |
| `@wubl/sdk`, `@wubl/shim` | historical Napplet bindings, shell detection and notice handling |
| `@wubl/cli`, `@wubl/conformance`, `@wubl/cvm` | the [tooling](/tooling/) |
| `apps/studio`, `apps/desktop` | the shell (browser) and its Electron + native audio wrapper |
