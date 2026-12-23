# Live note and insert comparisons

All 16 pairs returned matching live samples and matching WAV exports. Each of the 112 note probes passed its checks for key down, hold and release. A worker interruption could still cause a gap. All 20 deliberate interruptions resumed processing and accepted a subsequent release and retrigger.

We compared [the reference](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) with [the port](https://github.com/sandwichfarm/wubl/commit/0e1f774097345f52e94b9c775dfc0497ffc09bac) in muted Chromium and on the packaged macOS desktop with the simulated native clock. The [note harness](../../../tests/bench/sweep/sink.mjs) used a 40 ms lock and a two-second warmup. The [insert cases](../../../tests/bench/sweep/README.md) added a Filter in stereo, mid, side or dry mode. Each case used a fresh process. Other tests ran concurrently. These short probes check functional behavior, with no conclusion about sustained performance.

## Measurements

The sample digest covers the first 2,048 interleaved Float32 values from the initial audible frame of the first probe. Each trial exported twice. Each row gives the shared SHA-256 prefixes for the pair. The [full digests and recovery evidence](runs/sink-fixtures.json.gz) also record the host version, audio driver, build hash and recovery state.

The final three columns use **original / port** during the interruption only. The quiet window measures the held note. A dash means that measurement did not apply. Both ordinary playback counters were zero before the interruption in every run.

| Host | Insert | Worker stopped | Notes per build | Live digest | WAV digest | Quiet ms | XRUNs | Lost blocks |
| --- | --- | --- | ---: | --- | --- | ---: | ---: | ---: |
| Web | — | Held | 3 | 213eaefd1e3a | bb3500d03bd4 | 53.33 / 53.33 | 20 / 20 | 5 / 5 |
| Web | — | Key up | 3 | 213eaefd1e3a | bb3500d03bd4 | — | 20 / 20 | 5 / 5 |
| Desktop | — | Held | 3 | 213eaefd1e3a | bb3500d03bd4 | 53.33 / 0 | 20 / 0 | 1 / 0 |
| Desktop | — | Key up | 3 | 213eaefd1e3a | bb3500d03bd4 | — | 20 / 20 | 1 / 1 |
| Web | — | None | 3 | 213eaefd1e3a | bb3500d03bd4 | — | — | — |
| Web | — | Key down | 3 | 213eaefd1e3a | bb3500d03bd4 | — | 20 / 20 | 5 / 5 |
| Desktop | — | None | 3 | 213eaefd1e3a | bb3500d03bd4 | — | — | — |
| Desktop | — | Key down | 3 | 213eaefd1e3a | bb3500d03bd4 | — | 20 / 20 | 1 / 1 |
| Web | stereo | None | 4 | ddfaaf16dcd4 | 7c0346ecd9c9 | — | — | — |
| Web | stereo | Held | 4 | ddfaaf16dcd4 | 7c0346ecd9c9 | 53.33 / 53.33 | 20 / 20 | 5 / 5 |
| Web | mid | None | 4 | 1aea5361b813 | eb01078d3c9b | — | — | — |
| Web | mid | Held | 4 | 1aea5361b813 | eb01078d3c9b | 53.33 / 53.33 | 20 / 20 | 5 / 5 |
| Web | side | None | 4 | 4018fdfe85f3 | 68d9c12210e7 | — | — | — |
| Web | side | Held | 4 | 4018fdfe85f3 | 68d9c12210e7 | 53.33 / 53.33 | 20 / 20 | 5 / 5 |
| Web | dry | None | 4 | 8c0e20933ed3 | 12cdf2298bb1 | — | — | — |
| Web | dry | Held | 4 | 8c0e20933ed3 | 12cdf2298bb1 | 53.33 / 53.33 | 20 / 20 | 5 / 5 |
