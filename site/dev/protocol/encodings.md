---
title: "PCM encodings"
description: "Studio uses stereo Float32 audio. Older HTML can keep its f32 or i16b64 callbacks through conversion inside the guest."
---

# PCM encodings

[Standalone FLOW](/protocol/standalone#render-an-interval) always uses stereo, interleaved little-endian Float32. Each plane takes `count × 8` bytes. Raw sample uploads use acknowledged chunks. A standalone device declares exactly `encodings: ['f32']`.

## Historical Napplet encoding negotiation

Studio installs a [guest adapter](/protocol/#historical-nap-flow) for older HTML. The adapter negotiates with the script inside the sandbox. The private FLOW session carries Float32 audio throughout.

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

The adapter prefers `f32` when offered. Each PCM field contains a `Float32Array` with `frames × 2` elements. A historical callback sees typed arrays without JSON encoding.

The adapter snapshots a borrowed reply into its own output before returning. The historical SDK allocates an exclusive `f32` buffer per block and passes `{ transfer: [pcm.buffer] }` to `handle.reply`. A successful transfer detaches the entire buffer, including any views sharing it. Transfer only buffers you own exclusively. Omit the option for shared or reusable storage.

## i16b64

Older modules can negotiate `i16b64`, a base64 string containing `frames × 2` little-endian signed 16-bit samples (`frames × 4` bytes before base64). The adapter encodes the input for the old script and decodes its reply back into Float32 before completing the Result.

```ts
// encode (encodePcm): clamp, then scale by 32767
i16[i] = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767);
// decode (decodePcm): divide by 32767
out[i] = i16[i] / 32767;
```

Samples beyond ±1 are clipped by this encoding. The byte order is the platform's `Int16Array` order, little-endian on every platform the studio runs on.

## Negotiation

1. The device lists what it can send in `hello.encodings`. `checkHello` requires at least one known value.
2. The guest adapter calls `negotiateEncoding(hello.encodings)` and takes the first supported entry in its preference order of `f32` followed by `i16b64`. An unsupported declaration fails admission.
3. The script receives that choice in `configure.encoding`. All render and reply PCM fields visible to that script use the selected encoding.

The order of `hello.encodings` does not affect the choice. The historical `@wubl/device` entry offers both unless `DeviceDefinition.encodings` narrows it.

## Validation

`decodePcm` checks the representation and expected sample count. The adapter bounds the encoded string length before decoding. It checks the reply type, clock, length and Float32 view before completing a pull. A malformed answer cannot supply mixer audio. The host independently [validates the Result](/protocol/standalone#ownership-and-validation), including finiteness and any pass-through peak.

## Which to offer

- For new standalone HTML or Wasm, declare only `f32`.
- When maintaining historical HTML, prefer `f32` to avoid 16-bit clipping and quantization. Existing `i16b64` callbacks remain supported inside the frame.
