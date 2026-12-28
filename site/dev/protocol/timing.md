---
title: "Timing and the horizon"
description: "Absolute sample frames, blocks, the render horizon, event order within a frame, and how effects, sidechains and export fit the same clock."
---

# Timing and the horizon

```json
{ "type": "render", "t0": 96256, "frames": 512, "bpm": 120, "playing": true,
  "events": [
    { "t": 96300, "kind": "param", "id": "cutoff", "value": 800 },
    { "t": 96300, "kind": "fx", "note": 48, "id": "slide", "value": 1 },
    { "t": 96300, "kind": "on", "note": 48, "vel": 0.9 },
    { "t": 96600, "kind": "off", "note": 36 }
  ] }
```

## Absolute frames

Every time in the protocol is an absolute sample frame on the shell's clock (`Render.t0`, `DeviceEvent.t`), at the `sampleRate` from `configure`. Frames are integers and never wrap. A block covers `[t0, t0 + frames)`, and the mixer plays it starting at frame `t0` exactly.

- Every event in a `render` MUST satisfy `t0 ≤ t < t0 + frames`, and events MUST be sorted by `t` (`Render.events` in `packages/protocol/src/index.ts`).
- The device MUST apply an event at sample offset `t − t0` of the block. The SDK does this by calling `DeviceProcessor.render(out, offset, frames, ctx)` for each span between events, with `ctx.frame` set to the absolute frame of `out[offset]` (`createDeviceCore` in `packages/device/src/core.ts`).
- Consecutive renders to one device are normally contiguous (`t0` advances by `frames`), but a device MUST NOT assume it: after a long stall the studio skips the frontier ahead instead of rendering the past (`Studio.pump`), and before an export it starts a separate offline timeline.

### Clock gaps and imported projects

The Studio editor uses whole musical ticks. Imported projects may contain fractional note positions, durations or launch intervals. The planner preserves those values and assigns each event to the block containing its projected sample. A positive gate shorter than one sample lasts one sample. An attack on the last frame can therefore have its release in the next block.

Live tempo edits take effect on the first uncommitted grid tick. The planner tracks attacks already sent for each source. Changing one track lets the new source start immediately without replaying notes on other tracks. At low tempos a short block can have no grid tick. Pending grid changes then wait for the block that owns the next tick.

After a clock jump, the planner releases overdue held notes at the first frame it can still deliver. It does this before new attacks can reuse a pitch or a parameter lock. A new lock at that frame suppresses the corresponding restore. Other events keep their original order. A module continues to reject an event outside its assigned interval.

## Blocks

`configure.blockFrames` fixes the processor block size. The studio uses 512 frames at 48000 Hz (`BLOCK`, `SAMPLE_RATE` in `apps/studio/src/audio/backend.ts`). A reply MUST match the requested interval. The SDK accepts only integral lengths from 1 to 8192 frames.

### Grouped offline pulls

Studio can group two to eight consecutive, event-free offline blocks in one [FLOW Work request](/protocol/standalone#offline-spans). It checks the bundled artifact, `transport: 'flow'`, `f32` and `hello.offlineSpans: true`. Live requests, sidechains, sample players and devices that produce reports keep their usual block size.

The grouped request specifies `offlineBlockFrames: 512`. Its `frames` covers the entire interval, with the same tempo and playback state throughout. An effect gets one contiguous stereo Float32 input. The processor MUST run once per 512 frames in order, at offset zero, with the corresponding input and output views and the absolute frame of that block. It MUST return one Float32 result for the full interval. This keeps envelope, filter and noise state identical to separate requests.

Without that marker the SDK follows ordinary render semantics. Each group consumes one FLOW credit. The studio validates every sample before passing individual blocks to the next stage.

## The horizon

The shell requests enough audio to cover the render horizon plus one block. At 48 kHz, a 40 ms lock and a 512-frame block give a lead of 2,432 frames. This is a scheduling target. Hardware buffering and microphone capture add their own latency.

```text
leadFrames = round(horizonMs × sampleRate / 1000) + blockFrames
```

The browser uses `RenderLead` in `rust/time/src/horizon.rs`. The native mixer in `apps/desktop/audio/src/mixer.rs` computes its target on the audio callback. Both begin at 40 ms. A manual lock fixes the horizon.

| Condition while unlocked | Response |
|---|---|
| A mixer misses audio | Add 10 ms at most once per 12 blocks, up to 150 ms. |
| No misses for ten seconds above 40 ms | Reduce by 10 ms, then take further steps about every two seconds down to 40 ms. |
| Sustained playback with ample headroom | The load governor can try 30 ms, then 20 ms, with at least five seconds of stable playing per step. |
| A live sidechain is arming or consuming input | Defer voluntary increases that would spend queued microphone input. The response to actual starvation remains available. |

A device sees the horizon only as renders arriving early: a `render` for `t0` arrives roughly one lead before frame `t0` plays. Consequences for a device:

- It MUST NOT use wall-clock time for anything audible. `performance.now()` is fine for drawing a surface, never for DSP.
- `render.playing` and `render.bpm` describe the block being rendered, not the moment the message arrives. With tempo automation `bpm` can differ from one block to the next.
- A device that replies late is shown as starved when its silence exceeds the current horizon; its late audio is not played, because the mixer has already passed that frame.

Live input (keyboard, MIDI, a turned encoder) enters at the frontier, so it sounds about one lead late. Sequenced events are scheduled at their exact frame regardless of the horizon.

## Event order

Several events can share a frame. The shell sorts by `t`, then by rank (`eventRank` in `packages/engine/src/scheduler.ts`):

| Rank | Kind |
|---|---|
| 0 | `panic` |
| 1 | `off`, Torus `data` with `action: 'stop'` |
| 2 | `param` |
| 3 | `fx`, `zone` |
| 4 | `on`, other `data` |

Events of equal rank at the same frame retain their input order. A note's parameter locks (`param`) come first, then its note FX (`fx`), then its `on`. The SDK applies events in the order received, so `noteFx(note, id, value)` is always called before the `noteOn(note, …)` it modifies (protocol 0.2). If a note has no value for a declared effect, the device receives no `fx` event and uses the spec's `default`.

Parameter locks need no device code: the scheduler sends a lock as a plain `param` event at the note-on frame and sends the base value back at the note's release, unless another sounding note still holds a lock on that param.

The `data` event kind (protocol 0.5) carries module-defined data on the same clock as notes. The protocol does not define its payload: the format belongs to the module, the shell sends it only to a module whose format it knows, and the module validates it. Today only the bundled Torus receives `data` events; the shell orders a Torus stop command like an `off`.

## Effects

An effect's `render` for `t0` carries the previous stage's `block` for `t0` as `render.input`, and the param events for that effect. Effects get no note events. An effect on a return or on the master chain gets the bus's summed input for `t0` instead: the sends' sum, or the whole mix, built once every track chain has replied for `t0` (`BusRouter`, see [Architecture](/start/architecture#routing-sends-returns-and-the-master-chain)). The bus adds one more round trip, not a block of latency. The studio sends it once the previous stage has replied (`Studio.onBlock`), so a chain of N stages costs N round trips inside the same horizon, not N blocks of latency. In the SDK, `ctx.input` is indexed like `out` (`ctx.input[(offset + i) * 2]` is the left sample).

## Sidechain

A device that declared `hello.sidechain: true` (protocol 0.3) may receive `render.sidechain`: the source track's chain output for the same `t0`, pre-fader, in the same encoding and length as `block.pcm`. The instrument's render waits for that block (`SidechainRouter` in `packages/engine/src/sidechain.ts`), so no latency is added. No `sidechain` field means silence: no source picked, a source that stopped, a block already late at the audible frame, or the edges of an export. Live input as a sidechain arrives about one lead plus a jitter buffer late and is silence in an export. The studio delivers sidechains to instruments in this version.

## Offline rendering

Export (`Studio.exportWav`) reconfigures participating devices and renders a separate timeline with `render.offline: true`. A device MUST render the same bytes offline as live for the same events and inputs. Treat live input as silence during export.

The export scheduler tracks completed rows across the required mixer rings. Once more than 32 rows are pending it flushes partial groups and waits for room to refill up to eight rows together. Progress checks and cancellation remain active. Completion requires the final partial group and effects tail to drain. If no required block returns for five seconds, Studio reports a stall. An interactive export can wait for the module or be cancelled. A missing row with no outstanding work fails the render.

`render.recording: true` is set only for interactive modules that record their own performance (today the bundled Torus) while the transport records.
