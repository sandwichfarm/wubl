---
title: "Standalone FLOW audio profile"
description: "Build a single-file effect and implement the wubl.audio/1 contract for HTML or WebAssembly."
---

# Standalone FLOW audio profile

An instrument turns timed events into stereo samples. An effect takes a stereo input and produces another stereo block for the same interval. Both use `wubl.audio/1` with the [wubl device messages](/reference/messages). FLOW supplies the private channel, ordered commands, credit and cancellation. The shell owns the clock, graph and mix.

The TypeScript contract lives in `@wubl/protocol`. In `packages/protocol/src/`, `audio-flow.ts` defines interval semantics and packed compatibility, `audio-flow-native.ts` binds independent processing buffers, `audio-flow-signals.ts` validates controls and `audio-flow-samples.ts` manages sample credit. The tests in `packages/protocol/test/audio-flow-channel.test.ts` and `audio-flow-session.test.ts` exercise both carriers over private channels.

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

A signed Web publication with a single `["T","flow"]` selects standalone HTML. A missing selector or a single `["T","napplet"]` selects the [historical authoring interface](/protocol/#historical-nap-flow). Ambiguous selectors fail admission. The host checks the original event, blobs and any saved pin. The guest’s `transport` field is diagnostic and grants no authority.

1. The shell offers profile `wubl.audio/1`, minor 0, an integer sample rate in Hz, a work capacity and a maximum data size. The guest accepts limits no greater than the offer. An offer with `carrier: 'native'` requires the same selection in Ready. Omission selects the packed carrier. The trusted adapter handles negotiation for authored documents.
2. The FLOW Ready description MAY contain the complete `hello` above. A device that registers a compact description with `profile`, `name` and `role` MUST send exactly one matching `hello` signal after opening. Provide exactly one introduction per session.
3. The shell validates the [device capabilities](/protocol/), including the role, parameter IDs, encoder pages, presets, latency, reports and optional inputs. A standalone device declares `transport: 'flow'` and `encodings: ['f32']`. The legacy `i16b64` encoding belongs to the compatibility path.
4. The shell sends a `configure` signal with `protocol`, `sampleRate`, `blockFrames`, `channels: 2` and `encoding: 'f32'`. Use the offered rate, from 8,000 to 768,000 Hz. Answer every configuration with a `ready` signal. An export can configure the device again at that rate. Use a new binding for a different rate.

FLOW Ready opens the session. The audio `ready` signal acknowledges a configuration. The host accepts a render only after the latest requested configuration has been acknowledged. A newer configuration invalidates pending work on affected chains, even when a sample upload delays submission. An earlier `ready` buffered before a callback attaches cannot satisfy the new configuration.

The initial introduction has an eight-second ceiling. The host also allows eight seconds from the first outstanding submitted `configure` for its acknowledgements. Further submissions while one is outstanding do not restart that deadline. An unsolicited or overdue `ready` closes the binding. The ordinary live render watchdog allows 1,500 ms. A missed mixer deadline matters immediately.

## Render an interval

One tick is one stereo sample frame. FLOW supplies `start` and `count` for the half-open interval `[start, start + count)`. Both endpoints are nonnegative safe integers. An ordinary call accepts 1 through 8,192 frames. At 48 kHz a note with `t: 48064` in a request starting at 48,000 takes effect at offset 64.

The following table describes an authored `window.flow.define` callback. Use this same shape for strict documents on either carrier.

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

A processor MUST keep every newly generated sample within ±4. It MAY pass through the exact finite main input at the same frame and channel during bypass. The host MUST check any returned value outside ±4 against its own snapshot of the main input for that ordinal. Reject a mismatch, a missing snapshot or any attempt to use the other channel, sidechain or an earlier request. A host need only retain the snapshot for blocks containing peaks outside ±4. Release it when the ordinal retires, including after cancellation. Instruments have no main input and cannot use this exception.

A result contains exactly `count × 8` stereo bytes and may carry `{ ms }` with a finite, nonnegative render duration. Reject even a one-byte discrepancy. Require one accepted result for the outstanding ordinal and the same interval before scheduling the next stage. The Wubl native host requires `elapsedMs` from the trusted executor. Use that measurement, including zero, and still validate any supplied `ms`.

An instrument and its insert can each be an iframe or a Wasm processor. The four combinations preserve the same frame interval and sample rules. Validate the first Result before granting the next stage’s input. A compiled stage keeps its mailbox in private memory even when both stages use Wasm.

The [event order](/protocol/timing#event-order) applies to `panic`, `off`, `param`, `fx`, sample `zone`, `on` and module-defined `data`. Honor repeated assignments to the same parameter in order. A zone carries the sample ID, source start and length, transposition in semitones, linear gain and optional reverse playback. Ignore undeclared per-note effects. A seek can change the next start. Never derive the clock from arrival times.

### Processing layouts

| Path | Metadata | Processing buffers |
| --- | --- | --- |
| Single-file HTML | Complete map | The strict interpreter receives independent storage and presents one contiguous input to the script. It copies output back across the interpreter boundary. |
| Approved native application JavaScript | Complete map or eligible scalar | A lone plane uses `input`. When both are present, main uses `input` and sidechain uses `auxiliary`. `decodeNativeAudioWork` exposes direct Float32 views and a fresh zeroed `destination`. |
| Wasm | Profile value in the guest's private mailbox after its interval prefix | The trusted executor copies authorized planes into private memory in main, sidechain order. The guest writes directly to a borrowed destination. Only the exact result span leaves private memory. |
| Historical Napplet HTML | Complete map | The trusted adapter translates legacy callbacks inside the sandbox. It converts any `i16b64` there, snapshots the historical reply into its own output and returns a native Float32 Result. |
| Packed compatibility | `{ outputBytes, value }` wraps the map in a packed Work record | The record carries main then sidechain, skipping absent planes. A 512-frame response with no metadata occupies 4,096 sample bytes and a 32-byte FLOW header. |

A map carries the fields in the callback table. The native carrier handles bounded shallow scalar maps and lists directly. Complex values use the checked deterministic CBOR representation. Native control messages stay ordered on the same channel as work. The host restores archived standalone HTML with its original packed or native carrier. Only the exact registered document can use the native archive policy. A saved hash alone cannot select that policy. Historical Napplet HTML uses the native adapter above. Archived compiled builds always receive the complete map.

`audio-flow-tempo.ts` defines one compact form. The Wubl host MUST independently verify a matching application digest and pin for the current JavaScript or compiled build, or the permit for a native archived document, before enabling this form. Only a playing, 512-frame request with an empty event list, no sidechain and no extra flags or fields can carry the positive finite BPM alone. An integer BPM MUST be a safe integer. The primary byte count is zero or 4,096. Only an effect accepts 4,096. The receiver reconstructs the fixed fields and MUST reject an auxiliary plane. Every other request uses a map. Strict documents always receive a map.

For up to four ordinary `on`, `off`, `param` or `panic` events in the same live shape, the application adapter can validate the original records and reuse their list in a complete map. This shortcut requires exact own data fields and scalar values. The general encoder handles larger lists, extensions and all other event shapes. Both paths enforce the same event rules.

### Ownership and validation

The graph grants transfer only to a final reader of the entire main allocation. A grant covers every external reference, including custom properties on typed arrays, which the profile treats as atomic views. `exclusiveRenderInput` in `audio-flow-spans.ts` checks the actual view extent and walks bounded render data descriptors for aliases, including data events and an invalid optional sidechain. The closed scalar shape proves this directly. Other readers, sidechain consumers and recovery paths retain access through borrowing or an independent snapshot.

A separate host worker adds one private post before guest work. The sending adapter, `isolateRenderForHost` in `@wubl/protocol/host`, builds a render containing only profile fields. A borrowed full allocation is captured by the post. A subrange gets a new exact allocation and transfers that allocation. Two borrowed views of the same complete plane keep their alias in the private worker snapshot. The receiving host decides whether it owns the final reader for the next transfer.

Empty events and closed scalar edits need no generic codec at this boundary. Other nonempty event trees pass through the bounded metadata codec to isolate even a short byte view of a large slab. Invalid optional geometry becomes silence before the post. The receiving host checks actual sample values and creates any peak evidence once.

| Condition | Native profile work outside DSP |
| --- | --- |
| Exact, fixed, exclusive main | One finiteness and peak scan. Transfer detaches the sender on a successful post. |
| Borrowed complete plane | A synchronous post snapshots borrowed bytes. A delayed send takes its own snapshot before returning to the caller. |
| A slice of a larger allocation | One exact copy per disclosed slice keeps adjacent bytes private. |
| Main outside ±4 | One extra private copy of the main plane, charged as retained bytes. The sidechain never supplies evidence. |
| Optional sidechain | One validity scan. A bad sidechain is omitted. If both borrowed planes name the same allocation, the carrier isolates them. |
| Result | The host checks every Float32 word once. Values outside ±4 must match the private snapshot bit for bit at the same sample index. Accepted native PCM is a view over the returned allocation. |

Each ordinary 512-frame plane is 4,096 bytes. `packages/protocol/test/audio-flow-cost.test.ts` checks the profile's constructor and sample-read counts. The counts exclude the fresh destination, browser transport, private interpreter or Wasm memory, and rendering. A transfer authorizes a change of ownership. Browser-internal physical copies depend on the execution environment.

### Graph ownership and recovery

A receiver waiting on a track sidechain consumes blocks in dispatch order. A later source reply or silence from a refused source waits for earlier blocks. An ordered reply borrows the source until the receiver has captured it. A blocked reply must outlive the source callback. The router copies it once for all blocked readers before the Web mixer can detach the source. It also snapshots live capture when a waiting reader would otherwise retain reusable scratch storage. Cancelling a job releases its retained reference. The live expiry clock never runs against an offline export.

When an unsent receiver block expires, the live router keeps at most one release per MIDI key or one panic, and up to 256 current base parameter edits. Recheck the edits against any later changes and active automation, then apply the remaining events at the next live block start in normal event order. Never replay a skipped attack, arbitrary module command or expired audio.

The optional sink worker admits each stage separately. Before the trusted private post, `isolateStageEvents` in `@wubl/protocol/host` borrows empty lists and bounded scalar events. For complex data or an inconclusive size estimate, the adapter encodes and decodes the metadata under the exact byte limit. A small byte view exposes only its own span. Every stage uses these checks, including a historical document feeding a current FLOW processor. The host checks readiness again after reading all event data. A configuration change can invalidate a previously checked stage.

After a sink failure the host freezes every affected channel and prepares replacement queues before notifying the graph of lost requests. A refusal can release a dependent sidechain or bus while the other processors are reconnecting. This order keeps those requests off retired channels. Each replacement still has to prove its identity, state and readiness. If duplicate render times make ownership ambiguous, the host closes the route and discards the unresolved work.

### Offline spans

A processor declaring `offlineSpans: true` can receive two through eight consecutive 512-frame blocks with identical tempo and playback state. The shell groups only approved event-free offline work with no recording, sidechains, sample player or reports. Invoke the processor once per original block in order, at offset zero, preserving the absolute start and the corresponding input and output slices. Return one combined result. Validate the entire result before releasing any slice.

## Control signals and state

Control messages travel in Signal metadata. The deterministic CBOR subset allows finite numbers, safe integers, strings, booleans, null, arrays, plain maps with string keys and small byte strings. Omit absent fields. Metadata has a 64 KiB limit including the envelope, a depth limit of 24 and a budget of 16,384 items. Use raw data for sample bytes and the binary state and report encodings below.

| Direction | Signals |
| --- | --- |
| Shell to device | `configure`, `state.get`, `state.set`, `state.ack`, `capture`, `sample.chunk`, `sample.drop`, `surface`, `motion`, `fullscreen` |
| Device to shell | `hello`, `ready`, `param`, `param.batch`, `state`, `state.begin`, `state.end`, `report`, `fault`, `sample.ack`, `surface`, `motion`, `fullscreen` |

For a separate host worker, `isolateStateForHost` in `@wubl/protocol/host` bounds the patch string and validates the accompanying metadata before the first private post.

Send a single control change with `{ type: 'param', id, value }`. A preset MAY send one `{ type: 'param.batch', changes: [{ id, value }, …] }` after `ready`. Each batch MUST contain 1–256 changes in application order, with distinct declared IDs and finite values within the declared ranges. Omit unchanged values and send no signal for an empty edit. A batch MUST have no data bytes. The host MUST validate the entire batch before applying any entry. An invalid batch terminates the binding without applying a partial preset. Studio saves the edit as one undo step and schedules the changes in the supplied order. This signal consumes one ordinary signal credit and observes the same metadata limits. Canvas gesture proposals in `surface` keep their separate four-control bound.

Reply to `state.get` with `{ type: 'state', id, state: { params, device } }` using the request's string ID. Keep the module-specific schema, clock position and deterministic seed in `device` when needed. The project owns the implementation pin. Validate a compatible snapshot before replacing state at an ordered boundary. A `capture` request uses its own ID and a `state` reply. A surface can report private patch data or a live gesture with IDs `surface` or `gesture`.

A device declaring `reports: true` may emit a bounded performance report during processing. A report never completes a render. On the native carrier, only reports for this exact interval can accompany the result. `decodeAudioReport` in `audio-flow-reports.ts` validates each one. The host MUST validate the entire batch and PCM before publishing the reports in order, then the audio. Suppress both on cancellation, rejection or teardown. A strict document's changes to its display during processing wait for a positive receipt. Ordinary work without display changes requires no receipt.

A fatal device error uses `{ type: 'fault', message }`. On an invalid result, transport failure or timeout, retire pending work and stop the affected path. Keep other tracks scheduled. Fail an affected export visibly.

### Surface saves and restores

A bundled surface can save up to **131,072 UTF-16 code units**. A supplementary character such as 😀 uses two units. Use `SurfaceApi.saveState(text)` in a bundled HTML device. The guest SDK and host reassemble the same string, including a leading byte order mark, zero units and unpaired surrogates. Other documents gain no new authority to write project state.

Small edits use the original `{ type: 'state', id: 'surface', state: text }` map. The shell keeps `{ type: 'state.set', state: { params, device: text } }` inline whenever the complete map fits FLOW metadata. For a binary save, send `{ type: 'state', id: 'surface', units, format }` with the exact data span. For a binary restore, send `{ type: 'state.set', state: { params }, units, format }` with the other patch fields preserved and `device` omitted. Format `latin1/1` uses one byte per unit through 255. Format `utf16le/1` uses two little-endian bytes per unit. Neither has a terminator. Restore parameters and text together in one ordered command, including behind a pending sample upload. Negotiate at least 262,144 data bytes for full-size restores.

A 256 KiB guest callback budget includes framing. The direct UTF-16 save fits 131,028 units. For 131,029 through 131,072 units requiring UTF-16, use a single outstanding continuation on the same private session.

1. The guest sends `{ type: 'state.begin', units, serial }` with the first 128 UTF-16 units in 256 little-endian bytes. Start the serial at 1 per session and increment it for each new continuation.
2. The shell validates the prefix and returns `{ type: 'state.ack', serial }` without data. This receipt is independent of sample upload credit.
3. In the matching receipt callback, send only `{ type: 'state.end', serial }` with exactly `2 × (units − 128)` further bytes. A surrogate pair can span the boundary.

Reject extra fields, incorrect byte counts, overlapping surface saves, repeated or mismatched serials and lengths over the limit. The shell closes a stalled continuation after 1,500 ms. A newer configuration or restore supersedes an unfinished save. Publish the entire patch only after validation. The SDK bindings are `SurfaceStateSender`, `SurfaceStateReceiver`, `encodeShellControl` and `ShellSignalReceiver` in `@wubl/protocol`.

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

The corresponding fullscreen request is `{ type: 'fullscreen', enabled }`. The host controls eligibility and reports `{ type: 'fullscreen', available, active }` with boolean values. A request alone grants no permission. Studio also checks the active route and the approved build. The native archived Torus predates these mediated controls. Its interactive surface grants no sensor or fullscreen permission.

For eligible Torus builds, Studio binds these controls to the verified, streaming handle. On recovery, removal or a device fault, it ends motion sharing, dismisses any pending Studio tilt prompt, removes fullscreen listeners and requests exit if that frame owns fullscreen. The temporary recovery queue cannot request either permission. After a matching introduction and return to streaming, Studio can reattach fullscreen status listeners. Entering fullscreen still needs a fresh gesture on the focused, visible frame. Motion requires fresh consent.
