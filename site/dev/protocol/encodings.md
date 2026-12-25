---
title: "PCM encodings"
description: "The two PCM encodings of the device protocol, f32 and i16b64: their exact byte layout, how the shell picks one, and when to offer each."
---

# PCM encodings

[Standalone FLOW](/protocol/standalone#render-an-interval) always uses stereo, interleaved little-endian Float32. Each plane takes `count × 8` bytes. Raw sample uploads use acknowledged chunks. A standalone device declares exactly `encodings: ['f32']`.

## Historical Napplet encoding negotiation

```ts
// packages/protocol/src/index.ts
export type Encoding = 'f32' | 'i16b64';
export type Pcm = Float32Array | string;

export function negotiateEncoding(device: readonly Encoding[], shell: readonly Encoding[] = ['f32', 'i16b64']): Encoding | null;
export function encodePcm(pcm: Float32Array, enc: Encoding): Pcm;
export function decodePcm(pcm: unknown, frames: number): Float32Array | null;
```

The negotiated encoding covers `block.pcm` (device → shell) and `render.input` and `render.sidechain` (shell → device). Each holds interleaved stereo, `frames × 2` samples, left first. A `sample.load` signal always carries a `Float32Array` regardless of the negotiated block encoding.

## f32

The studio prefers `f32` when offered. Each PCM field contains a `Float32Array` with `frames × 2` elements. The experimental binding preserves these typed arrays across the private port using the rules in [Web transfer draft #166](https://github.com/napplet/naps/pull/166). That draft closed without merging. Wubl transfers the samples without JSON encoding.

The default send clones the value, so the sender can reuse its scratch storage. The SDK allocates an exclusive `f32` buffer per output block and passes `{ transfer: [pcm.buffer] }` to `handle.reply`. A successful transfer detaches the entire buffer, including any views sharing it. Transfer only buffers you own exclusively. Omit the option for shared or reusable storage.

## i16b64

Older modules can negotiate `i16b64`, a base64 string of little-endian signed 16-bit samples, `frames × 2` of them (`frames × 4` bytes before base64). The same FLOW binding carries this string.

```ts
// encode (encodePcm): clamp, then scale by 32767
i16[i] = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767);
// decode (decodePcm): divide by 32767
out[i] = i16[i] / 32767;
```

Samples beyond ±1 are clipped by this encoding. The byte order is the platform's `Int16Array` order, little-endian on every platform the studio runs on.

## Negotiation

1. The device lists what it can send in `hello.encodings`. `checkHello` requires at least one known value.
2. The shell calls `negotiateEncoding(hello.encodings)` and takes the first encoding in **its own** preference order (`['f32', 'i16b64']`) that the device lists. If there is none, the device is stopped with `no common encoding`.
3. The shell sends the choice in `configure.encoding`. From then on both sides use it for every PCM field.

The order of `hello.encodings` therefore does not change the outcome in this shell. A device built with `@wubl/device` offers both unless `DeviceDefinition.encodings` narrows it.

## Validation

`decodePcm` returns `null` for a value that is neither a `Float32Array` nor a string, for invalid base64, and for any length other than `frames × 2` samples. The shell then stops the device with `malformed block`, and does the same for any non-finite sample. On the device side the SDK decodes `render.input` and `render.sidechain` with `decodePcm` too: a bad `input` becomes `ctx.input = null`, and a bad `sidechain` becomes `ctx.sidechain = null` (silence), never a fault.

## Which to offer

- Offer both (the SDK default). The shell picks `f32` where it can.
- Keep `i16b64` for compatibility with modules that encode signed 16-bit samples.
- Offer only `f32` if you need values beyond ±1 to survive the trip. The shell still clips at the master output.
