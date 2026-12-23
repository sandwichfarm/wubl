# Publishing while the song plays

The [social benchmark](../../../tests/bench/social/bench.mjs) adds a two-minute recording to the demo song, publishes the project and sample to local relay and file fixtures, clears the local copy, then opens the shared sample. It uses a fresh browser, a fresh relay network and a fixed 40 ms lead. It accepts the existing licence confirmation only on loopback and checks that the retrieved sample reaches the library.

The default Publish dialog includes a rendered mix. Offline rendering intentionally stops transport. In the first diagnostic, the long task overlapped local signing but every rise in the starvation counter came with transport stopped. Those readings cannot establish how much music a listener missed. We retained the runs and separated the two cases. [The mix and stems journey](../../../tests/e2e/publish-audio.mjs) still exercises the default path. The playback benchmark deselects the mix and rejects a run if an animation frame or a measurement boundary sees stopped audio, stopped transport or an export in progress.

## Release and port comparison

We compared [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) / [378a8ed](https://github.com/sandwichfarm/wubl/commit/378a8ed3f84107c4860f6844817ce42412599885) in three alternating pairs ([conditions](conditions.md)), starting with the same 16 modules on eight tracks. Each run used 24 local relays, 300 follows with 300 contacts each, 1,200 catalog items and 3,904 events. Only the local test relay and file servers participated. The browser captured no performance profile during playback.

The maximum loss is the largest increase in the worst track’s missing 128-frame blocks, converted to milliseconds and rounded. All other columns show medians. A long task counts at 50 ms. Blocked time sums the portion above that threshold. The socket counter covers page code and excludes workers. Discover tabs hold the view open for 20 or 25 seconds to observe continuing activity. First row gives the elapsed time until results appeared, sampled every 100 ms.

| Playback at 40 ms | Time s | First row s | Max lost ms | Longest task ms | Blocked ms | Page sockets |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Nothing (control) | 15.00 / 15.00 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Sign in | 0.66 / 0.73 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: follows | 20.03 / 20.03 | 0.1 / 0.1 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: their follows | 25.00 / 25.00 | 0.1 / 0.1 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: global | 25.00 / 25.00 | 0.3 / 0.3 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: browse rows | 6.08 / 6.08 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: filter by kind | 5.17 / 5.17 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Publish the song | 7.12 / 7.29 | — | 37 / 0 | 56 / 0 | 6 / 0 | 0 / 0 |
| Open a shared sample | 5.24 / 5.24 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |

All six retained playback controls lost zero milliseconds. No session needed a repeat. [All 54 retained steps and attempts](runs/community-release.json.gz) include elapsed times, notices and controls.

## Earlier registry comparison

We compared [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) / [d9908f7](https://github.com/sandwichfarm/wubl/commit/d9908f7b7ecf08b3b6abe83e4a284ca96d405479) in three alternating pairs ([conditions](conditions.md)), starting with the same 16 modules on eight tracks. Each run used 24 local relays, 300 follows with 300 contacts each, 1,200 catalog items and 3,904 events. Only the local test relay and file servers participated. The browser captured no performance profile during playback.

The maximum loss is the largest increase in the worst track’s missing 128-frame blocks, converted to milliseconds and rounded. All other columns show medians. A long task counts at 50 ms. Blocked time sums the portion above that threshold. The socket counter covers page code and excludes workers. Discover tabs hold the view open for 20 or 25 seconds to observe continuing activity. First row gives the elapsed time until results appeared, sampled every 100 ms.

| Playback at 40 ms | Time s | First row s | Max lost ms | Longest task ms | Blocked ms | Page sockets |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Nothing (control) | 15.00 / 15.00 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Sign in | 0.70 / 0.73 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: follows | 20.03 / 20.03 | 0.1 / 0.1 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: their follows | 25.00 / 25.00 | 0.1 / 0.1 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: global | 25.00 / 25.00 | 0.3 / 0.3 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: browse rows | 6.08 / 6.08 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: filter by kind | 5.17 / 5.16 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Publish the song | 7.13 / 7.25 | — | 43 / 0 | 55 / 0 | 5 / 0 | 0 / 0 |
| Open a shared sample | 5.24 / 5.24 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |

All six retained playback controls lost zero milliseconds. No session needed a repeat. [All 54 retained steps and attempts](runs/community-registry.json.gz) include elapsed times, notices and controls.

## Initial document comparison

We compared [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) / [0e1f774](https://github.com/sandwichfarm/wubl/commit/0e1f774097345f52e94b9c775dfc0497ffc09bac) in three alternating pairs, starting with the same 16 modules on eight tracks. Each run used 24 local relays, 300 follows with 300 contacts each, 1,200 catalog items and 3,904 events. Only the local test relay and file servers participated. The browser captured no performance profile during playback.

The maximum loss is the largest increase in the worst track’s missing 128-frame blocks, converted to milliseconds and rounded. All other columns show medians. A long task counts at 50 ms. Blocked time sums the portion above that threshold. The socket counter covers page code and excludes workers. Discover tabs hold the view open for 20 or 25 seconds to observe continuing activity. First row gives the elapsed time until results appeared, sampled every 100 ms.

| Playback at 40 ms | Time s | First row s | Max lost ms | Longest task ms | Blocked ms | Page sockets |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Nothing (control) | 15.00 / 15.00 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Sign in | 0.71 / 0.73 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: follows | 20.03 / 20.03 | 0.1 / 0.1 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: their follows | 25.00 / 25.00 | 0.1 / 0.1 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: global | 25.00 / 25.00 | 0.3 / 0.3 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: browse rows | 6.08 / 6.08 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: filter by kind | 5.17 / 5.16 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Publish the song | 7.92 / 7.40 | — | 53 / 0 | 56 / 0 | 6 / 0 | 0 / 0 |
| Open a shared sample | 6.77 / 5.24 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |

All six retained playback controls lost zero milliseconds. No session needed a repeat. [All 54 retained steps and attempts](runs/community-document.json.gz) include elapsed times, notices and controls.

The Mac [switched to AC](conditions.md#initial-visits-and-publishing) during the first pair. The two pairs that ran entirely on AC lost 37 and 53 ms on the release during publication. The port lost zero milliseconds in both. Every shared sample opened successfully.

## Before the dialog change

We compared [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) / [bb03060](https://github.com/sandwichfarm/wubl/commit/bb030600ec9bb167107af28068043429177a3e6d) in three alternating pairs, starting with the same 16 modules on eight tracks. Each run used 24 local relays, 300 follows with 300 contacts each, 1,200 catalog items and 3,904 events. Only the local test relay and file servers participated. The browser captured no performance profile during playback.

The maximum loss is the largest increase in the worst track’s missing 128-frame blocks, converted to milliseconds and rounded. All other columns show medians. A long task counts at 50 ms. Blocked time sums the portion above that threshold. The socket counter covers page code and excludes workers. Discover tabs hold the view open for 20 or 25 seconds to observe continuing activity. First row gives the elapsed time until results appeared, sampled every 100 ms.

| Playback at 40 ms | Time s | First row s | Max lost ms | Longest task ms | Blocked ms | Page sockets |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Nothing (control) | 15.00 / 15.00 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Sign in | 0.71 / 0.71 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: follows | 20.03 / 20.03 | 0.1 / 0.1 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: their follows | 25.00 / 25.00 | 0.1 / 0.1 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: global | 25.00 / 25.00 | 0.3 / 0.3 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: browse rows | 6.09 / 6.08 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Discover: filter by kind | 5.16 / 5.16 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Publish the song | 7.17 / 7.31 | — | 43 / 11 | 58 / 0 | 8 / 0 | 0 / 0 |
| Open a shared sample | 5.25 / 5.25 | — | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |

All six retained playback controls lost zero milliseconds. No session needed a repeat. [All 54 retained steps and attempts](runs/community.json.gz) include elapsed times, notices and controls.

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

## Signing with two dialogs

We investigated the 11 ms interruption in the first release comparison by sampling the first four tracks in a local Chromium session at 1440 × 900. Each session used the same song, signing request, 24 test relays and 40 ms lead. We recorded the click, incoming audio clock messages and submissions to the mixer. The CPU profiler was off. We kept each result, including late arrivals.

- **Time** is the median duration of the entire publish step. **Clock** is the range of delays from the Sign click to the next clock message.
- **Gap** is the longest time between consecutive submissions for one of the four sampled tracks across the full publish step. **Margin** is the smallest difference between the block's start frame and the current audio context frame at submission, in a window from 5 ms before the click to 180 ms after it. Zero margin leaves no time for delivery.
- **Lost** gives the worst track's increase in missed audio in each trial, across all tracks. The margin is diagnostic. The output counter measures actual missed playback blocks.

We first varied the delay before signing. Six immediate repetitions were clean, but two had no time to spare. The following four-arm comparison included an idle callback with a 20 ms timeout. None consistently removed the clock delay. We then held the signing code constant and varied only the input. On the same build the immediate pointer click reproduced the dropout twice. The other input paths are diagnostic controls. The normal benchmark still clicks Sign immediately.

| Trial | Runs | Time s | Clock ms | Gap ms | Margin ms | Lost ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 4 ms budget, 8 ms recovery, repeated | 6 | 7.34 | 27.7–37.3 | 55.7 | 0.0 | 0 / 0 / 0 / 0 / 0 / 0 |
| 4 ms budget, 8 ms recovery | 4 | 7.34 | 30.7–31.8 | 56.5 | 0.0 | 0 / 0 / 0 / 0 |
| Wait 8 ms initially | 4 | 7.38 | 28.8–32.9 | 53.1 | 5.3 | 0 / 0 / 0 / 0 |
| Wait 16 ms initially | 4 | 7.36 | 29.6–31.2 | 52.0 | 5.3 | 0 / 0 / 0 / 0 |
| Idle callback | 4 | 7.39 | 27.9–31.1 | 55.1 | 0.0 | 0 / 0 / 0 / 0 |
| Immediate pointer click | 3 | 7.40 | 31.4–34.0 | 66.0 | −10.7 | 0 / 16 / 5 |
| Scripted button activation | 3 | 7.38 | 9.0–9.8 | 37.9 | 21.3 | 0 / 0 / 0 |
| Keyboard Enter | 3 | 7.32 | 9.1–11.2 | 37.6 | 21.3 | 0 / 0 / 0 |
| Pointer after 200 ms hover | 3 | 7.54 | 10.5–12.7 | 35.7 | 21.3 | 0 / 0 / 0 |

The fast click followed the opening of a modal signer above the progress dialog. Both layers blurred the entire studio. We repeated the normal pointer click after selectively disabling either blur pass or both in the test page. We recorded both computed filter values on every click. The dark layers, content, focus, request order and signing schedule stayed the same.

| Trial | Runs | Time s | Clock ms | Gap ms | Margin ms | Lost ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Both blur passes | 4 | 7.37 | 32.3–38.8 | 57.9 | −5.3 | 0 / 0 / 0 / 5 |
| Progress layer only | 4 | 7.34 | 16.9–22.6 | 42.4 | 16.0 | 0 / 0 / 0 / 0 |
| Signer layer only | 4 | 7.32 | 18.0–25.0 | 50.6 | 10.7 | 0 / 0 / 0 / 0 |
| Both blur passes off | 4 | 7.40 | 14.5–15.4 | 37.3 | 16.0 | 0 / 0 / 0 / 0 |
| Built application | 6 | 7.33 | 16.8–19.0 | 47.2 | 10.7 | 0 / 0 / 0 / 0 / 0 / 0 |

We checked the resulting [Studio build](https://github.com/sandwichfarm/wubl/commit/0e1f774097345f52e94b9c775dfc0497ffc09bac) with no injected styles. [The application change](https://github.com/sandwichfarm/wubl/commit/8cf0dce08f17d814ed03bdcc396b46a201719c0a) keeps the signer's blur over the progress dialog. It suspends the lower filter only while the modal signer is present. The [browser regression](../../../tests/e2e/nostr.mjs) checks the computed filters both during signing and after the progress dialog returns to the front. This removes one full-screen pass without delaying input, changing the playback lead or postponing the first signature.

Both dark backdrops remain visible. With one blur pass the dimmed background looks slightly sharper while the prompt is open. The six checks of the built application ran on battery power after the runner waited for load to fall. They test the failure mode directly. Use the paired release comparison above for relative performance.

[All 90 observations](runs/sign-followup.json.gz) include the 34 shared-sample retrievals from the scheduling and input trials.
