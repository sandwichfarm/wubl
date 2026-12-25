---
title: "Standalone FLOW audio profile"
description: "Build a single-file effect and implement the wubl.audio/1 contract for HTML or WebAssembly."
---

# Standalone FLOW audio profile

An instrument turns timed events into stereo samples. An effect takes a stereo input and produces another stereo block for the same interval. Both use `wubl.audio/1` with the [wubl device messages](/reference/messages). FLOW supplies the private channel, ordered commands, credit and cancellation. The shell owns the clock, graph and mix.

The TypeScript contract lives in `@wubl/protocol`. In `packages/protocol/src/`, `audio-flow.ts` defines render work and results, `audio-flow-signals.ts` validates controls, and `audio-flow-samples.ts` manages sample credit. The tests in `packages/protocol/test/audio-flow-session.test.ts` connect a complete host and guest over a private channel.

## Write a gain effect

Save this as `trim.html` and open it as a standalone FLOW module. The shell draws one encoder from the parameter declaration. Turning it schedules a change on the sample clock. A gain of 0.5 halves both channels.

```html
<!doctype html>
<title>Trim</title>
<script type="application/flow">
let gain = 1

window.flow.define({
  profile: 'wubl.audio/1',
  type: 'hello',
  protocol: '0.6.0',
  transport: 'flow',
  name: 'Trim',
  role: 'effect',
  params: [{ id: 'gain', name: 'Gain', min: 0, max: 2, default: 1 }],
  pages: [{ name: 'Main', params: ['gain'] }],
  encodings: ['f32']
}, {
  signal(message) {
    if (message.type === 'configure') {
      if (message.channels !== 2 || message.encoding !== 'f32') throw new Error('Expected stereo Float32')
      flow.signal({ type: 'ready' })
    }
    if (message.type === 'state.get') {
      flow.signal({ type: 'state', id: message.id, state: { params: { gain }, device: null } })
    }
    if (message.type === 'state.set' && Number.isFinite(message.state?.params?.gain)) {
      gain = Math.max(0, Math.min(2, message.state.params.gain))
    }
  },
  process({ start, count, input, output, meta }) {
    const source = new DataView(input.buffer, input.byteOffset, input.byteLength)
    const target = new DataView(output.buffer, output.byteOffset, output.byteLength)
    let next = 0
    for (let frame = 0; frame < count; frame++) {
      while (next < meta.events.length && meta.events[next].t === start + frame) {
        const event = meta.events[next++]
        if (event.kind === 'param' && event.id === 'gain') gain = event.value
      }
      for (let channel = 0; channel < 2; channel++) {
        const offset = frame * 8 + channel * 4
        const sample = meta.hasInput ? source.getFloat32(offset, true) : 0
        target.setFloat32(offset, Math.max(-4, Math.min(4, sample * gain)), true)
      }
    }
  }
})
</script>
```

The document has a title and one inert script. The strict runner executes it with a bounded heap and a time limit. Every callback finishes synchronously. Write into the supplied output and return normally to commit the result. Keep private state such as `gain` between calls. Treat input and output as borrowed views for this call only.

An optional `<template>` before the script can declare a control surface. A range input with an `id` of `gain` delivers changes to `control({ id, phase, value })`. On the `input` phase send `flow.signal({ type: 'param', id, value })`. Apply the scheduled event inside `process` and use `flow.set('gain', gain)` to reflect it. The shell validates edits against the declared controls.

## Open and configure

The selected binding is explicit. For signed Web publications, a single `["T","flow"]` selects the proposed standalone protocol. A missing selector keeps the historical Napplet binding. A guest's `transport` field describes an established session and grants no authority.

1. The shell offers profile `wubl.audio/1`, minor 0, an integer sample rate in Hz, a work capacity and a maximum data size. The guest accepts limits no greater than the offer.
2. The FLOW Ready description MAY contain the complete `hello` above. A device that registers a compact description with `profile`, `name` and `role` MUST send exactly one matching `hello` signal after opening. Provide exactly one introduction per session.
3. The shell validates the [device capabilities](/protocol/), including the role, parameter IDs, encoder pages, presets, latency, reports and optional inputs. A standalone device declares `transport: 'flow'` and `encodings: ['f32']`. The legacy `i16b64` encoding belongs to the compatibility path.
4. The shell sends a `configure` signal with `protocol`, `sampleRate`, `blockFrames`, `channels: 2` and `encoding: 'f32'`. Use the offered rate, from 8,000 to 768,000 Hz. Answer every configuration with a `ready` signal. An export can configure the device again.

The initial introduction has an eight-second ceiling. The live render watchdog is 1,500 ms. A missed audio deadline matters immediately, even when the watchdog has time left.

## Render an interval

One tick is one stereo sample frame. FLOW supplies `start` and `count` for the half-open interval `[start, start + count)`. Both endpoints are nonnegative safe integers. An ordinary call accepts 1 through 8,192 frames. At 48 kHz a note with `t: 48064` in a request starting at 48,000 takes effect at offset 64.

| Work field | Wubl meaning |
| --- | --- |
| `start`, `count` | `render.t0` and `render.frames` |
| `meta.events` | Absolute event times in nondecreasing order. Apply every event at its own frame, preserving ties. |
| `meta.bpm`, `meta.playing` | Positive tempo and transport state for this interval |
| `meta.offline`, `meta.recording` | Optional flags. Send true or omit. Silence live inputs during offline work. |
| `meta.offlineBlockFrames` | Optional 512 for a grouped offline request |
| `meta.hasInput`, `meta.hasSidechain` | True when the corresponding plane is present, otherwise omitted |
| `input` | Effect input followed by the sidechain, skipping absent planes |
| `output` | Exactly one plane of `count × 8` bytes |

Each plane contains interleaved little-endian Float32 samples, left then right. Frame *i* begins at byte *8i* within the plane. Every sample MUST be finite. A main input can be the sum of many tracks. Send that sum unchanged, including peaks above 4 in either direction. A sample upload or sidechain MUST stay within ±4. A malformed optional sidechain becomes silence. A declared plane with missing or extra bytes is a framing error. An instrument receives no effect input, and only a device declaring `sidechain: true` can receive that plane.

A processor MUST keep every newly generated sample within ±4. It MAY pass through the exact finite main input at the same frame and channel during bypass. The host MUST check any returned value outside ±4 against its own snapshot of the main input for that ordinal. Reject a mismatch, a missing snapshot or any attempt to use the other channel, sidechain or an earlier request. A host need only retain the snapshot for blocks containing peaks outside ±4. Release it when the ordinal retires. Instruments have no main input and cannot use this exception.

The wire Work metadata wraps the profile metadata as `{ outputBytes, value }`. A Wasm mailbox receives only the profile value after its interval prefix. A result contains raw stereo bytes and may carry `{ ms }` with a finite, nonnegative render duration. A 512-frame result without metadata occupies 4,096 sample bytes and a 32-byte FLOW header. Reject even a one-byte discrepancy. Require one accepted result for the outstanding ordinal and the same interval before scheduling the next stage.

The [event order](/protocol/timing#event-order) applies to `panic`, `off`, `param`, `fx`, sample `zone`, `on` and module-defined `data`. Honor repeated assignments to the same parameter in order. A zone carries the sample ID, source start and length, transposition in semitones, linear gain and optional reverse playback. Ignore undeclared per-note effects. A seek can change the next start. Never derive the clock from arrival times.

### Offline spans

A processor declaring `offlineSpans: true` can receive two through eight consecutive 512-frame blocks with identical tempo and playback state. The shell groups only approved event-free offline work with no recording, sidechains, sample player or reports. Invoke the processor once per original block in order, at offset zero, preserving the absolute start and the corresponding input and output slices. Return one combined result. Validate the entire result before releasing any slice.

## Control signals and state

Control messages travel in Signal metadata. The deterministic CBOR subset allows finite numbers, safe integers, strings, booleans, null, arrays, plain maps with string keys and small byte strings. Omit absent fields. Metadata has a 64 KiB limit including the envelope, a depth limit of 24 and a budget of 16,384 items. Use raw data for sample bytes.

| Direction | Signals |
| --- | --- |
| Shell to device | `configure`, `state.get`, `state.set`, `capture`, `sample.chunk`, `sample.drop`, `surface`, `motion`, `fullscreen` |
| Device to shell | `hello`, `ready`, `param`, `param.batch`, `state`, `report`, `fault`, `sample.ack`, `surface`, `motion`, `fullscreen` |

Send a single control change with `{ type: 'param', id, value }`. A preset MAY send one `{ type: 'param.batch', changes: [{ id, value }, …] }` after `ready`. Each batch MUST contain 1–256 changes in application order, with distinct declared IDs and finite values within the declared ranges. Omit unchanged values and send no signal for an empty edit. A batch MUST have no data bytes. The host MUST validate the entire batch before applying any entry. An invalid batch terminates the binding without applying a partial preset. Studio saves the edit as one undo step and schedules the changes in the supplied order. This signal consumes one ordinary signal credit and observes the same metadata limits. Canvas gesture proposals in `surface` keep their separate four-control bound.

Reply to `state.get` with `{ type: 'state', id, state: { params, device } }` using the request's string ID. Keep the module-specific schema, clock position and deterministic seed in `device` when needed. The project owns the implementation pin. Validate a compatible snapshot before replacing state at an ordered boundary. A `capture` request uses its own ID and a `state` reply. A surface can report private patch data or a live gesture with IDs `surface` or `gesture`.

A device declaring `reports: true` may send a bounded performance report before its matching result. A report never completes a render. A fatal device error uses `{ type: 'fault', message }`. On an invalid result, transport failure or timeout, retire pending work and stop the affected path. Keep other tracks scheduled. Fail an affected export visibly.

### Performance report encoding

The ordinary report is a metadata map. To fit long reports in one signal, `audio-flow-reports.ts` can send `format: 'utf16le/1'` alongside `type: 'report'`, `t0`, `frames`, `summary` and `dropped`. The `entries` array then contains one tuple per report entry.

```text
[kind, mode, detailLength, suggestionLength, event, note, frame, bar, beat]
```

Kind indexes 0 through 3 mean inferred, adjusted, infeasible and limited. Mode 0 means absent. Modes 1 through 3 mean FREE, ASSIST and HUMAN. Use null for absent numeric fields. The data span concatenates each entry's detail then suggestion as little-endian UTF-16 code units, with no separators or terminators. Lengths count code units. An absent suggestion has zero length. Receivers MUST consume the entire span.

At 256 entries and 240 units per text field the data occupies 245,760 bytes. The compact array uses at most 52 metadata bytes per row. The complete signal fits the 256 KiB callback budget. A processor supporting the full report size SHOULD negotiate at least 245,760 data bytes.

### Sample credit

Only devices declaring `samples: true` can receive sample uploads. The host lends the sender an immutable stereo Float32 source at the configured sample rate. Each instance has a budget of 33,554,432 stereo frames, including a partial upload.

1. Send `{ type: 'sample.chunk', serial, id, frames, offset }` with raw little-endian stereo data. The serial starts at 1 per session and increases for each new upload. The string ID names the sample. The total length and zero-based offset are in stereo frames.
2. Send at least one frame and at most the negotiated byte limit rounded down to a whole frame, capped at 4 MiB. Keep one chunk outstanding. The receiver checks the serial, ID, total, expected offset, bounds and sample values.
3. Return `{ type: 'sample.ack', serial, id, offset }` without data. The offset is the first frame after the accepted chunk. Only this exact acknowledgment permits the next chunk.
4. The last acknowledgment has `offset === frames`. Expose the complete `sample.load` to the processor once, then resume queued controls and work. A late or duplicate acknowledgment, an interrupted sequence or a missing credit faults the path. Use `{ type: 'sample.drop', id }` to release a sample before reusing its ID.

## Compiled surfaces and motion

A compiled processor can declare `surface: { w, h }` with integer dimensions from 1 through 2,048. The shell sends `{ type: 'surface', event }`. The event type can be `frame` with `time`, `width` and `height`, or `pointerdown`, `pointermove`, `pointerup` or `pointercancel` with `pointerId`, `x`, `y`, `width` and `height`. A `keydown` carries an arrow `key` and boolean `shift`. Drawing MUST leave synthesis unchanged. The accepted shapes are in `audio-flow-surface.ts`.

Reply to a frame with `{ type: 'surface', draw }`. A gesture can propose one to four distinct parameter changes in `{ type: 'surface', params: [{ id, value }] }`. The host checks gesture credit, IDs and parameter ranges before scheduling changes.

Each display list allows 64 commands, with colors in `#RRGGBB` or `#RRGGBBAA` form and coordinates from −4,096 through 4,096.

| Command `op` | Additional fields |
| --- | --- |
| `rect` | `x`, `y`, `w`, `h`, `color`. Dimensions from 0 to 4,096 |
| `circle` | `x`, `y`, `r`, `color`. Radius from 0 to 4,096 |
| `path` | Flat `points` array of x,y pairs, positive `width` up to 32 and `color`. At least two pairs per path and at most 512 pairs total |
| `text` | `x`, `y`, `size` from 6 to 64, `text` up to 128 characters and `color` |

A device can request motion with `{ type: 'motion', enabled }`. The host owns consent and answers with status `on`, `off`, `denied` or `unavailable`. Authorized readings use `status: 'sample'` and include the absolute `frame`, `beta` in ±180 degrees, `gamma` in ±90 degrees and screen `angle` of 0, 90, 180 or 270 degrees. Record authorized changes against the sample clock for deterministic replay.

The corresponding fullscreen request is `{ type: 'fullscreen', enabled }`. The host controls eligibility and reports `{ type: 'fullscreen', available, active }` with boolean values. A request alone grants no permission.
