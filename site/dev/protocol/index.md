---
title: "Device protocol"
description: "What the wubl device protocol is, the transport it rides on, and the normative rules a module and a shell must follow."
---

# Device protocol

The device protocol is how a wubl shell drives a module. It is defined in `packages/protocol/src/index.ts` (types, `checkHello`, `negotiateEncoding`, `encodePcm`, `decodePcm`) and its version is `PROTOCOL_VERSION` there; the [message reference](/reference/messages) shows the current value and every field, and [JSON Schemas](/reference/schemas) has one schema per message.

```ts
// packages/protocol/src/index.ts
export type ShellToDevice = { type: 'capture'; id: string } | Configure | Render | StateGet | StateSet;
export type DeviceToShell = Hello | Ready | Block | ParamReport | State | Fault;
```

## Transport

- A module is a single-file NIP-5D napplet. The shell mounts it in a sandboxed frame.
- Every protocol message is one NAP-INC channel payload: a JSON-compatible object with a `type`. The header of `packages/protocol/src/index.ts` names the NAP-INC revision the protocol was written against.
- The shell opens one channel per module instance to the frame's endpoint. No topics are used.
- NAP-INC types a payload as any JSON-compatible value. kehto, the runtime under the studio, delivers payloads by structured clone, so a `Float32Array` arrives as one; the `f32` encoding relies on that, and `i16b64` does not. See [PCM encodings](/protocol/encodings).

A module may use only NAP-INC, NAP-THEME and NAP-RESOURCE (`WUBL_DOMAINS` in `packages/sdk/src/domains.ts`). It has no relays, signer, storage or network.

## The model in one paragraph

The device introduces itself with the `hello` message (name, role, params, pages, encodings). The shell answers with the `configure` message and the device replies with the `ready` message. From then on the shell sends one `render` message per block, carrying the block's first absolute frame `t0`, its length and the events that fall inside it, and the device replies with exactly one `block` message of PCM. The device never learns about tracks, clips or the UI; the shell owns the clock, the parameter values and the mix. See [Lifecycle](/protocol/lifecycle) and [Timing and the horizon](/protocol/timing).

## Roles

| `role` | Receives | Placed |
|---|---|---|
| `instrument` | note events (`on`, `off`, `fx`), `param`, `panic`; `render.sidechain` if it declared `sidechain` | chain slot 0 |
| `effect` | `render.input` (the previous stage's block, or a return's or the master's summed input) and its own `param` events | chain slots 1–2 of a track, a return or the master chain |

A drum instrument declares `voices`; voice *i* is note `36 + i`.

## Normative rules

The keywords MUST, SHOULD and MAY are used as in RFC 2119. Each rule names where it is enforced.

A device:

- MUST send a `hello` that passes `checkHello` within 8 s of the channel opening (`Studio.mountDevice`, `checkHello`).
- MUST list at least one of `f32` and `i16b64` in `hello.encodings`, and MUST then send PCM only in the encoding `configure` names (`negotiateEncoding`, `decodePcm`).
- MUST answer each `configure` with `ready`.
- MUST answer each `render` with exactly one `block` with the same `t0` and `frames`, holding `frames × 2` finite interleaved stereo samples (`Studio.onBlock`; conformance "one block per render, right shape").
- MUST apply each event at its exact frame within the block (conformance "note-on lands on its exact sample").
- MUST be deterministic: the same messages give the same bytes (conformance "deterministic: same input, same bytes"). Export relies on it.
- MUST keep output finite with |x| ≤ 4 (conformance, and the quarantine's played pass); SHOULD keep |x| ≤ 1 in normal use.
- As an instrument, MUST output exact zeros before its first note and within one block after `panic` (conformance).
- MUST reply in time: a device with renders outstanding for more than 1500 ms is stopped (`WATCHDOG_MS`). The conformance budget is 1.5 ms per 512-frame block with 8 voices, measured in Node by `checkDevice` and in headless Chromium by `wubl check`.
- MUST ignore `fx` events whose `id` it did not declare, and MUST treat a malformed or wrong-length `render.sidechain` as silence, never as a fault (conformance).
- SHOULD send `fault` with a message rather than stop answering when it cannot go on.
- SHOULD show the outside-wubl notice when no wubl shell opens its channel (conformance warning; see [Outside wubl](/tooling/outside-wubl)).

A shell:

- MUST NOT trust device input. It validates every `hello` with `checkHello` and every `block` with `decodePcm`, and stops a device that fails (see [Lifecycle](/protocol/lifecycle#what-the-shell-does-with-bad-input)).
- MUST send `render.events` sorted by `t`, each `t` in `[t0, t0 + frames)`, in the order of [event order](/protocol/timing#event-order).
- MUST send `render.input` only to effects, and `render.sidechain` only to devices that declared `hello.sidechain`.
- MUST send `fx` events only with ids the instrument declared in `hello.noteFx`.
- MUST accept a `hello` whose `protocol` has the same major version as its own (`checkHello`), and MUST ignore fields and message types it does not know.

## Errors

There is one error message: the [`fault`](/reference/messages#fault) message, device → shell, fatal. The shell has no error reply; it stops a device that breaks the rules and shows the reason. Every reason the studio shows is listed in [Lifecycle](/protocol/lifecycle#what-the-shell-does-with-bad-input).

## Implementing a device without the SDK

`@wubl/device` implements every device-side rule above. To write a device in another language or framework, start from `createDeviceCore` in `packages/device/src/core.ts` (it is transport-free, about 150 lines) and validate your `hello` against [`hello.schema.json`](/schemas/hello.schema.json). Then run `wubl check` on the built HTML: it drives the file through a real NAP-INC channel and does not care how it was written.
