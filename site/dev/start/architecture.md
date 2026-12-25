---
title: "Architecture"
description: "How the wubl shell owns the clock, schedules events, renders a horizon ahead, mixes in a worklet and keeps modules in sandboxed frames, and why."
---

# Architecture

```text
studio page (apps/studio)
 UI (Svelte 5) ──► Store (project) ──► Scheduler (@wubl/engine)
                                          │ BlockPlan per 512 frames: events at absolute frames
   clock ▲ (frame, every 512 frames)      ▼
 AudioWorklet mixer (@wubl/worklet) ◄── Studio block router + watchdog (apps/studio/src/audio/studio.ts)
   one ring per chain, by frame            │ render ▲ block      one NAP-FLOW handle per instance
                                           ▼        │
                        DeviceHost (@wubl/host) ── kehto ── sandboxed module frames (devices/*, or by address)
```

wubl's rules for this split are in `DESIGN.md` ("Time belongs to the shell", "Devices are guests", "Same song, same bytes"). The measurements behind the numbers below are in `docs/01-architecture.md` (§0 and D5); where it describes proposals (a `meter` message, `configure.lead`), the code here is what runs.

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

`horizonMs` starts at 40 and adapts between 40 and 150 (`H_MIN`, `H_MAX` in `studio.ts`). A starved block raises it to `min(150, h × 1.5 + 10)`; after 10 s without starvation it decays by 10 ms about every 2 s. The user can lock it. In the desktop app the native engine supplies the horizon in its clock messages and the adaptive step is off.

The horizon exists because every module frame shares one renderer process with the shell's main thread: a stall anywhere delays every device, and only rendering ahead absorbs it. Sequenced playback stays sample-exact at any horizon. Live notes enter at the frontier, so they sound about one lead late, which the status bar shows. See [Timing and the horizon](/protocol/timing).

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

## Sandboxed frames

Each module runs in a separate `srcdoc` frame with `sandbox="allow-scripts"`, `referrerpolicy="no-referrer"` and Kehto's zero-network CSP. The studio grants only `flow`. Processing works offline without a signer, relays, network, storage, workers, an AudioWorklet or same-origin access. Bundled modules can request `fullscreen`, `accelerometer` and `gyroscope` through the registry's `interactive` flag. Untrusted HTML has no such opt-in.

The shell isolates a module from the project, UI and other modules. If a module fails, the shell marks it **stopped** while the song continues. The [device protocol](/protocol/) defines the interface.

## The host package

`@wubl/host` (`packages/host/src`) binds each sandboxed guest using Kehto Web. Desktop, wubl live and the static browser build all use the NIP-5D Web projection. Compiling host code to WebAssembly leaves the module format unchanged.

| Export | Does |
|---|---|
| `DeviceHost` | mounts a sandboxed frame, opens its device flow and returns a `DeviceHandle` (`send`, `onMessage`, `onClosed`, `close`, `frame`, `hash`) |
| `resolveDevice` | resolves a `naddr1…`/`nevent1…` address: finds the manifest on relays, fetches blobs from the manifest's servers, and has kehto verify the signature and every hash |
| `isNappletAddress`, `DEFAULT_RELAYS` | address test and the relays asked by default |

Kehto authenticates each frame on its private NIP-5D port. `DeviceFlows` opens one `wubl.device` flow on that same port, using [experimental FLOW revision 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md) and [Web payload and buffer transfer draft #166](https://github.com/napplet/naps/pull/166). The transfer proposal closed without merging. The shell sends controls as signals. Each pull names a sample interval and gets one block for that ID. Even two instances of the same signed publication have independent outstanding pulls.

The [guest adapter](/protocol/versioning#identifying-the-binding) translates older module calls inside the frame. It preserves the stored HTML and signature. All device traffic travels over FLOW.

`Studio` (`apps/studio/src/audio/studio.ts`) owns the watchdog and quarantine probe. The host can run the chain worker alongside the Kehto runtime and forward blocks directly to the mixer.

## Packages

| Package | Role |
|---|---|
| `@wubl/protocol` | message types, `checkHello`, `negotiateEncoding`, PCM encode/decode, param mapping |
| `@wubl/device` | the device SDK: `DeviceDefinition`, `runDevice`, DSP helpers, `checkDevice` |
| `@wubl/engine` | musical time, scheduler, project model, mixer math, sidechain routing, WAV |
| `@wubl/worklet` | the AudioWorklet mixer and the live-input capture worklet |
| `@wubl/host` | frames, FLOW bindings and address resolution over Kehto |
| `@wubl/sdk`, `@wubl/shim` | FLOW bindings, shell detection and optional standalone host domains |
| `@wubl/cli`, `@wubl/conformance`, `@wubl/cvm` | the [tooling](/tooling/) |
| `apps/studio`, `apps/desktop` | the shell (browser) and its Electron + native audio wrapper |
