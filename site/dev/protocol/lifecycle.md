---
title: "Lifecycle"
description: "The order of device protocol messages from flow open to the render loop, and what the shell does on a fault, a bad reply or a timeout."
---

# Lifecycle

For [standalone FLOW](/protocol/standalone#open-and-configure), the host mounts an HTML frame or a Wasm worker, opens a private session and checks `wubl.audio/1`. The first description can carry `hello` or identify the device for a following `hello` signal. Work and Result carry each interval. Configuration, state, sample credit and reports use signals.

The diagram and handle operations below describe the historical Napplet route. Both bindings share the device checks, clock and sample-accurate event model.

```text
shell                                   device
  │  mount frame, open wubl.device flow    │
  │ ─────────────────────────────────────► │
  │                                hello   │  within 8 s
  │ ◄───────────────────────────────────── │
  │  configure                             │  checkHello, negotiateEncoding
  │ ─────────────────────────────────────► │
  │                                ready   │
  │ ◄───────────────────────────────────── │
  │  state.set { params, device }          │
  │ ─────────────────────────────────────► │
  │  pull(id, t0, frames, render)          │  one per interval, a horizon ahead
  │ ─────────────────────────────────────► │
  │                    reply(id, block)   │  exactly one per render
  │ ◄───────────────────────────────────── │
  │  …                                     │
```

The message shapes are in the [message reference](/reference/messages). This page is the order they flow in and what each side does with them. The shell side is `apps/studio/src/audio/studio.ts` (`Studio.mountDevice`, `onDeviceMessage`, `onBlock`, `watchdog`, `probeSource`); the device side is `createDeviceCore` in `packages/device/src/core.ts`.

## Opening a flow

The shell mounts the HTML in an opaque `srcdoc` frame with `sandbox="allow-scripts"` and Kehto's zero-network CSP. After Kehto authenticates the binding, `DeviceHost` opens a [device flow](/protocol/#transport) on its private port. The mount deadline defaults to 8000 ms. A timeout rejects the mount with "device did not start".

- The shell opens one device flow per mounted instance.
- A device MUST use the flow opened by the shell. `runDevice` accepts one active handle matching `wubl.device`, 48000 ticks per second and capacity 256. It closes additional handles.
- If no matching flow opens, the SDK shows the [outside-wubl notice](/tooling/outside-wubl).

## Handshake: hello, configure, ready

1. The device sends the [`hello`](/reference/messages#hello) message as soon as the flow opens. `runDevice` sends it at once, or after `RunOptions.prepare` resolves if one is given.
2. The shell validates it with `checkHello` (`packages/protocol/src/index.ts`), checks that the role fits the chain slot (an instrument in slot 0 of a track, an effect in an effect slot on a track, return or master chain), and picks an encoding with `negotiateEncoding`.
3. The shell sends the [`configure`](/reference/messages#configure) message: `protocol` (the shell's version), `sampleRate`, `blockFrames`, `channels: 2` and the chosen `encoding`. The studio uses 48000 Hz and 512-frame blocks (`SAMPLE_RATE` and `BLOCK` in `apps/studio/src/audio/backend.ts`).
4. The device answers with the [`ready`](/reference/messages#ready) message.
5. On `ready`, the shell sends the [`state.set`](/reference/messages#state-set) message with the project's values for the instance, then starts sending renders and marks the device **streaming**.

Normative:

- A device MUST send `hello` within 8 s of the flow opening, or the shell stops it ("no hello within 8 s").
- A device MUST answer every `configure` with `ready`. `configure` MAY arrive more than once: before an export the studio re-sends it to every device (`Studio.freshDevices`) so each render starts from a fresh processor. The SDK disposes the old processor and builds a new one from `create` on each `configure`.
- A device SHOULD treat `configure` as the moment to allocate. The SDK calls `create({ sampleRate, blockFrames })` and then applies every parameter once with its current value before replying `ready`.
- The shell MUST NOT send `render` to a device that has not sent `ready`.

## The render loop

The shell puts a [`render`](/reference/messages#render) in the payload of each pull. Its `t0` is the pull’s `start` and its `frames` is the pull’s `length`. The device returns the [`block`](/reference/messages#block) with `handle.reply(id, block)`. The binding delivers the result as `flow.pull.result` for that pull ID.

Live pulls cover one processor block. During export, a device can opt into [grouped offline pulls](./timing#grouped-offline-pulls). The same correlation and cancellation rules apply to the entire interval.

- A device MUST reply to every `render` with exactly one `block`, with the same `t0`, the same `frames` and `frames × 2` interleaved stereo samples in the negotiated encoding.
- A device that declared `hello.reports` (protocol 0.6) MAY send one `report` signal before replying to a pull. The report describes performance decisions or limitations during that render. The device still owes the `block`. Other devices MUST omit reports.
- A device MUST reply only to outstanding pulls. The host checks both the ID and interval. It ignores unsolicited `block` signals and drops stale or repeated results. Use `handle.fail(id, reason)` to reject an invalid interval. Stop pending work for a cancelled or expired `pullId`.
- Effects receive the previous chain stage's output in `render.input`, for the same `t0`. The shell sends an effect's render only after the stage before it has replied. See [Timing and the horizon](/protocol/timing).
- One reply per request is the backpressure: the shell counts renders outstanding per device, and a device with outstanding renders and no reply is starved.

The SDK splits each render at event offsets and calls `DeviceProcessor.render` between events, so a note lands on its exact sample. A device written without the SDK MUST do the same; conformance checks it (see [Testing a module](/sdk/testing)).

## State

The shell owns parameter values and stores them in the project. Device-private state travels as an opaque value.

- The [`state.set`](/reference/messages#state-set) message carries `{ params, device }`: `params` maps every declared param id to a number (the project's value, else the declared default), and `device` is the instance's saved state or `null`. The studio sends it after every `ready` (`Studio.restoreState`). When an effect comes back from bypass, it sends `{ params, device: null }` with the project's stored values only, because a bypassed effect got no renders and missed its param events (`Studio.resyncUnbypassed`).
- The [`state.get`](/reference/messages#state-get) message asks for the same shape back in a [`state`](/reference/messages#state) message with the request's `id`. The SDK answers with `{ params, device: getState() }`. The studio in this checkout does not send `state.get`: params are saved by the shell, and `getState` is not called on save yet.
- A device MAY send the [`param`](/reference/messages#param) message when its own surface changes a value. The shell stores it and schedules it as a `param` event at its frontier, so the device hears its own change in a later render, like any other change. The SDK applies a value only when that event arrives.
- Surfaces MAY send the `state` message unprompted with `id: 'surface'` (a string the shell stores with the instance, accepted only from bundled modules and at most 131072 characters) or `id: 'gesture'` (a recorded performance gesture, accepted only from bundled modules). `SurfaceApi.saveState` and `SurfaceApi.gesture` send these.

## Capture

The `capture` message (`{ type: 'capture', id }`, shell → device) asks a device that draws a surface for a snapshot. `runDevice` answers with a `state` message carrying the same `id` and the return value of `RunOptions.capture()`, and ignores `capture` when no `capture` option is given. The studio sends it only to bundled modules that record performances (today Torus), with a 1500 ms timeout. Devices without a surface MAY ignore it.

## Fault

A device sends the [`fault`](/reference/messages#fault) message when it cannot go on. The SDK sends one when a handler throws (`createDeviceCore.handle`) or when `RunOptions.prepare` rejects. On a fault the shell marks the device **stopped** with the message as its reason and stops rendering it: an instrument's track goes silent, and an effect stage is skipped.

## What the shell does with bad input

The shell never trusts a device. Every case below ends in `Studio.stopDevice`: the device is marked **stopped**, the reason is kept for the UI, sidechain listeners get silence, and the song goes on. A stopped device is reloaded in place with `Studio.reload`.

| Condition | Reason shown |
|---|---|
| no `hello` within 8000 ms of mounting | `no hello within 8 s` |
| `checkHello` returns a reason | `bad hello: <reason>` |
| an instrument in an effect slot, or the reverse | `<name> is an <role>, not allowed in this slot` |
| no encoding both sides support | `no common encoding` |
| `block.t0` not a safe integer, or `block.frames` ≠ the configured block size | `invalid block size or time` |
| `block.pcm` that does not decode to `frames × 2` finite samples | `malformed block` |
| renders outstanding and no reply for more than 1500 ms (`WATCHDOG_MS`) | `no audio for <n> ms` |
| the device flow closes | `channel closed: <reason>` |
| a `fault` message | `device fault: <message>` |

Short of the watchdog, a device with renders outstanding and no reply for longer than the current horizon is shown as **starved**. Its late blocks are replaced by silence in the mixer and counted. It returns to **streaming** on its next block.

Unknown message types are ignored by both sides, and so are malformed `param` reports (an `id` that is not a string or a `value` that is not a number).

## Quarantine for modules loaded from outside

A module loaded by napplet address, or handed over as HTML (LOAD in the studio, or the [`load_module`](/reference/agent-tools#load-module) and [`create_module`](/reference/agent-tools#create-module) agent tools), runs the handshake once in quarantine before it may join a track (`Studio.probeSource`). The quarantine frame is on no track and never routed to the mixer, and it is always closed afterwards.

| Step | Limit | Refused with |
|---|---|---|
| mount and a valid `hello` | 8000 ms (`PROBE_HELLO_MS`) | `no handshake in 8 s`, or the `checkHello` reason |
| an encoding both sides support | — | `no common encoding` |
| `ready`, then one `block` for a silent render at `t0 = 0` | 1500 ms for both (`PROBE_RENDER_MS`) | `bad test render` |
| no second `block` and no `fault` within 60 ms | 60 ms grace | `bad test render` |

Modules that arrive as HTML bytes are also played once: four more renders with a note held (an instrument) or a 220 Hz tone in (an effect), each within 1500 ms, with finite output whose peak stays at or under 4. A module loaded by address skips this pass. See [Modules written at runtime](/agents/runtime-modules).
