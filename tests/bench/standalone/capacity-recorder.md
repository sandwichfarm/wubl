# Playback evidence

The capacity and sustained series drive a complete Studio instance. Both hosts render 48 kHz stereo. Each guest interval spans 512 frames and each measured output quantum spans 128. Web runs muted after the worklet. Desktop runs the packaged native mixer on its paced silent driver. Neither setup measures a DAC or physical input delay.

## Scope of the observer

`capacity-overlay.mjs` applies source edits only to separate, marked staging trees. It checks every injection point and records the before and after hashes. A cold trial sets its treatment before installing the test project. The shipping packages have no graph observer or benchmark message path.

`capacity-session.mjs` records each new handle's first appearance and streaming time, attempts, final status, setup origin and time to the last ready device. Dynamic projects can reuse handles and identify them separately. The sweep's historical aggregate mount includes its 600 ms settle. The admission record and aggregate measure different phases.

The corrected build uses its production worker threshold in policy trials. Explicit placement controls can select main-only or four eligible workers starting at 16 reviewed inserts. The observer retains the ordered eligibility census even when the production graph would skip an undersized graph. This adds a scan and ID array during mount or graph changes on corrected builds. Each worker needs both the project's module hash and a separate authorized running script hash. The policy checker independently expects at least 32 eligible inserts and positions `floor(k * eligible / 4)` for `k = 0..3`. The control with the local relay records its extra sends, returns, pending counts and distinct channels. The host endpoint selection is recorded independently. Counters for the relay start before Play and close to new work at steady end, allowing previous requests to return during drain.

The recorder allocates bounded typed arrays before Play. Instrumentation has a cost. In particular, output taps read active lanes for per-sample contribution and observe post-master PCM. Observer calibration, allocation sampling and tracing belong in separate diagnostic runs. Transfer into the driver, lossless encoding and graph reductions run after the measured window.

## Clock and work boundaries

The process marker and audio marker use the same named boundaries. The driver starts its elapsed deadline before awaiting the start markers. Each mark keeps the renderer clock, scheduler frontier, reported output cursor, work already active in Studio, outstanding requests by session and cumulative events. Clock synchronization and process coverage must qualify separately.

| Boundary | Meaning |
| --- | --- |
| `play` | Arm before the Play command. Record the actual button task separately as `pressedAt`. Preserve the interval before the first playing plan as `leadIn`, including no-write, quiet, silent and any unexpected audible frames. |
| First playing plan | Align to its scheduled start, including all missing initial samples. A late attack cannot move this origin. |
| `steady-start` | First unconsumed quantum at the boundary. This ends the startup phase. |
| Exact steady end | Add 720,000 frames for 15 seconds or 14,400,000 frames for 300 seconds. A two-second startup hash is independent of these boundaries. |
| `steady-end` | Actual stop marker on the elapsed clock. Publish its signed difference from the exact endpoint. Dynamic editing and input use the observed endpoint. |
| `drain-end` | End of evidence after draining the playback probe. Preserve work still outstanding. Later mixer receipts are retained separately and cannot repair a missing interval. |

Web barriers capture the upcoming consumer frame and the accumulated count of prior writes. The browser does not expose its MessagePort backlog, so its queue field is null. Native records monotonic callback and admission times, callback cursor, and queue depth. Its boundary is the first callback at or after the calibrated renderer mark. Missing terminal coverage invalidates a run. At each edge the inventory lists already accepted future lane-blocks and remaining lane-frames, splitting the containing interval. The extra exact-end inventory uses only receipts preceding that frame. A clock mismatch beyond a block plus the uncertainty at both edges invalidates fixed-work alignment. One late frame is still late.

`initialStageMs` measures first attempt, successful send return, private post, result callback, validated profile and lane submission relative to the Play task. A synchronous post may precede the send return. `firstResultMs` is the first owner-accepted result. `firstEnqueue` includes the earliest accepted playing write and contemporaneous cursor. Native also supplies its wall timestamp. Web leaves that timestamp unavailable. `firstAudioMs` uses the timestamp of the output quantum plus the first active frame's position. Web also reports a nominal estimate from the audio rate. The timing bounds include renderer clock granularity and the measured clock alignment uncertainty.

## Graph evidence

`graph.json` version 2 records the treatment, mount receipt, stage arrays and timeline, mixer observations, transport receipts and calibrated markers. Version 1 remains readable for recorder development captures. A v1 capture lacks the fixed-score qualification. Each raw column records little-endian element type, element count, SHA-256 of the original bytes and Base64 raw DEFLATE data. Multi-byte elements are separated into byte planes and delta-encoded modulo 256 before compression. The decoder verifies size, type and digest. Times retain exact double precision.

Intervals are indexed by `(t0 - firstFrame) / 512`. Missing plans remain holes. Each device is indexed by admitted session identity, with private post and return hooks bound independently by channel. The per-device byte has these bits.

| Mask | Event |
| --- | --- |
| 32 | Owner attempted to send |
| 1 | Send returned successfully |
| 2 | Transport reported a successful post |
| 4 | Result reached the transport callback |
| 8 | Profile checks allowed Studio delivery |
| 16 | Current job and session accepted the result |
| 64 | Stage was sent at reduced quality |

The first six bits must all be present. The reducer counts a planned opportunity even across a skipped interval. It also checks the actual plan bit, count of owner commits, lane submission, accepted mixer enqueue and complete per-lane consumption. Timeouts, cancellations, duplicates, stale owners, invalid or missing stages, negative margins, wrong routing, unprimed intervals, quiet masking and silent fixed lanes remain visible. Missing work prevents clean qualification even if the remaining timing values look favorable.

Stage counts cover every 512-frame interval intersecting a phase. A straddling interval appears in both adjacent phase counts. `stageFrames` allocates only the intersection to each phase. Device stages accumulate processor-frames and the final three stages accumulate lane-frames. `consumedFrames` counts an output quantum once only when every required lane was fully present. Fifteen seconds requires 5,625 quanta. Five minutes requires 112,500 quanta, equivalent to 28,125 full guest intervals.

Dispatch latency ends at the final owner commit. Sink headroom is the minimum signed `scheduled start - consumer cursor` over all accepted lane writes for that interval. Keep the enqueue histogram, nearest-rank p01 headroom, minimum, p50/p95/p99 latency, maxima, sample counts, cursor step, clock step and skew. A missing interval or clock disqualifies the relevant comparison. The actual lead ceiling is 2,432 frames on Web and 2,560 native. The existing lock, startup, quality, process, UI and release checks also apply.

## Audio and lane identity

At the mixer, expected lanes, direct routing, actual presence, nonzero signal after the lane fader and quiet masking are distinct. A signal bit means at least one active stereo frame. A varying lane carries four additional 32-bit words with exact active positions. Channel clip masks similarly retain each pre-clip excursion. The recorder preserves gain changes, partial coverage, generation changes, per-quantum peak, silent frame count and first and last active frame.

The fixed-score check hashes the first 96,000 master frames from the first scheduled playing frame, including leading and trailing zeros. The input is exactly 768,000 bytes of little-endian interleaved Float32 left then right, after master gain and clipping. The reducer rejects incomplete capture, nonfinite or invalid samples and inconsistent activity. It retains the hash and frame proof without including the full master waveform in each trial archive.

`capacity-reference.test.mjs` independently renders the two device definitions directly, without any scheduler, transport, mixer or captured data. It first settles the idle Acid cutoff smoother. The locked score inherits 40% swing, giving note starts at frames 0, 3,000, 7,200 and 9,000 and duration 75,000. It repeats five pitch offsets in track order. The reference multiplies by the Float32 track fader at −12 dB and accumulates into Float32 after each lane. Web uses double products and a double −40 dB master, native rounds each product and master gain to Float32. `capacity-reference.mjs` freezes both independent digests per module count. The check runs outside measured playback. A measured startup must match the corresponding digest and its paired controls. Dynamic editing and live input have separate scene or onset checks.

The untimed driver `../sweep/marker-replay.mjs` replaces only the notes in a separate conformance project. Each lane first sounds at frame `200 + 300 * lane` for zero-based lane indices. Its single note lasts 60,000 frames. Require the exact first active sample on every direct lane, distinct offsets, correct source and insert identities, the separate marker master digest and a clean graph. This catches a lane swap even when two tracks use the same pitch.

## Replaying a receipt

From the repository root, replace `trial/graph.json` with the archived path.

```sh
node --input-type=module - trial/graph.json <<'JS'
import { readFileSync } from 'node:fs'
import { replayObservation } from './tests/bench/standalone/capacity-observation.mjs'
const graph = JSON.parse(readFileSync(process.argv[2], 'utf8'))
console.log(JSON.stringify(replayObservation(graph), null, 2))
JS
```

The operator checks replay equality with the reported observation and keeps failed attempts. A graph receipt alone cannot establish total CPU, hardware output, a capacity increase or a performance win. Run `node --test tests/bench/standalone/capacity-*.test.mjs` to regenerate the independent references and exercise synthetic and source-backed failure cases.
