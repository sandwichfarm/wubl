# W8 desktop clock gaps

This is a post-study diagnostic of the hidden macOS desktop with the simulated 48 kHz driver. All trial states and thresholds stand. Rows describe complete application runs, including the measurement hooks. No physical output, disk trace, per-thread scheduling trace or measured cure is available.

## What the recordings establish

Of 220 desktop jobs, 210 retained a decoded graph and mixer trace, including 66 failed jobs. Eight stopped at the readiness timeout and two retained a partial graph. In 54 of 210 traces the largest interval between successive planned blocks reached 40 ms, across all phases. Fifty of those jobs failed. For 52 we can compare the mixer callbacks spanning the reported frame advance. In 46, each callback began less than 6 ms after its predecessor within that span. The 40 ms screen and 6 ms description here are diagnostic, with no change to the registered gates.

| Job | Workload | Largest planning gap, ms | Clock advance in 512-frame blocks | What else happened |
| --- | --- | ---: | ---: | --- |
| 580 | Corrected iframe I, 64 sustained | 41.1 | 3 | 12 late lanes, zero native drops, one absent steady meter interval |
| 571, 590 | Original INC A, 64 sustained | 51.2, 59.3 | 4, 5 | 125 and 250 late lanes. 590 also exceeded one callback budget |
| 572, 574 | I and A, 64 sustained | 21.5, 28.2 | 2, 2 | One over-budget callback each, 2.865 and 3.917 ms, with zero late or missing admissions |
| 570, 575, 581, 588 | Previous standalone D, 64 sustained | 59.3–70.8 | 5–6 | The first abnormal admission was at plan 2–5. There were 114–175 affected plans per trial |
| 65 | 96 processors, W | 325.9 | 30 | Maximum callback spacing within the advance was 3.315 ms. Steady meters missed 18 intervals |
| 262 | Rust INC B, 16 | 420.9 | 39 | 37 skipped plans in the gap. The 128-entry measurement queue filled and lost 25 packets |
| 341 | I, locked input | 132.5 | 12 | 128.194 ms between callback starts. Recovery muted part of the live window |
| 398 | I, adaptive input | 95.3 | 8 | 85.757 ms between consecutive callback starts and seven skipped plans. Listening failed on a missing block |

### Delayed clock delivery in 580

The previous and next [planner observations](https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/tests/bench/standalone/capacity-graph.mjs#L67-L85) reported frames 2,482,688 and 2,484,224. Mixer reads spanning that advance peaked at 3.502 ms apart. Callbacks there took at most 22.584 µs, versus a 2,666.667 µs budget. The native PCM queue was empty at the start of quanta 18,401–18,411. Already admitted samples continued playing. The observation records [queue depth and admission margins](https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/tests/bench/standalone/capacity-sink.mjs#L29-L59).

Studio planned blocks 4,604–4,606 within 0.3 ms and 4,607 another 1.1 ms later. All 64 processors committed in each block. Their respective last commits took 13.3, 30.1, 32.9 and 36.0 ms from dispatch. One lane in 4,604 was 128 frames late. Eleven lanes in 4,605 were 128–384 frames late. Together these explain 21 missing lane-quanta, which can overlap in speaker time. All other plans had no negative margins or rejected admissions. Whole-trace callback peak was 1,431.541 µs. No backlog at the mixer explains the gap.

### What distinguishes the delays

The [native helper](https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/apps/desktop/audio/src/main.rs#L53-L86) sends the newest queued clock and one meter report when its 1,024-frame interval changes. The [Electron bridge](https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/apps/desktop/bridge.cjs#L227-L234) coalesces only clocks while awaiting a renderer acknowledgement. Compare steady cumulative callbacks divided by eight minus [received meter samples](https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/tests/bench/sweep/native-timing.mjs#L28-L57) with the number of whole meter intervals skipped between successive planner readings. Both quantities agree in 203 of 209 metered traces, including all 12 sustained jobs. In 580, 112,504 callbacks and 14,062 samples give a difference of one, exactly the interval crossed without a planner reading. These are aggregate checks. Boundary alignment and acknowledgements can affect counts.

The six exceptions were 96-processor A/B jobs 67, 129, 133, 193, 199 and 257. Each had just one block of clock advance at the longest planning gap, then a jump of five or seven blocks. Those same jobs alone reported maximum animation-frame gaps of at least 40 ms, ranging from 58.1 to 84 ms. This pattern is consistent with a renderer stall. The data lack per-event animation timestamps.

In 262 the measurement queue stopped draining fast enough while mixer frames advanced. The [instrumented helper](https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/tests/bench/standalone/native/overlay.mjs#L11-L17) performs [synchronous journal writes](https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/tests/bench/standalone/native/consumption.rs#L126-L139) on the clock publisher. Thread suspension, blocked output and journal I/O remain competing explanations. In 398 the [simulated driver](https://github.com/sandwichfarm/wubl/blob/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4/apps/desktop/audio/src/device.rs#L388-L422) paused between reads. Its independent 50 ms resource sampler had a roughly coincident 115.436 ms interval, consistent with wider host delay. Neither case establishes a FLOW transport defect.

The smallest follow-up would move only the staged journal writer to a separate thread on both sides of a paired 64-processor comparison. Preserve the bounded queue, every record and loss rejection, the unchanged shipping build, and the same latency and reliability thresholds. Report it as a new observer experiment.

## Replay

[All reductions](reduced.json) · [Limited native excerpts](limited-native.json) · [Node reader](replay.mjs.gz) · [Checksums](SHA256SUMS)

Use Node 22 or later on a little-endian machine. Set `UNPACKED` to the unpacked W8 export and `W8` to the [frozen source](https://github.com/sandwichfarm/wubl/tree/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4). Run in this folder with `TMPDIR` set to an existing scratch directory.

```sh
gzip -dc replay.mjs.gz > "$TMPDIR/replay.mjs"
node "$TMPDIR/replay.mjs" "$UNPACKED" "$W8" > "$TMPDIR/reduced.json"
cmp "$TMPDIR/reduced.json" reduced.json
shasum -a 256 -c SHA256SUMS
```

The reader verifies the report and decoder hashes and every decoded column digest. Each row lists input file hashes. Plan and quantum indexes are zero-based. A whole block contains four 128-frame quanta. `top` uses the largest gap between planned entries, including any skipped indexes. `reads` covers callbacks after the previous reported clock through the next. `poll` aligns separate process samples approximately at steady start, with the read bracket retained. Use frame counts and within-clock differences for attribution. Clock skew bars preclude precise cross-process ordering.

`extra.region.quanta` contains index, page-relative read ms, inter-read ms, callback ns, elapsed ns through probe encoding, PCM queue before and after, quiet flag, three present mask words and three expected mask words. `plans.late` gives lane, admission code and frame margin for negative margins or failed admissions. Code 1 is accepted. `slow` contains index, read ms, both durations and both queue depths for up to six over-budget callbacks. `inferredUnseenMeters` sums positive whole interval jumps beyond one when the later plan belongs to steady playback.

For 262 and 398 the public export retains `graph-failed.json` and the byte counts and SHA-256 of private audio journals. [Numeric excerpts](limited-native.json) omit PCM. Their `frames` arrays give consumed frame, monotonic read ns, page-relative ms, callback ns, queue depth and cumulative lost observer packets. Only holders of the original journals can reproduce these excerpts by adding the sealed measurement directory as a third argument to the reader. Both file digests matched their exported receipts. The canonical decoder verified 138 excerpt rows in 262 before rejecting the loss, and all 51 in 398. The remaining 14 rows in 262 are diagnostic parsing after rejection. Neither partial trial is reinstated.
