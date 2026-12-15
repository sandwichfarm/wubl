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
   one ring per chain, by frame            │ render ▲ block      one NAP-INC channel per instance
                                           ▼        │
                        DeviceHost (@wubl/host) ── kehto ── sandboxed module frames (devices/*, or by address)
```

wubl's rules for this split are in `DESIGN.md` ("Time belongs to the shell", "Devices are guests", "Same song, same bytes"). The measurements behind the numbers below are in `docs/01-architecture.md` (§0 and D5); where it describes proposals (a `meter` message, `configure.lead`), the code here is what runs.

## The shell owns the clock

There is one clock: the audio callback's sample counter. In the browser it is the AudioWorklet `currentFrame` (`packages/worklet/src/mixer.ts` posts `{ t: 'clock', frame }` every 512 frames); in the desktop app the native Rust engine sends the same clock messages (`DesktopAudio` in `apps/studio/src/audio/backend.ts`).

Render pacing follows that clock, never device or page timers (`Studio.onAudio` → `Studio.pump`), so background-tab timer throttling stays out of the audio path. A module has no `AudioContext` and no timers that matter: it renders when asked.

## The scheduler

`Scheduler` (`packages/engine/src/scheduler.ts`) is a pure state machine over a `frontier`, the first frame not yet requested from devices. `Scheduler.next()` returns a `BlockPlan` for `[frontier, frontier + blockFrames)`: per-track note events, per-instance param events, `bpm` and `playing`. Everything the user does lands at the frontier or later, never in a block already sent.

Musical time is integer ticks (`PPQ = 960`) mapped to frames from a tempo anchor every time (`frameAt` in `packages/engine/src/time.ts`), so there is no accumulated rounding over a long song. Event order inside a block is in [Timing and the horizon](/protocol/timing#event-order).

## The render horizon

The studio asks for blocks until the frontier is a lead ahead of the audible frame:

```text
leadFrames = round(horizonMs × sampleRate / 1000) + blockFrames
```

`horizonMs` starts at 40 and adapts between 40 and 150 (`H_MIN`, `H_MAX` in `studio.ts`). A starved block raises it to `min(150, h × 1.5 + 10)`; after 10 s without starvation it decays by 10 ms about every 2 s. The user can lock it. In the desktop app the native engine supplies the horizon in its clock messages and the adaptive step is off.

The horizon exists because every module frame shares one renderer process with the shell's main thread: a stall anywhere delays every device, and only rendering ahead absorbs it. Sequenced playback stays sample-exact at any horizon. Live notes enter at the frontier, so they sound about one lead late, which the status bar shows. See [Timing and the horizon](/protocol/timing).

## The worklet mixer

The mixer (`packages/worklet/src/mixer.ts`) keeps one ring per chain (`RINGS`: eight tracks, return A, return B, then the master chain's output), each addressed by absolute frame (`frame % 65536`). A block with `t0` is written at `t0` and plays at frame `t0`. A late or missing block never shifts later audio: the ring has silence there, which the mixer counts as a starved quantum for that ring. The worklet applies the strip gains, the master gain and the metronome, and posts meters with the starved counts. When the master chain is live, the shell has already summed every strip into the last ring, so the worklet plays only that ring and meters the others.

Blocks reach the worklet by `port.postMessage` with transfer. Export (`Studio.exportWav`, and `Studio.exportStems` for one WAV per track) renders through the same devices and the same mixer math (`mixInto` from `@wubl/engine/mix`) offline, so the WAV equals playback.

## Effects and chains

A track is one instrument (chain slot 0) and up to two effects. The studio renders a chain one stage at a time for the same `t0`: the instrument's `block` becomes the next effect's `render.input` (`Studio.onBlock`, `nextStage`). Bypassed and stopped stages are skipped. Sidechains wait for the source track's finished chain output for the same `t0` (`SidechainRouter` in `packages/engine/src/sidechain.ts`), so they add no block of latency.

## Routing: sends, returns and the master chain

`packages/engine/src/routing.ts` gives every chain one index, shared by the shell, the worklet and the native mixer:

| Index | Chain | Holds |
|---|---|---|
| 0–7 | tracks | an instrument and up to two effects |
| 8 (`RETURN_A`), 9 (`RETURN_B`) | returns A and B | up to two effects (`BUS_FX`) and a strip (volume, pan, mute) |
| 10 (`MASTER_CHAIN`) | the master chain | up to two effects, after the whole mix |

Each track has a send to each return, in dB, pre- or post-fader. Returns and the master chain have no instrument; their effects are ordinary effect modules and get ordinary `render` messages with `input`.

Effects render ahead of playback, so the bus sums do too. For each block, `BusRouter` collects the tracks' chain outputs (a track that fails counts as silence), sums the sends into each live return, and, when the master chain is live, sums the whole mix (tracks and returns through their strips) as the master chain's input. `Studio.startBus` then runs that sum through the bus's effects exactly like a track chain, and the result goes to the bus's ring. A return is live when it has an active effect or any track sends to it; the master chain is live when it has an active effect (`busesLive`). Every sum uses `mixInto` in ring order, so export makes the same bytes as playback.

For a module, a bus changes nothing in the protocol: it is one more chain whose renders arrive a stage later within the same horizon. Sidechain sources are track chain outputs or the live input; a return or the master chain is not a sidechain source.

## Tempo automation and follow actions

The scheduler maps ticks to frames through a compiled tempo map (`packages/engine/src/tempo.ts`): jumps, or ramps in 1/16 steps, clamped to 20–300 BPM. A module sees this only as `render.bpm`, the scheduler's current tempo segment when the block is planned, which can change from one block to the next; note and param frames already account for the ramp. Follow actions (`Scheduler.followAction`: what a scene does after it has played for its `follow.bars`, with an optional `chance` drawn from a seeded generator, so export stays deterministic) are planned in musical ticks like launches.

## Sandboxed frames

Each module instance is one frame: `srcdoc`, `sandbox="allow-scripts"`, `referrerpolicy="no-referrer"`, and kehto's zero-network CSP. A module has no network, no workers, no AudioWorklet and no same-origin access. It sees `window.napplet` with NAP-INC, and the shell talks to it over one NAP-INC channel it opens. Bundled modules may opt into `fullscreen`, `accelerometer` and `gyroscope` through the bundled registry's `interactive` flag (`package.json` `wubl.interactive`); untrusted HTML cannot.

Why frames and not code in the shell: a module is a guest. It cannot touch the project, the UI, the network or other modules, and a broken one is marked **stopped** while the song goes on. The [protocol](/protocol/) is the whole interface.

## The host package

`@wubl/host` (`packages/host/src`) is the only package that imports kehto, so a later switch to kernl replaces it and nothing above it.

| Export | Does |
|---|---|
| `DeviceHost` | mounts module HTML as a sandboxed frame and opens the shell's channel to it; returns a `DeviceHandle` (`send`, `onMessage`, `onClosed`, `close`, `frame`, `hash`) |
| `resolveDevice` | resolves a `naddr1…`/`nevent1…` address: finds the manifest on relays, fetches blobs from the manifest's servers, and has kehto verify the signature and every hash |
| `isNappletAddress`, `DEFAULT_RELAYS` | address test and the relays asked by default |

kehto has no host INC endpoint yet, so `DeviceHost` registers an inert `about:blank` frame as a loopback NIP-5D session and opens channels from it. kehto caps channels per window at 32, so the host shards instances over several such sinks, 30 channels each.

The block router, the watchdog and the quarantine probe are not in `@wubl/host`. They live in `Studio` (`apps/studio/src/audio/studio.ts`).

## Packages

| Package | Role |
|---|---|
| `@wubl/protocol` | message types, `checkHello`, `negotiateEncoding`, PCM encode/decode, param mapping |
| `@wubl/device` | the device SDK: `DeviceDefinition`, `runDevice`, DSP helpers, `checkDevice` |
| `@wubl/engine` | musical time, scheduler, project model, mixer math, sidechain routing, WAV |
| `@wubl/worklet` | the AudioWorklet mixer and the live-input capture worklet |
| `@wubl/host` | frames, channels and address resolution over kehto |
| `@wubl/sdk`, `@wubl/shim` | the module side of NAP-INC, NAP-THEME and NAP-RESOURCE; shell detection |
| `@wubl/cli`, `@wubl/conformance`, `@wubl/cvm` | the [tooling](/tooling/) |
| `apps/studio`, `apps/desktop` | the shell (browser) and its Electron + native audio wrapper |
