---
title: "@wubl/device"
description: "The device SDK: DeviceDefinition, DeviceProcessor, runDevice, the DSP building blocks and the rules that keep a module conformant."
---

# @wubl/device

```ts
// packages/device/src/index.ts
export * from './core.ts';        // DeviceDefinition, DeviceProcessor, RenderContext, DeviceView, createDeviceCore
export * from './dsp.ts';         // Osc, Svf, Adsr, Smoother, Noise, DelayLine, VoiceAllocator, softclip, midiToHz, clamp, coef
export { runDevice, type RunOptions, type SurfaceApi } from './runtime.ts';
export * from '@wubl/protocol';   // types, checkHello, encodePcm, decodePcm, paramFromUnit, unitFromParam, formatParam
```

[Packages](/tooling/packages) explains the workspace, JSR and npm import names. Choose the entry point for the selected binding.

| Entry | Where to use it |
|---|---|
| `@wubl/device` | Shared DSP and `DeviceDefinition`. Its `runDevice` uses the historical Napplet binding. |
| `@wubl/device/flow` | Reviewed application builds using `window.flow`. These bundles need an independent application pin. |
| `@wubl/device/conformance` | [Node and browser test harnesses](/sdk/testing) for either binding |

For standalone files that other users can load, start with the [restricted HTML example](/protocol/standalone#write-a-gain-effect) or a self-contained Wasm processor. The restricted script runs without imports or a global SDK.

A definition is a plain object typed `DeviceDefinition`, passed to `runDevice`. A module is two files: `src/device.ts` exports a `DeviceDefinition` (pure, no DOM, testable in Node), and `src/main.ts` calls `runDevice` with it.

```ts
// src/main.ts (skills/build-device/template)
import { runDevice } from '@wubl/device';
import { definition } from './device.ts';

runDevice(definition);
```

## DeviceDefinition

```ts
// packages/device/src/core.ts
export interface DeviceDefinition {
  readonly name: string;
  readonly role: Role;                              // 'instrument' | 'effect'
  readonly params: readonly ParamSpec[];
  readonly pages: readonly PageSpec[];
  readonly color?: string;
  readonly voices?: readonly string[];
  readonly noteFx?: readonly NoteFxSpec[];          // protocol 0.2
  readonly sidechain?: boolean;                     // protocol 0.3
  readonly surface?: { readonly w: number; readonly h: number };
  readonly encodings?: readonly Encoding[];         // default: both
  create(env: { sampleRate: number; blockFrames: number }): DeviceProcessor;
}
```

Everything but `create` and `encodings` is sent as the `hello` message (`createDeviceCore` builds it; `noteFx` only when non-empty, `sidechain: true` only when set). The fields are specified in [types](/reference/types) and on [Params, pages and surfaces](/sdk/params-pages-surfaces). `checkHello` limits: `name` 1–40 characters, at most 256 params, 64 pages, 4 params per page and 32 note FX.

`create` runs on every `configure` message. Build voices, filters and buffers there.

## DeviceProcessor

```ts
export interface DeviceProcessor {
  render(out: Float32Array, offset: number, frames: number, ctx: RenderContext): void;
  noteOn?(note: number, vel: number): void;
  noteOff?(note: number): void;
  param?(id: string, value: number): void;
  noteFx?(note: number, id: string, value: number): void;
  panic?(): void;
  getState?(): unknown;
  setState?(state: unknown): void;
  dispose?(): void;
  data?(data: unknown): void;           // protocol 0.5: module-defined data, opaque to the protocol
}
```

| Method | Called |
|---|---|
| `render(out, offset, frames, ctx)` | for each span of the block between events. Write interleaved stereo to `out[(offset + i) * 2]` (L) and `+ 1` (R). `out` is zeroed for the whole block before the first span. |
| `noteOn(note, vel)` | at the `on` event's sample. `note` is MIDI 0–127, `vel` 0..1. Instruments only. |
| `noteOff(note)` | at the `off` event's sample. |
| `param(id, value)` | once per param right after `create`, then at each `param` event's sample, and for each param in a `state.set`. Only declared ids reach it. |
| `noteFx(note, id, value)` | at the note-on's sample, before its `noteOn`. Only declared ids with a finite value reach it. |
| `panic()` | at the `panic` event's sample: release everything now. |
| `getState()` / `setState(state)` | answer `state.get` and restore `state.set`'s `device` value (when not `null`). |
| `dispose()` | before the processor is replaced by the next `configure`. |
| `data(data)` | for a `data` event (protocol 0.5), at its frame. The payload is module-defined and not validated by the protocol: check it before use. Only modules the shell knows the format of receive these. |

All methods run synchronously inside one `render` message. An exception from any of them is sent as the `fault` message, and the shell stops the device.

## RenderContext

```ts
export interface RenderContext {
  readonly sampleRate: number;
  readonly bpm: number;
  readonly playing: boolean;
  readonly offline?: boolean;               // export: treat live inputs as silent
  readonly recording?: boolean;
  readonly frame: number;                   // absolute frame of out[offset]
  readonly input: Float32Array | null;      // effects: the input block, indexed like out
  readonly sidechain: Float32Array | null;  // sidechain devices: null means silence
}
```

## runDevice

```ts
export function runDevice(def: DeviceDefinition, opts?: RunOptions): void;

export interface RunOptions {
  prepare?: Promise<unknown>;     // hello waits for it; a rejection sends fault
  capture?(): unknown;            // answers the capture message
  surface?(root: HTMLElement, api: SurfaceApi): void;
  shellTimeoutMs?: number;        // before the outside-wubl notice, default 4000
}
```

The standalone entry (`packages/device/src/flow.ts`) registers with `window.flow.define`, sends a stereo `f32` introduction and processes the caller’s borrowed output. It supports the same DSP and surface, optional host motion and fullscreen callbacks, and no shell timeout notice.

The historical `runDevice` (`packages/device/src/runtime.ts`) calls `connectToDeviceFlow` from `@wubl/sdk`, accepts the first matching handle and closes any extra one. It signals `hello` with `transport: "flow"` and routes controls and validated render pulls to `createDeviceCore`. This runtime replies with the matching block before the pull handler returns.

Studio's [guest adapter](/protocol/#historical-nap-flow) presents that handle inside the frame. It accepts one Work request at a time and also supports older scripts that reply later. It converts any [legacy PCM](/protocol/encodings) inside the frame. The private standalone FLOW session carries stereo Float32 audio.

Both entries disable the frame's context menu and drag-start. With `definition.surface` and `opts.surface` they build a root element of that size and call `surface` once. See [Params, pages and surfaces](/sdk/params-pages-surfaces#surfaces). Only the historical runtime shows the notice described in [Outside wubl](/tooling/outside-wubl).

## DSP building blocks

From `packages/device/src/dsp.ts`. All are per-sample and allocate nothing after construction.

| Export | Use |
|---|---|
| `Osc` | band-limited oscillator: `next(freq, sampleRate, shape)`, shape 0 saw, 1 square, 2 triangle, 3 sine; `phase` |
| `Svf` | state-variable filter: `set(cutoff, res)` (res 0..0.98), `process(x)`, then read `lp`, `bp`, `hp`; `reset()` |
| `Adsr` | `attack`, `decay`, `release` in seconds, `sustain` 0..1; `gate(on)`, `next()`, `kill()`, `active` |
| `Smoother` | one-pole smoother: `new Smoother(value, ms, sampleRate)`, set `target`, call `next()` |
| `Noise` | seeded xorshift32 white noise in [-1, 1): `new Noise(seed?)`, `next()` |
| `DelayLine` | fractional delay: `new DelayLine(maxSamples)`, `write(x)`, `read(samplesAgo)`, `clear()` |
| `VoiceAllocator` | voice pool with oldest-first stealing: `take(note)`, `find(note)`, `voices` |
| `softclip`, `midiToHz`, `clamp`, `coef` | tanh-like clip, MIDI to Hz, clamp, per-sample decay coefficient reaching −60 dB in `t` seconds |

Protocol helpers come re-exported: `paramFromUnit`, `unitFromParam` and `formatParam` map encoder travel and labels exactly as the shell does.

## Rules the SDK cannot enforce for you

- **Deterministic.** Same events and input, same bytes. Use `Noise`, never `Math.random()`, and never read the time in DSP.
- **No allocation in `render`.** Every module frame shares one process; a slow one starves all of them. The conformance budget is 1.5 ms per 512-frame block with 8 voices.
- **Exact silence when idle.** Instruments output zeros before their first note and within one block after `panic`. Skip the filter when the voice sum is 0, as the template does.
- **First sample.** Conformance checks that the first non-zero sample lands on the note's sample. `Osc` saw and square output 0 at phase 0, so the template starts voices at `osc.phase = 0.25`.
- **Bounded.** Keep |x| ≤ 1; conformance fails above 4. Use `softclip` for drive and `Smoother` for cutoff, gain and delay time.
- **Effects at MIX 0** pass their input through unchanged.
- **Mono and legato** instruments keep their own held-note stack; `VoiceAllocator` is polyphonic. `devices/acid/src/device.ts` is the worked example.

`skills/build-device/SKILL.md` is the long form of these rules, written for coding agents.

## The global build

For historical JavaScript Workbench modules, `packages/device/src/global.ts` exposes this whole package as the global `wubl` (`wubl.runDevice`, `wubl.Osc`, …). `scripts/build-devices.mjs` bundles it into `apps/studio/src/generated/device-runtime.ts`, and the studio inlines it ahead of a runtime module's script. See [Modules written at runtime](/agents/runtime-modules).
