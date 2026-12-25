---
title: "Device protocol"
description: "What the wubl device protocol is, the transport it rides on, and the normative rules a module and a shell must follow."
---

# Device protocol

The device protocol is how a wubl shell drives a module. It is defined in `packages/protocol/src/index.ts` (types, `checkHello`, `negotiateEncoding`, `encodePcm`, `decodePcm`) and its version is `PROTOCOL_VERSION` there; the [message reference](/reference/messages) shows the current value and every field, and [JSON Schemas](/reference/schemas) has one schema per message.

```ts
// packages/protocol/src/index.ts
export type ShellToDevice = { type: 'capture'; id: string } | Configure | Render | StateGet | StateSet | SampleLoad | SampleDrop;
export type DeviceToShell = Hello | Ready | Block | ParamReport | State | Fault | ReportMessage;
```

## Transport

New HTML or WebAssembly processors use [standalone FLOW](/protocol/standalone). The host chooses the binding before execution. [FLOW](https://flow.wubl.one/) owns private sessions and timed work, and `wubl.audio/1` maps device controls onto signals and PCM onto borrowed stereo Float32 byte views. See [publishing](/tooling/publishing) for signed selectors.

### Historical NAP-FLOW

A historical module is a single HTML file using the NIP-5D Web projection. The shell opens one `wubl.device` flow to each sandboxed instance through its private, authenticated binding. The handle has `ticksPerSecond: 48000` and `capacity: 256`. One tick is one stereo sample frame. Capacity limits outstanding pulls and is independent of the block size.

The Web binding follows [the FLOW text at 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md) and depends on [Web payload and buffer transfer draft #166](https://github.com/napplet/naps/pull/166). Both the transfer draft and [FLOW #170](https://github.com/napplet/naps/pull/170) closed without merging. This binary binding is experimental. The current [NIP-5D proposal](https://github.com/nostr-protocol/nips/pull/2303) still specifies JSON objects. The studio grants only `flow`. Processing is local and works offline. A module has no access to the signer, relays, network or persistent storage.

| Operation | Device API | Payload |
|---|---|---|
| Control | `handle.onSignal(message => …)` and `handle.signal(message)` | An ordinary wubl message such as `hello`, `configure`, `ready`, `sample.load` or `report` |
| Render request | `handle.onPull(({ id, start, length, payload }) => …)` | A `render` with `t0 === start` and `frames === length` |
| Render result | `handle.reply(id, block, options)` | One `block` for the same interval, correlated by the pull's `id` |

The binding preserves typed arrays in both directions. Use [PCM encodings](/protocol/encodings) to choose when to transfer a buffer and when to keep it.

## The model in one paragraph

The device introduces itself with the `hello` message (name, role, params, pages, encodings). The shell answers with the `configure` message and the device replies with the `ready` message. From then on the shell sends one `render` message per block, carrying the block's first absolute frame `t0`, its length and the events that fall inside it, and the device replies with exactly one `block` message of PCM. The device never learns about tracks, clips or the UI; the shell owns the clock, the parameter values and the mix. See [Lifecycle](/protocol/lifecycle) and [Timing and the horizon](/protocol/timing).

## Roles

| `role` | Receives | Placed |
|---|---|---|
| `instrument` | note events (`on`, `off`, `fx`), `param`, `panic`; `render.sidechain` if it declared `sidechain` | chain slot 0 |
| `effect` | `render.input` (the previous stage's block, or a return's or the master's summed input) and its own `param` events | an effect slot on a track, return or master chain |

A drum instrument declares `voices`; voice *i* is note `36 + i`.

## Normative rules

The keywords MUST, SHOULD and MAY are used as in RFC 2119. Each rule names where it is enforced.

A device:

- MUST send a `hello` that passes `checkHello` within 8 s of the flow opening (`Studio.mountDevice`, `checkHello`).
- MUST declare `encodings: ['f32']` on standalone FLOW. Historical modules may negotiate `f32` or `i16b64`. Every result MUST use the configured encoding.
- MUST answer each `configure` with `ready`.
- MUST answer each `render` with exactly one `block` with the same `t0` and `frames`, holding `frames × 2` finite interleaved stereo samples (`Studio.onBlock`; conformance "one block per render, right shape").
- MUST apply each event at its exact frame within the block (conformance "note-on lands on its exact sample").
- MUST be deterministic: the same messages give the same bytes (conformance "deterministic: same input, same bytes"). Export relies on it.
- MUST keep generated output finite with |x| ≤ 4 (conformance and the quarantine's played pass). A [standalone effect in bypass](/protocol/standalone) MAY return an unchanged finite bus sample at its original frame and channel. Devices SHOULD keep |x| ≤ 1 in normal use.
- As an instrument, MUST output exact zeros before its first note and within one block after `panic` (conformance).
- MUST reply in time: a device with renders outstanding for more than 1500 ms is stopped (`WATCHDOG_MS`). The conformance budget is 1.5 ms per 512-frame block with 8 voices, measured in Node by `checkDevice` and in headless Chromium by `wubl check`.
- MUST ignore `fx` events whose `id` it did not declare, and MUST treat a malformed or wrong-length `render.sidechain` as silence, never as a fault (conformance).
- SHOULD send `fault` with a message rather than stop answering when it cannot go on.
- On the historical route, SHOULD show the [outside-wubl notice](/tooling/outside-wubl) when no device flow opens. Conformance reports a warning if it is missing.

A shell:

- MUST NOT trust device input. It validates every `hello` with `checkHello` and every result with the selected audio decoder, and stops a device that fails (see [Lifecycle](/protocol/lifecycle#what-the-shell-does-with-bad-input)).
- MUST send `render.events` sorted by `t`, each `t` in `[t0, t0 + frames)`, in the order of [event order](/protocol/timing#event-order).
- MUST send `render.input` only to effects, and `render.sidechain` only to devices that declared `hello.sidechain`.
- MUST send `fx` events only with ids the instrument declared in `hello.noteFx`.
- MUST accept a `hello` whose `protocol` has the same major version as its own (`checkHello`), and MUST ignore fields and message types it does not know.

## Errors

Send a [`fault`](/reference/messages#fault) signal for a fatal device error. The shell stops a device that breaks the rules and shows the reason. See [Lifecycle](/protocol/lifecycle#what-the-shell-does-with-bad-input). On historical NAP-FLOW a malformed pull can also be rejected individually with `handle.fail(id, reason)`.

## Implementing a device without the SDK

Use the [standalone effect](/protocol/standalone#write-a-gain-effect) for `window.flow`. The following published example targets historical Napplet hosts. For a custom runtime, listen to `window.napplet.flow.onOpened` and install the signal and pull listeners before sending `hello`. The host supplies the API, so this path needs no package install. Save this effect as `half.html` and run `wubl check half.html --json`.

```html
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Half</title></head>
<body>
<p id="wubl-module-notice">Half is an effect for wubl. Load it in the studio.</p>
<script>
window.napplet?.flow?.onOpened(handle => {
  if (handle.format !== 'wubl.device' || handle.ticksPerSecond !== 48000 ||
      handle.capacity !== 256) return handle.close();
  document.querySelector('#wubl-module-notice')?.remove();
  let blockFrames = 0;
  handle.onSignal(message => {
    if (message?.type === 'configure') {
      blockFrames = message.blockFrames;
      handle.signal({ type: 'ready' });
    }
    if (message?.type === 'state.get') {
      handle.signal({ type: 'state', id: message.id, state: { params: {}, device: null } });
    }
  });
  handle.onPull(({ id, start, length, payload }) => {
    if (payload?.type !== 'render' || payload.t0 !== start || payload.frames !== length ||
        length !== blockFrames || length <= 0) return handle.fail(id, 'Invalid render interval');
    const pcm = new Float32Array(length * 2);
    const input = payload.input;
    if (input instanceof Float32Array && input.length === pcm.length) {
      for (let i = 0; i < pcm.length; i++) pcm[i] = input[i] * 0.5;
    }
    const block = { type: 'block', t0: start, frames: length, pcm };
    handle.reply(id, block, { transfer: [pcm.buffer] });
  });
  handle.signal({
    type: 'hello', protocol: '0.6.0', transport: 'flow',
    name: 'Half', role: 'effect', params: [], pages: [], encodings: ['f32'],
  });
});
</script>
</body></html>
```

This effect has no parameters or private state. Each pull finishes synchronously and gives away a fresh buffer. If work outlives a callback, retire it on `handle.onCancel(({ pullId }) => …)` or `handle.onClosed(reason => …)`. A listener registration returns a function that removes the listener. Validate your own handshake against [`hello.schema.json`](/schemas/hello.schema.json) and check the [lifecycle](/protocol/lifecycle) before adding parameters or state.
