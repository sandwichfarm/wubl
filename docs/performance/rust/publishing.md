# Publishing while the song plays

The [social benchmark](../../../tests/bench/social/bench.mjs) adds a two-minute recording to the demo song, publishes the project and sample to local relay and file fixtures, clears the local copy, then opens the shared sample. It uses a fresh browser, a fresh relay network and a fixed 40 ms lead. It accepts the existing licence confirmation only on loopback and checks that the retrieved sample reaches the library.

The default Publish dialog includes a rendered mix. Offline rendering intentionally stops transport. In the first diagnostic, the long task overlapped local signing but every rise in the starvation counter came with transport stopped. Those readings cannot establish how much music a listener missed. We retained the runs and separated the two cases. [The mix and stems journey](../../../tests/e2e/publish-audio.mjs) still exercises the default path. The playback benchmark deselects the mix and rejects a run if an animation frame or a measurement boundary sees stopped audio, stopped transport or an export in progress.

## Making time for audio

A local signer can finish the entire approved batch through an uninterrupted chain of promises. A timer with zero delay split that work into shorter tasks, but it could run the next signature before the guest modules returned their effects and the mixer received the next block. In one trace, the gap between blocks on track index 2 reached 85.6 ms. One block reached the output 26.7 ms after its target frame. The browser reported no task over 50 ms.

We measured treatment options in a private build of [the studio](https://github.com/sandwichfarm/wubl/commit/f06c18a). Each upload included the same rights confirmation and signing steps. The first number in each pair is run one, the second is run two. Each row gives the worst track's missed 128-frame quanta converted to milliseconds and rounded. These are exploratory runs without a CPU profiler.

| Signing schedule | Upload loss, ms | Longest qualifying task, ms | Opening loss, ms | Upload duration, s |
| --- | ---: | ---: | ---: | ---: |
| Continuous signing | 27 / 37 | 55 / 56 | 0 / 0 | 7.18 / 7.25 |
| 4 ms budget, 0 ms delay | 43 / 32 | 0 / 0 | 0 / 0 | 7.21 / 7.27 |
| 8 ms budget, 0 ms delay | 80 / 80 | 0 / 0 | 0 / 0 | 7.28 / 7.20 |
| 4 ms budget, 8 ms delay | 0 / 0 | 0 / 0 | 0 / 0 | 7.32 / 7.35 |
| 4 ms budget, 12 ms delay | 0 / 0 | 0 / 0 | 0 / 0 | 7.48 / 7.44 |
| 4 ms budget, browser idle callback | 0 / 0 | 0 / 0 | 0 / 0 | 7.33 / 7.41 |
| 8 ms initial wait, then 4 ms budget and 8 ms delay | 0 / 0 | 0 / 0 | 0 / 0 | 7.33 / 7.34 |

The [queue](../../../apps/studio/src/nostr/queue.ts) checks its [4 ms budget](../../../apps/studio/src/nostr/signing-budget.ts) before each upload permit or unsigned event while playing or recording. Once that budget is spent, it requests an 8 ms timer. It leaves each individual request and its verification intact. The approved events, permit order and account checks stay the same. In the two runs above this cost about 0.1–0.14 s of the total publish time. The 12 ms interval also kept up but took longer. We saw no advantage to delaying the first request unconditionally.

A [regression test](../../../apps/studio/test/nostr-publish-consent.test.ts) schedules work during the first signature. Before this change all three signatures completed first. Now the next turn can process playback, STOP or sign-out. The test compares event IDs with the reviewed templates, checks that cancellation discards signed material and checks that switching accounts preserves only previously signed work.

## Timing trace

The browser trace records delivery to Studio's audio backend on track index 2. A negative margin means the target start frame had already passed. These single profiled runs isolate the scheduling effect. Capturing the profile interfered with subsequent audio, so the opening results above use separate unprofiled visits.

| Delay after 4 ms of signing | Longest gap between submitted blocks | Lowest margin at submission | Worst track lost during publish |
| --- | ---: | ---: | ---: |
| 0 ms | 85.6 ms | −26.7 ms | 48 ms |
| 4 ms | 65.9 ms | −10.7 ms | 21 ms |
| 8 ms | 48.2 ms | +5.3 ms | 0 ms |
| Browser idle callback with 20 ms timeout | 51.1 ms | +10.7 ms | 0 ms |

[All 62 observations](runs/publishing-trials.json.gz) include mix exports (`reserve1`, `reserve2`, `a1`, `p1`), playback trials (`b1`, `c1`) and profiled playback (`p2`, `p3`). A zero in a long-task column means no qualifying task was observed.
