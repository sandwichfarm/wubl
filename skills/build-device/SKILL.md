---
name: build-wubl-device
description: Build an instrument or effect "device" for wubl, the music workstation where every device is a sandboxed NIP-5D napplet talking NAP-INC. Use when asked to make a synth, drum machine, effect, or any sound-making plugin for wubl, or to port DSP into a wubl device.
---

# Build a wubl device

A wubl device is a **napplet**: a single HTML file that runs in a sandboxed
frame (`sandbox="allow-scripts"`, no network, no workers, no AudioWorklet). It
has no AudioContext of its own. The shell owns the clock and the mixer. The
device's only job is: **when asked, render the next block of audio.**

The shell adapts to the device, not the other way round. The device declares
its parameters and pages, and the shell draws the encoders, pages, keyboard,
meters and health in its own language. A device draws pixels only if it wants
a *surface*.

## The contract in one paragraph

The shell opens a NAP-INC channel to the device, and the device sends `hello`
(what it is and what it controls). The shell replies with `configure` (sample
rate, block size, encoding), and the device answers `ready`. From then on, the
shell sends one `render` per block (`t0`, `frames`, timestamped events, and for
effects the input PCM), and the device replies with **exactly one** `block`.
Every event time is an absolute sample frame. The SDK splits rendering at
event offsets, so a note lands on its exact sample. You never handle any of
this by hand: `@wubl/device` does it.

Protocol source: `packages/protocol/src/index.ts`. NAP-INC contract: napplet/naps@377bf93.

## Steps

1. **Copy the template**: `cp -r skills/build-device/template devices/<id>`, then set `name` and `wubl.title`/`wubl.role` in `devices/<id>/package.json`.
2. **Declare** the device in `src/device.ts` (pure, no DOM):
   - `role`: `'instrument'` (receives notes) or `'effect'` (receives `ctx.input`).
   - `params`: id, `name` (≤ 8 chars, uppercase), `min`/`max`/`default`, plus `curve: 'exp'` for Hz or ms, `unit`, `step`, or `options` for enums.
   - `pages`: up to **4 params per page**. They map to encoders Q W E R, coloured blue, green, white, orange. Put the most important control on Q.
   - Drum devices: `voices: [...]`. Voice *i* is note `36 + i`, and the shell shows a step sequencer.
3. **Implement** `create({ sampleRate, blockFrames })`, which returns a `DeviceProcessor`:
   - `render(out, offset, frames, ctx)`: write interleaved stereo into `out[(offset+i)*2]` (L) and `+1` (R). `out` is pre-zeroed. Effects read `ctx.input` with the same indexing. `ctx.bpm` and `ctx.playing` are provided.
   - `noteOn(note, vel)`, `noteOff(note)`, `param(id, value)`, `panic()`: each is called at its exact sample, between render calls.
   - Optional `getState`/`setState` for anything beyond params (params are saved by the shell).
4. **Test** in `test/conformance.test.ts` (already in the template): `checkDevice(definition)` must pass. Then run `pnpm vitest run devices/<id>`.
5. **Optional surface** in `src/main.ts`: `runDevice(definition, { surface(root, api) {...} })`. Draw on a canvas from `api.view().params` and `api.view().activity` (note → last on time) on `requestAnimationFrame`. Call `api.setParam(id, v)` to change a parameter from the surface; the shell schedules it and echoes it back.
6. **Build**: `node scripts/build-devices.mjs`. This bundles `devices/<id>/src/main.ts` into `devices/<id>/dist/device.html` and registers it with the studio. Then `pnpm dev`, and the device appears in Session → DEVICES.

## Rules that keep the shell trustworthy

- **Deterministic.** The same events and input must give the same bytes: export equals playback, and conformance checks it. Use `Noise` from the SDK (seeded), never `Math.random()`.
- **No allocation in `render`.** Pre-allocate buffers in `create`. The budget is ≤ 1.5 ms per 512-frame block with 8 voices in Node; aim far lower. A slow device starves *every* device, because all device frames share one process.
- **Never block.** No `while` waits, no sync XHR (there is no network anyway). A device that stops answering for 1.5 s is marked **Stopped** and its track is muted.
- **Bounded output.** Keep |x| ≤ 1 in normal use; conformance fails above 4. Use `softclip` for drive stages.
- **Silence when idle.** Instruments output exact zeros before their first note and within one block after `panic`.
- **Smooth parameters** that would click (cutoff, delay time, gain) with `Smoother`.
- **Effects at MIX = 0** must output their input unchanged.

## SDK building blocks (`@wubl/device`)

`Osc` (polyBLEP saw/square/tri/sine), `Svf` (lp/bp/hp), `Adsr`, `Smoother`,
`Noise`, `DelayLine` (fractional), `VoiceAllocator`, `softclip`, `midiToHz`,
`clamp`, `coef`. Protocol helpers are re-exported (`formatParam`,
`paramFromUnit`, …).

## Checklist before you call it done

- [ ] `checkDevice(definition)` passes (hello, exact onsets, silence, panic, bounded, deterministic, budget)
- [ ] Every param has a musical range and a default that sounds good on load
- [ ] Pages read well on four encoders; names ≤ 8 chars
- [ ] `node scripts/build-devices.mjs` lists the device
- [ ] In the studio, it loads, shows **STREAMING**, and responds to Q W E R
