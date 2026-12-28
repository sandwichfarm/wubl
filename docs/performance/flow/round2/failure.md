# Round two desktop dropout

**The fourth candidate run lost part of the mix for 34.67 ms.** The 227 xruns count missing track contributions across 13 consecutive mixer intervals. At least one track still played throughout. The first affected interval carried just one of 32 tracks. This was a real playback failure on the simulated native driver. It invalidates the pair even though every processor eventually answered.

The strongest explanation is a gap in playback clock delivery followed by a burst of overdue work. The previous graph had finished 46.2 ms before scheduling resumed. The recording cannot identify which hop delayed the clock or establish whether the guest optimization contributed. Keep the failed run and reject the change under the four-pair rule.

## What reached the mix

At 48 kHz, each 512-frame track block spans four 128-frame mixer intervals. The helper increments a track's starvation counter at most once in each interval in which expected audio is absent. Studio sums the increases across tracks. All 32 tracks were expected, with no quiet masking. The receiver recorded 189 of 416 possible track contributions in the affected intervals. The other **227 × 128 = 29,056 missing track-frames** overlapped in time.

- Of the 720,000 steady frames, **718,336 had the full mix**. The uncovered interval was frames `[620544, 622208)`, or 8.336000–8.370667 seconds into the steady audio window starting at frame 220416.
- The master contained no fully silent frames and no clipping. In the first affected interval its peak fell from 0.019639 in all seven clean observations to 0.001263, a 23.83 dB reduction. This is a peak comparison. No listening judgment was made.
- Across the 5,622 score-aligned mixer intervals common to all eight steady windows, every clean observation recorded the same peak at each position. The failed candidate differed at exactly the 13 intervals with missing tracks. Equal peaks cannot prove sample equality. The independently matched 96,000-frame startup PCM digest ends well before the incident.

Each row below covers one graph block. The four missing-track counts are in playback order. Dispatch time is measured from the page's steady-start mark. Completion is the duration from dispatch to the last validated stage commit. The admission margin is the intended block start minus the receiver cursor, including rejected attempts.

| Graph row | Dispatch ms | Completion ms | Lowest margin, frames | Late blocks | Expired blocks | Missing tracks per 128 frames |
|---:|---:|---:|---:|---:|---:|---|
| 964 | 8,282.1 | 6.5 | +1,792 | 0 | 0 | 0 · 0 · 0 · 0 |
| 965 | 8,334.8 | 14.3 | −640 | 31 | 14 | 31 · 28 · 16 · 14 |
| 966 | 8,335.0 | 31.6 | −1,024 | 28 | 16 | 28 · 28 · 20 · 16 |
| 967 | 8,335.1 | 33.5 | −640 | 15 | 5 | 15 · 14 · 9 · 5 |
| 968 | 8,335.3 | 34.2 | −128 | 3 | 0 | 3 · 0 · 0 · 0 |
| 969 | 8,335.5 | 34.2 | +384 | 0 | 0 | 0 · 0 · 0 · 0 |

Across all plans intersecting steady audio, every one of 90,048 expected processor stages completed admission, posting, arrival, validation and commit. Of 45,024 submitted track blocks, 35 arrived at least 512 frames late and expired outright. A further 42 arrived too late for their first one to three intervals. The mixer accepted the remaining tails. In total 44,989 blocks were admitted and 44,947 fully consumed in the window. All 77 negative margins occurred in rows 965–968. Summing the missed intervals implied by each margin, capped at four per block, independently reproduces 227.

The summary minimum headroom of −128 frames uses only rows with all tracks admitted. Rows 965–967 each include expirations, so this statistic omits the worst individual margin of −1,024. The page probe's 30 late processor replies use an earlier observation point and the latest reported playback frame. The native admission and consumption records determine what actually played.

## Why the available lead disappeared

1. **Before the gap.** Row 964 dispatched at 8,282.1 ms. All rows through 964 had finished and submitted by 8,288.6 ms. The next dispatch was at 8,334.8 ms. The 52.7 ms dispatch spacing exceeded the usual 10.67 ms by about four blocks. The editor's recorded maximum animation-frame gap was 10.4 ms and its maximum UI timer delay was 1.9 ms. These observations weigh against a continuous 53 ms editor-wide stall.
2. **At resumption.** Studio's last notified frame jumped from 617984 to 620544. Its next unissued block also started at 620544. The resume rule skips only when the frontier is strictly behind the reported frame, so it skipped nothing. The 40 ms lock gave an aligned target 2,560 frames ahead. Studio dispatched five graphs against that same clock in 0.7 ms. The first started with zero lead against the reported frame. Normally that difference was 2,048 frames. The native clock alignment bound was 2.04 ms, so the exact ordering of sub-millisecond cross-process events is unresolved.
3. **At the receiver.** Native reads continued without a missing interval. Observed callback work including instrumentation peaked at 17.21 µs in the 13 affected intervals, well within the 2,666.67 µs interval. The cumulative over-budget callback count did not increase. There was no recorded queue overflow, dropped block, stale result or module timeout. The mixer ran with insufficient incoming audio. All 32 tracks returned by frame 622208. Completion time fell to 7.3 ms by row 975.

## Comparison with all clean observations

The table uses graph dispatch stamps, the change in Studio's notified frame in units of 512, and the lowest individual admission margin, including expired blocks. The graph and the independent page probe take timestamps at slightly different points.

| Pair | Widest dispatch spacing, ms · W8 / candidate | Largest clock advance, blocks · W8 / candidate | Lowest admission margin, frames · W8 / candidate |
|---:|---:|---:|---:|
| 1 | 12.9 / 25.0 | 1 / 2 | +1,024 / +1,024 |
| 2 | 14.9 / 15.7 | 1 / 1 | +1,024 / +1,536 |
| 3 | 18.5 / 39.5 | 1 / 3 | +1,024 / +128 |
| 4 | 13.6 / 52.7 | 1 / 5 | +1,024 / −1,024 |

Three candidate runs exhibited a multi-block clock advance. None of the four W8 runs did so within the same steady comparison. Pair three retained only one mixer interval at its lowest point. Four pairs cannot isolate a cause. Pair four's p99 dispatch-to-commit improved from 14.8 to 10.3 ms and p01 headroom from 1,408 to 1,536 frames. Both statistics miss this isolated failure.

## Limits of causal attribution

Pair four used identical reported steady clock edges. W8 delivered 1,406 clock reports and 703 meter observations. The candidate delivered 1,402 and 701. The native telemetry loop drains pending reports to the newest one before publishing the clock and corresponding meter. The Electron bridge can also coalesce clocks while it waits for renderer acknowledgement. The simultaneous meter shortfall is consistent with delay at or before native publication. There are no individual meter timestamps identifying the skipped reports.

The test overlay drains the observation journal with synchronous file writes on that same native telemetry thread. This is a possible source of delay alongside scheduling, pipe backpressure and IPC. The recorded data do not establish an observer fault or justify excluding the playback result. To separate them in a future experiment, capture the same frame identity at native publication, telemetry dequeue, bridge receipt, renderer delivery and acknowledgement. Record journal write duration separately and preserve exact sink coverage.

The candidate's process census also failed independently. Its incomplete sample and a renderer exit occurred roughly 5.56 s after steady start, about 2.77 s before the dropout. Process accounting reported a regressing tree counter. Pair four has no eligible CPU comparison, and the four-pair estimate is unavailable. Neither the accounting issue nor the first three favorable CPU observations explain away the audio loss.

## Evidence

I reviewed the eight recorded desktop positions without launching the application. In each `graph.json`, the interval index is relative to the first planned frame. Decode the checked columns and intersect steady windows by index. The common range is `[735, 6357)`. Count bits in `expected & ~present` across all 32 tracks. Only indices 3860–3872 in the fourth candidate have a loss. The source definitions are in `apps/desktop/audio/src/mixer.rs` lines 714–728, 733–760 and 799–804, `rust/time/src/horizon.rs` lines 47–87, `apps/studio/src/audio/studio.ts` lines 604–616, 640–648 and 692–709, and `tests/bench/standalone/capacity-coverage.mjs` lines 57–95. Clock handling is in `apps/desktop/audio/src/main.rs` lines 53–85, `apps/desktop/bridge.cjs` lines 227–233 and 260–264, and `tests/bench/standalone/native/overlay.mjs` lines 11–16.

| Frozen input | SHA-256 |
|---|---|
| Measurement and identical replacement summary | `d5a26c4d854e1fb8e29875e133ee6d0583841f162b9aae1ebc79a8a5f3673809` |
| Fourth candidate raw row | `bf32e9f6790c6bf8d354a8f82073180f234e57c37d1ff8c5bce338315937d2e8` |
| Fourth candidate graph | `237a5f409429a5d00254ab6e7a4bbbebcb1fb9f70fc7e5bba4df3de7ad729a29` |
| Fourth candidate process summary | `a51c135075ebaa1062e4bdc8295ff07bcff197340c83bf55f23414f53a2614e2` |
