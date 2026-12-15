---
title: "PCM encodings"
description: "The two PCM encodings of the device protocol, f32 and i16b64: their exact byte layout, how the shell picks one, and when to offer each."
---

# PCM encodings

```ts
// packages/protocol/src/index.ts
export type Encoding = 'f32' | 'i16b64';
export type Pcm = Float32Array | string;

export function negotiateEncoding(device: readonly Encoding[], shell: readonly Encoding[] = ['f32', 'i16b64']): Encoding | null;
export function encodePcm(pcm: Float32Array, enc: Encoding): Pcm;
export function decodePcm(pcm: unknown, frames: number): Float32Array | null;
```

PCM appears in three fields: `block.pcm` (device → shell), and `render.input` and `render.sidechain` (shell → device). All three use the encoding fixed by `configure.encoding`, and all three are interleaved stereo, `frames × 2` samples, left first.

## f32

A `Float32Array` of length `frames × 2`, sent as the payload value itself. It relies on the NAP-INC runtime delivering payloads by structured clone, which keeps typed arrays intact. On kehto it is bit-exact and the cheapest encoding (`docs/01-architecture.md`, §0 and D3). It is the encoding the studio picks whenever the device offers it.

The SDK sends a copy of its render buffer (`scratch.slice()`), so the buffer can be reused for the next block.

## i16b64

A base64 string of little-endian signed 16-bit samples, `frames × 2` of them (`frames × 4` bytes before base64). It exists for runtimes that do not preserve typed arrays across the channel: NAP-INC itself types the payload as any JSON-compatible value, so typed-array survival is runtime behaviour, not contract.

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
- Offer only `i16b64` if your runtime cannot send a `Float32Array` through NAP-INC.
- Offer only `f32` if you need values beyond ±1 to survive the trip; the shell still clips at the master output.
