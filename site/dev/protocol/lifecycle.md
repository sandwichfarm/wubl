---
title: "Lifecycle"
description: "The order of device protocol messages from flow open to the render loop, and what the shell does on a fault, a bad reply or a timeout."
---

# Lifecycle

Every Studio processor uses a private [standalone FLOW](/protocol/standalone#open-and-configure) session with profile `wubl.audio/1`. FLOW Ready can carry a complete `hello` or a compact description followed by one matching `hello` signal. Work and Result carry timed audio. Configuration, state and sample credit use signals. On the native carrier a report must accompany the Result for its exact interval.

The diagram shows the callback names seen by an older NAP-FLOW document. The adapter translates them inside the sandbox. A new [single-file HTML module](/protocol/standalone#write-a-gain-effect) uses `window.flow.define` and writes into the supplied output during `process`.

```text
shell                                   device
  │  install adapter, open local handle    │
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
  │                    reply(id, block)    │  exactly one per render
  │ ◄───────────────────────────────────── │
  │  …                                     │
```

The [message reference](/reference/messages) lists the fields. In `packages/host/src/`, `flow-mount.ts` selects the projection and `flow-processor.ts` checks the private session. Studio owns the graph and playback watchdog. The SDK's `createDeviceCore` in `packages/device/src/core.ts` applies the device messages.

## Opening a flow

The host checks the publication selector and saved pin before starting a guest. It mounts an HTML frame or a supervised Wasm worker. Admission allows up to 8,000 ms for a valid introduction. A timeout ends that launch.

An older Napplet document runs in an opaque `srcdoc` frame with `sandbox="allow-scripts"` and a zero-network content security policy. The host checks the window, origin and one-time port handoff. A repeated handoff, navigation or permission change revokes the frame. The adapter exposes the [historical device handle](/protocol/#historical-nap-flow) only inside that frame. Either the NAP-FLOW listener or an older inbound INC callback can claim the instance. The first active listener wins. An SDK document opened outside a compatible host can show the [outside-wubl notice](/tooling/outside-wubl).

## Handshake: hello, configure, ready

1. The device sends the [`hello`](/reference/messages#hello) message as soon as the flow opens. `runDevice` sends it at once, or after `RunOptions.prepare` resolves if one is given.
2. The shell validates it with `checkHello` (`packages/protocol/src/index.ts`), checks that the role fits the chain slot (an instrument in slot 0 of a track, an effect in an effect slot on a track, return or master chain), and requires `f32` on the private session. The historical guest adapter uses `negotiateEncoding` to select its local script’s encoding.
3. The shell sends the [`configure`](/reference/messages#configure) message: `protocol` (the shell's version), `sampleRate`, `blockFrames`, `channels: 2` and the chosen `encoding`. The studio uses 48000 Hz and 512-frame blocks (`SAMPLE_RATE` and `BLOCK` in `apps/studio/src/audio/backend.ts`).
4. The device answers with the [`ready`](/reference/messages#ready) message.
5. On `ready`, the shell sends the [`state.set`](/reference/messages#state-set) message with the project's values for the instance, then starts sending renders and marks the device **streaming**.

Normative:

- A device MUST send `hello` within 8 s of the flow opening, or the shell stops it ("no hello within 8 s").
- A device MUST answer every submitted `configure` with exactly one `ready`. Before export, Studio configures participating devices again (`Studio.freshDevices`). The SDK disposes the old processor and calls `create` again.
- A device SHOULD treat `configure` as the moment to allocate. The SDK calls `create({ sampleRate, blockFrames })` and then applies every parameter once with its current value before replying `ready`.
- The shell MUST wait for the latest configuration’s `ready` before sending a render. An earlier acknowledgement, even one waiting in the inbox when the listener subscribes, cannot release the new configuration. Pending work and dependent chains from the old configuration are retired. An unsolicited or overdue `ready` closes the binding.

## The render loop

One FLOW Work request supplies the interval and a [`render`](/reference/messages#render). Each Result must match its generation, ordinal, start and frame count. A historical NAP-FLOW script sees a pull with `start === t0` and `length === frames`. It returns a [`block`](/reference/messages#block) with `handle.reply(id, block)`. The adapter uses the original pull to complete the native Result.

Live pulls cover one processor block. During export, a device can opt into [grouped offline pulls](./timing#grouped-offline-pulls). The same correlation and cancellation rules apply to the entire interval.

- A device MUST reply to every `render` with exactly one `block`, with the same `t0`, the same `frames` and `frames × 2` interleaved stereo samples in the negotiated encoding.
- A device declaring `reports: true` MAY include performance reports for this exact interval. The native host checks all reports and PCM before delivering the reports followed by the block. Rejecting or cancelling the result suppresses publication.
- A device MUST reply only to outstanding requests. A signal carrying a `block` cannot settle a pull. In the historical guest adapter, `handle.fail(id, reason)` on the current pull faults the binding.
- Effects receive the previous chain stage's output in `render.input`, for the same `t0`. The shell sends an effect's render only after the stage before it has replied. See [Timing and the horizon](/protocol/timing).
- Session credit and queue bounds limit outstanding work. The historical adapter allows one pending operation, including a delayed reply. Cancelled work already submitted holds its credit until retirement. A late answer cannot complete a replacement.

The SDK splits each render at event offsets and calls `DeviceProcessor.render` between events, so a note lands on its exact sample. A device written without the SDK MUST do the same; conformance checks it (see [Testing a module](/sdk/testing)).

## State

The shell owns parameter values and stores them in the project. Device-private state travels as an opaque value.

- The [`state.set`](/reference/messages#state-set) message carries `{ params, device }`: `params` maps every declared param id to a number (the project's value, else the declared default), and `device` is the instance's saved state or `null`. The studio sends it after every `ready` (`Studio.restoreState`). When an effect comes back from bypass, it sends `{ params, device: null }` with the project's stored values only, because a bypassed effect got no renders and missed its param events (`Studio.resyncUnbypassed`).
- The [`state.get`](/reference/messages#state-get) message asks for the same shape back in a [`state`](/reference/messages#state) message with the request's `id`. The SDK answers with `{ params, device: getState() }`. The studio in this checkout does not send `state.get`: params are saved by the shell, and `getState` is not called on save yet.
- A device MAY send the [`param`](/reference/messages#param) message when its own surface changes a value. The shell stores it and schedules it as a `param` event at its frontier, so the device hears its own change in a later render, like any other change. The SDK applies a value only when that event arrives.
- A bundled surface MAY use `SurfaceApi.saveState` to send a string with `id: 'surface'`, limited to 131,072 UTF-16 code units. The [surface save protocol](/protocol/standalone#surface-saves-and-restores) accounts for framing and restores the entire patch. Torus also uses `id: 'gesture'` to record a performance action.

An earlier standalone build can have a smaller state limit. Studio keeps a restore inline when it fits. If the pinned guest cannot accept a larger binary restore, stop that session. Never truncate a patch or silently replace a saved implementation.

## Capture

The `capture` message (`{ type: 'capture', id }`, shell → device) asks a device that draws a surface for a snapshot. `runDevice` answers with a `state` message carrying the same `id` and the return value of `RunOptions.capture()`, and ignores `capture` when no `capture` option is given. The studio sends it only to bundled modules that record performances (today Torus), with a 1500 ms timeout. Devices without a surface MAY ignore it.

## Fault

A device sends the [`fault`](/reference/messages#fault) message when it cannot go on. The SDK sends one when a handler throws (`createDeviceCore.handle`) or when `RunOptions.prepare` rejects. Studio marks the device **stopped** and records the reason. During playback a stopped instrument falls silent and the shell skips a stopped effect.

Studio clears readiness and the record of samples sent to this instance, cancels recovery, revokes [Torus surface access](/protocol/standalone#compiled-surfaces-and-motion) and releases the route. It closes the guest handle if the channel is still open. Late replies cannot reactivate it. A retry mounts a fresh instance.

## What the shell does with bad input

Admission can reject a device before it starts. During playback, an invalid session or result can close the device before Studio sees the offending message. Studio records the reason, silences dependent inputs and keeps the remaining tracks scheduled. These are common diagnostics.

| Condition | Reason shown |
|---|---|
| no `hello` by the admission deadline | `device did not start` or `no hello within 8 s` |
| `checkHello` returns a reason | `bad hello: <reason>` |
| an instrument in an effect slot, or the reverse | `<name> is an <role>, not allowed in this slot` |
| no encoding both sides support | `no common encoding` |
| missing `ready` eight seconds after the first unanswered configuration | `missing processor ready` |
| a block with the wrong start or length | `invalid processor reservation` or `invalid block size or time` |
| `block.pcm` that does not decode to `frames × 2` finite samples | `malformed block` |
| renders outstanding and no reply beyond the live watchdog | `no audio for <n> ms` |
| the device flow closes | `channel closed: <reason>` |
| a `fault` message | `device fault: <message>` |

The ordinary live watchdog allows 1,500 ms without a reply, extended to 6,000 ms during loading. It accounts for stalls in Studio itself. A missed mixer deadline causes silence and counts immediately, even when the watchdog has time left. [Offline rendering](/protocol/timing#offline-rendering) tracks progress separately.

The audio profile rejects unknown signals and malformed parameter reports. A `param` must name a declared control and carry a finite value within its range. A failed preset batch applies no partial changes.

## Quarantine for modules loaded from outside

A module loaded by address or supplied as HTML runs a trial before it joins a track (`Studio.probeSource`). The isolated instance stays off the mixer graph and is always closed afterwards. Both LOAD and the [`load_module`](/reference/agent-tools#load-module) and [`create_module`](/reference/agent-tools#create-module) tools use these checks.

| Step | Limit | Refused with |
|---|---|---|
| mount and a valid `hello` | 8000 ms (`PROBE_HELLO_MS`) | `no handshake in 8 s`, or the `checkHello` reason |
| an encoding both sides support | — | `no common encoding` |
| `ready`, then one `block` for a silent render at `t0 = 0` | 1500 ms for both (`PROBE_RENDER_MS`) | `bad test render` |
| no second `block` and no `fault` within 60 ms | 60 ms grace | `bad test render` |

Modules that arrive as HTML bytes are also played once: four more renders with a note held (an instrument) or a 220 Hz tone in (an effect), each within 1500 ms, with finite output whose peak stays at or under 4. A module loaded by address skips this pass. See [Modules written at runtime](/agents/runtime-modules).
