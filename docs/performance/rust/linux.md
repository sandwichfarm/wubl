# Linux playback and browser checks

## Hosted results

### First hosted run

The [initial Linux checks](https://github.com/sandwichfarm/wubl/actions/runs/51370835802) ran on [98c9770](https://github.com/sandwichfarm/wubl/commit/98c9770a1f6a445f387f30c64c79f60758565cf6). The [desktop workflow](https://github.com/sandwichfarm/wubl/actions/runs/51370835984) passed, including the Linux and Windows x64 packages and four Live boots.

| Check | Observation | Follow-up on this branch |
| --- | --- | --- |
| Native and Wasm coverage, types, unit, parity, packaging, documentation and tooling | Passed | The Linux job also required both production Wasm profiles. |
| Static site | Firefox initialized the mixer but its clock stayed at zero at both mount points. Chromium and WebKit exported byte-identical WAVs offline. | The Ubuntu browser jobs start a 48 kHz stereo null sink. The check still requires the audio clock to advance. |
| Preview servers | A second journey found port 4317 occupied. Some custom ports refused connections. | Each journey now starts and closes its own in-process preview. A regression test binds the port first, verifies rejection, then serves two different builds on that port. |
| Clip rename and compact header | Linux appended HOOK to STAB. The account control extended up to eight pixels beyond the header at 1180 and 1340 px. | Select all with the platform shortcut. Reduce MIDI and Export padding by 14 px in total at widths below 1480 px. The original interaction and viewport assertions pass locally. |
| Upload | The test timed out after placing a 40 s sample. | Separate render preparation from the signer deadline and check for the selected sample. Preparation took 11.08 s locally. All 16 files uploaded, and the silent server timed out at the original threshold. |
| Playback under UI load | The 24-device Linux acceptance check reported 513 missing mixer quanta in 30 seconds. | The next run still missed deadlines. The limit remains three. |

### Preview and audio repairs

The [Linux workflow](https://github.com/sandwichfarm/wubl/actions/runs/51379966732) on [2ae46de](https://github.com/sandwichfarm/wubl/commit/2ae46de9710f672ddd79c2e7149e5e314443f348) finished seven jobs successfully. Four journey shards and the application coverage job failed. The [desktop workflow](https://github.com/sandwichfarm/wubl/actions/runs/51379966762) built the Linux and Windows x64 packages and passed the Live image and both boot jobs. These are historical results. The local experiments below test the repairs through [7cec629](https://github.com/sandwichfarm/wubl/commit/7cec629d367ba4047772b9a23f67fe74bf9363f6).

| Area | Hosted observation | Change or remaining check |
| --- | --- | --- |
| Static deployment | Chromium, Firefox and WebKit passed offline at the root and under `/app/`. | Both mount points require a moving mixer clock and an exact WAV. |
| Compatibility | 150 device cases and 540 action checkpoints matched. The v0.1.0 import rendered 96,000 matching frames. | Preserve the shared traces and the older profile on disk. |
| Rust coverage | 9,742/9,742 distinct executable lines including 8,470 additions. Native covered 9,075/9,075. Direct Wasm covered 7,650/7,687. | The additional Studio fixtures covered all 7,687 Wasm lines together with the direct run. |
| [Shard 1](https://github.com/sandwichfarm/wubl/actions/runs/51379966732/job/158752131708) | Torus timed out waiting for live output. | Start the reply deadline at the first request after idle. The original deadline still applies while a request is outstanding. |
| [Shard 2](https://github.com/sandwichfarm/wubl/actions/runs/51379966732/job/158752131670) | 677 missing quanta under UI load, a limiter CPU warning and a timeout sampling the Torus audition. | Match the server and sink rates. Reuse limiter minima. Arm capture before resuming the suspended mixer. Keep the three-quantum limit. |
| [Shard 3](https://github.com/sandwichfarm/wubl/actions/runs/51379966732/job/158752131648) | A later refresh could remove the preview before the Mix click. A hidden legacy frame produced no visible report. | Ignore superseded planning responses. Observe the actual FLOW replies from both registered modules without depending on hidden animation frames. |
| [Shard 4](https://github.com/sandwichfarm/wubl/actions/runs/51379966732/job/158752131727) | The Copy test could pick the wrong shortcut. | Require the shortcut for the running platform. |
| [Application coverage](https://github.com/sandwichfarm/wubl/actions/runs/51379966732/job/158752132060) | The component reader could not verify a source. The profiled suite also flagged Copy, both Torus paths, a refused pull, filter levels and the eight-module OP-1 rig. | Read each script through the attached debugger and verify its bytes before closing the page. A delayed response reproduced the old failure on Linux and macOS. All eight views passed the same delay after the change. |

## Local reproductions

A four-core Linux arm64 container ran headless Chromium against the downloaded build and local revisions. Once prepared it had only a loopback interface and a silent PulseAudio sink. The hosted jobs use Linux x64. These tests help distinguish renderer load from audio clock problems. Hosted failure logs do not establish which reproducer triggered each failure.

| Experiment | Observation | Result |
| --- | --- | --- |
| [Audio clock](../../../.github/workflows/ci.yml) | The sink advertised 48 kHz, but Chromium used the 44.1 kHz server rate. On the 24-module run the reference missed 21 quanta and the port missed 20. Both had zero long tasks. | Configuring the server and sink at 48 kHz yielded zero misses on both builds locally. The virtual sink limits its initial buffer. |
| [Startup](../../../apps/studio/test/module-lifecycle.test.ts) | The first audio delivery came 1,782 ms after readiness. The idle wait alone exceeded the old 1,500 ms deadline. | Start timing when the first request leaves. Repeated dispatches cannot extend the deadline on a missing reply. |
| [Effects and buses](../../../apps/studio/test/live-route-edit.test.ts) | A late upstream block could expire after the planner drained an edit but before the effect received it. A track and the master bus both lost the setting. | Retry a current, unsent project value on the next live block. Newer edits, an already delivered setting and held automation take precedence. |
| [OP-1](../../../tests/e2e/op1.mjs) | The eight-module run used 28.8% of one core on the main thread in the ordinary probe. Under precise coverage on the unminified build it used 72.4%. With 2.05× CPU throttling the timed window under coverage missed 8,808 quanta. | Saving counters and measuring the original timed window with optimization enabled gave zero misses at 2.05×. At 2.4×, the instrument and rig both passed after separating their measurements. The same instruments then ran for another full window with precise counters. |
| [Production suite](../../../scripts/studio-journeys.mjs) | OP-1 had only been part of the profiled suite and separate local runs. | The release suite now runs all 23 surfaces and the rig too. The 1.5 s instrument and 5 s rig checks allow at most one missing quantum each and still require sound. |

The first local replay of the unminified build at [7cec629](https://github.com/sandwichfarm/wubl/commit/7cec629d367ba4047772b9a23f67fe74bf9363f6) passed the eight-module rig with no missing quanta. The counter across five rings increased by 16 during the Spring window, above the limit of one. The count alone cannot identify the cause. The filter, sound, FLOW and both Torus checks passed. The full command failed. A diagnostic repeat without screenshots recorded no misses or late blocks in the 23 individual windows or the rig. The minimum lead during Spring was 42.7 ms.

### Recovery from a blocked renderer

Block the host thread for 3.2 seconds with seven processors attached. The audio context keeps moving. Measure FLOW pressure before each send, then sample the Studio at 0.5 and 1.7 seconds after the stall. The [four observations](runs/linux-clock-stalls.jsonl.gz) are single fault injections. The earlier product was [31a6855](https://github.com/sandwichfarm/wubl/commit/31a68551dbbb246b545921f52dd327032854b739). The second build used the clock and refusal repairs plus edit recovery, before the final expired-job accounting change.

| Transport | Clock handling | Maximum outstanding before send | Refused | Largest Studio count at 1.7 s | Skipped blocks | Reported missing quanta |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Idle | Earlier | 256 | 46 | 249 | 0 | 112 |
| Idle | Catch up | 2 | 0 | 0 | 0 | 0 |
| Playing | Earlier | 256 | 56 | 258 | 0 | 4,992 |
| Playing | Catch up | 2 | 0 | 1 | 299 | 4,736 |

Every refusal occurred at the 256-request limit on a registered channel. The Studio's earlier counter included requests that had already failed. The host now drops expired clock notifications and uses the existing planner restart path. It keeps meter reports, counts the skipped time and releases local request accounting when a job is discarded. The forced interruption remains audible. It cannot be recovered after its playback deadline.

## Linux run after the preview and audio repairs

The [b328b02 build](https://github.com/sandwichfarm/wubl/actions/runs/51400691123) passed 65 of 68 release journeys on Linux x86-64. The same revision passed all 68 locally. The attached [journey and Torus data](runs/linux-torus.json.gz) include artifact digests, exit codes and diagnostic windows.

| Linux job | Passed | Observations |
| --- | ---: | --- |
| [Shard 1](https://github.com/sandwichfarm/wubl/actions/runs/51400691123/job/158823138355) | 16/17 | Torus timed out waiting for live output on track index 4. |
| [Shard 2](https://github.com/sandwichfarm/wubl/actions/runs/51400691123/job/158823138395) | 15/17 | The second Torus case timed out on track index 6 after enabling sound. The separate 24-module case missed 176 mixer quanta with no single task over 50 ms. |
| [Shard 3](https://github.com/sandwichfarm/wubl/actions/runs/51400691123/job/158823138325) | 17/17 | Preview and legacy guest checks passed. |
| [Shard 4](https://github.com/sandwichfarm/wubl/actions/runs/51400691123/job/158823138484) | 17/17 | All 23 OP-1 windows and the eight-module rig produced sound with zero misses. |

The [application coverage job](https://github.com/sandwichfarm/wubl/actions/runs/51400691123/job/158823138169) passed 52 of 57 journeys. Each Torus timeout recurred with both the released and unminified guest. Prism missed 3,116 mixer quanta during the unison check and 320 during modulation. The same two four-second windows on the release build passed with zero misses. The failed coverage run mapped 720 sources and counted 59,265/59,516 lines. Of 3,782 added lines, only the offline-span comparison at `packages/device/src/conformance.ts:117` lacked a hit. A separate local run passed all 57 profiled journeys and missed that line and a modified-state glyph in Studio. The [comparison tests](../../../packages/device/test/offline-spans.test.ts) and [component fixture](../../../tests/coverage/components.mjs) now exercise both cases.

### Torus under software rendering

On offline Linux arm64, pin the browser to one CPU and use 2.1× Chromium CPU throttling. Load the hosted Studio artifact or rebuild on the same bindings with the Torus changes. Keep the original mixer and sound assertions. The diagnostic additionally observes the stage audio tap, guest replies and the lead at submission to the mixer. A late block here has already ended by the time Studio submits it. The original cases use a post-fader threshold of 0.005.

| Local trial | Stage journey | Control journey | What the observations show |
| --- | --- | --- | --- |
| Hosted artifact | Failed | Failed | All 943 and 254 audible submissions respectively had expired. Even the earliest arrivals ended 139 and 864 ms in the past. |
| Pause after slow software draws | Passed | Failed | The control case still missed all 240 audible submissions. |
| Reuse an unchanged empty scene | Unmeasured | Passed | Four of 27 audible submissions arrived in time. |
| Both changes, initial trial | Passed | Passed | Both original sound assertions passed. |
| Bound draw spacing at 320 ms | Failed later | Passed | Two runs timed out after closing the large stage. A third, instrumented run measured 1,232 pulls and replies, a 0.222 peak at Studio and all 336 audible submissions at least 800 ms late. Both journeys passed on two cores at 2.1× and four cores at normal speed. |
| Allow up to 640 ms between slow populated frames | Passed twice | Passed twice | One instrumented run and one unchanged run. At the close check, 19 of 39 audible submissions arrived in time. |

Closing the large stage leaves its card visible. The canvas still draws at the original size. The [software scheduler](../../../devices/torus/src/instrument/software-paint.ts) reserves time for audio after a slow draw. It keeps an 80 ms minimum draw interval, bounds the delay after inactivity and reuses an empty scene until its pose, geometry, camera or context changes. Hardware rendering, physics and audio continue on their existing paths. These trials establish that sound returns under artificial load. They still show missed deadlines. The hosted runner did not capture the same diagnostics, so the local results alone cannot establish the cause of the hosted timeouts.

### Timing Prism with the profiler attached

[Prism](../../../tests/e2e/prism.mjs) measures four seconds with a nine-voice unison chord and four seconds with a modulated patch. V8 disables optimized execution while precise coverage counters are running. On Linux arm64 we replayed the two windows under increasing CPU pressure on the same unminified Studio build. The final row uses the same [counter handoff](../../../scripts/coverage/web-cdp.mjs) as OP-1. It saves prior coverage, times playback with optimization enabled, then profiles four more seconds of the same playing patch. The ordinary release journey still runs without a profiler.

| Environment | Clock and counters | Missing mixer quanta, unison | Missing mixer quanta, modulation |
| --- | --- | ---: | ---: |
| Hosted Linux x86-64 | Release build | 0 | 0 |
| Hosted Linux x86-64 | Precise coverage during playback | 3,116 | 320 |
| Local Linux arm64 at 2.1× CPU throttling | Precise coverage during playback | 0 | 0 |
| Local Linux arm64 at 3.5× | Precise coverage during playback | 3,268 | 3,620 |
| Local Linux arm64 at 3.5× | Separate timing and coverage windows | 0 | 0 |

All five runs exported twice with the same 6,329,848-byte length and 32-bit test digest of `3025102772`. The two exports matched within each run. Each timing window still allows at most one missed mixer quantum. The instrumented run produced four coverage snapshots after separation, up from two. The table shows one run per condition.

### Switching editors during playback

The [release check](../../../tests/e2e/acceptance.mjs) plays eight polyphonic instruments, each with a delay and a reverb. For 30 seconds it switches the view every second and selects a track and edits its cutoff five times per second. It allows up to three missing mixer quanta. Each count is a missing 128-frame interval on one ring. Eight rings can miss the same interval. A late submission means the start of the submitted block had already passed. This includes startup, when misses can be masked.

The [Linux observations](runs/linux-editing.json.gz) include 61 runs with pilots, counterexamples and repeats. Offline arm64 Linux used four logical CPUs unless indicated, with a 48 kHz stereo sink. The diagnostic observes callbacks and submissions. Later rows also record view timing, hence the separate labels. The initial local results use the hosted Studio assets from b328b02 and a frozen v0.31.0 reference at 7023da4. These are individual runs.

| Build and activity | Chromium CPU slowdown | Missing quanta | Late submissions | First miss | Peak / last horizon |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hosted, four cores | 1× | 0 | 8 | — | 50 / 40 ms |
| Hosted, two cores | 1× | 0 | 0 | — | 50 / 40 ms |
| Hosted | 2.1× | 228 | 130 | 3,378 ms | 80 / 60 ms |
| Reference | 2.1× | 80 | 48 | 3,389 ms | 90 / 80 ms |
| Hosted, full Chromium in place of headless shell | 2.1× | 116 | 89 | 2,285 ms | 80 / 60 ms |
| Hosted, move Tracker earlier | 2.1× | 100 | 321 | 1,923 ms | 90 / 90 ms |
| Hosted, omit Tracker | 2.1× | 96 | 125 | 2,266 ms | 70 / 70 ms |

Moving Tracker earlier moved the first miss. Omitting it left a miss during a different view change. In a separate four-switch trace, one 20.8 ms edit and the following 23.8 ms render occupied more than 40 ms together. The original 50 ms long-task test did not flag either task.

Four groups alternated the hosted build and two local variants. Both variants reassigned visible cell buttons to different lanes after scrolling, keeping focused and pressed lanes stable. The second also predicted the horizontal scroll position before the browser revealed the cursor. Each build passed 108 track selection and 60 focus checks across Chromium, Firefox and WebKit at four viewport widths.

| At 2.1× slowdown | Missing quanta by group | Passes | Main thread | Largest clock gap | Tracker to second animation callback |
| --- | --- | ---: | ---: | ---: | ---: |
| Hosted | 0, 276, 32, 0 | 2/4 | 65.23% | 49.00 ms | 31.80 ms |
| Reuse cells | 56, 188, 0, 0 | 2/4 | 65.35% | 44.95 ms | 29.20 ms |
| Also predict the scroll position | 8, 56, 136, 0 | 1/4 | 65.25% | 45.75 ms | 30.05 ms |

The last three columns are medians across the four runs. CPU is a share of one core. The last column uses each run's median delay from the Tracker keydown handler to the second animation callback. All runs had complete CPU samples and zero cgroup throttling events. The small differences in UI timing did not reliably prevent missing quanta. Neither cell reuse nor predicted scrolling shipped.

A separate trial reserved one planning block plus the observed 99th percentiles of clock jitter and of reply time. It acted only during playback, after at least 100 samples and at least one block of jitter. The two slowed runs missed 64 and 0 quanta. Adding smaller batches of rows during high load yielded 88 and 156. At normal speed the original, reserve-only and combined builds missed 0, 0 and 32 quanta respectively. The reserve-only build ended at 50 ms versus 40 ms on the original. We kept the existing policy.

The next two groups used the same view sequence at 2.1×. One candidate measured the first visible cells after mounting Tracker. The other temporarily reused the rules that pace the first few audio requests when the browser reported a clock at least two blocks late and the planner still had time left.

| Method | Missing quanta | Late submissions | Tracker to second animation callback, ms |
| --- | ---: | ---: | ---: |
| Hosted build | 0, 56 | 90, 86 | 29.1, 29.9 |
| Measure Tracker after mounting | 64, 0 | 40, 14 | 33.3, 28 |
| Pace catch-up after a delayed clock | 0, 64 | 25, 49 | 28.2, 28.5 |

Both prototypes missed deadlines in at least one group. There was no repeatable improvement to justify changing either path.

## Linux run after the Torus and Prism changes

The [378a8ed run](https://github.com/sandwichfarm/wubl/actions/runs/51426173650) passed 66 of 68 release journeys. The merge tree was identical to the branch tree. Both Torus journeys and both Prism timing windows passed. The [site job](https://github.com/sandwichfarm/wubl/actions/runs/51426173650/job/158911638595) matched 540 browser checkpoints and all 150 device cases. The [Rust job](https://github.com/sandwichfarm/wubl/actions/runs/51426173650/job/158911638469) reached 9,742 of 9,742 executable lines across the combined sources. The main Wasm run covered 7,650 of 7,687 lines. Studio fixtures exercised the remaining 37.

| Release job | Passed | Observations |
| --- | ---: | --- |
| [Shard 1](https://github.com/sandwichfarm/wubl/actions/runs/51426173650/job/158911638212) | 16/17 | Discover read the previous publication status after the progress dialog closed. |
| [Shard 2](https://github.com/sandwichfarm/wubl/actions/runs/51426173650/job/158911638124) | 16/17 | All 24 devices streamed. The mixer reported 464 missing quanta. Its limit is three. |
| [Shard 3](https://github.com/sandwichfarm/wubl/actions/runs/51426173650/job/158911638135) | 17/17 | All journeys passed, including FLOW controls and live input capture. |
| [Shard 4](https://github.com/sandwichfarm/wubl/actions/runs/51426173650/job/158911638249) | 17/17 | All 24 OP-1 windows had sound and zero missed quanta. |

The [application coverage job](https://github.com/sandwichfarm/wubl/actions/runs/51426173650/job/158911638206) passed 56 of 57 profiled journeys. It exercised 59,377 of 59,535 lines across 721 source files, including 3,806 of 3,806 added lines. Only Discover failed. Both jobs read `partial` instead of `published` in the same queue row.

### Waiting for a queue update

The [Discover fixture](../../../tests/coverage/studio/discover-release.mjs) deliberately publishes to two relays, one of which refuses the event. Ignoring the refusal can close the progress dialog before the [queue](../../../apps/studio/src/nostr/queue.ts) delivers its next snapshot. Pausing the browser clock at that point reproduced the hosted failure locally. The drawer still said `partial`. Advancing by one simulated millisecond and resuming the clock let the same row reach `published`. The updated test waits for both the closed dialog and the specific job's new status, then checks the exact value. It also passed with normal timing.

### Where playback missed deadlines

The [39 observations](runs/linux-hosted-editing.json.gz) span 30 seconds of editing. The counter increased in two intervals. These bounds come from the edit calls. They do not identify the exact time of a missed block. A single stalled interval can affect all eight rings.

| Active view at both samples | Sampling interval, ms | Missing quanta across the rings | Render horizon before and after |
| --- | ---: | ---: | ---: |
| Mix | 2,274–2,492 | 128 | 50 to 60 ms |
| Tracker | 3,402–3,629 | 336 | 70 to 80 ms |

There were no more increases through the final sample. The test recorded 4,502 FLOW messages per second, zero stopped devices and no single task over 50 ms. It ended with a 100 ms horizon and 143 ms estimated live latency. At 902 and 1,139 ms the displayed 99th percentile of reply time was 178.6 ms. These observations can share one outlier because the [load monitor](../../../apps/studio/src/audio/load.ts) uses a rolling window of 128 completions.

## Measuring how fast to respond to late audio

The [36 local runs](runs/linux-horizon.json.gz) recorded each decision by the [render horizon controller](../../../rust/time/src/horizon.rs) and submission times for 30 seconds. Each ran the same 24-device rapid editing test offline in Chromium 159 on four Linux arm64 cores. CPU throttling applies to the renderer. It cannot reproduce the timing of the hosted x86-64 runner exactly.

A first pass using the hosted 378a8ed build lost 0, 40, 552 and 564 quanta at 1×, 2.1×, 2.4× and 2.8×. In the 2.8× run, 23 of 23 newly dispatched blocks in the first interval had already expired at submission. None of the next 23 expired. The rolling summary still reported the same 162.6 ms reply time at the 99th percentile. Several reports of slow replies can describe the same burst.

The comparisons use local builds from [b328b02](https://github.com/sandwichfarm/wubl/commit/b328b029627b7c8b9eb4af5e5285759337196844). They use the same three instruments and effects as the hosted test. The later Torus changes do not affect those devices. Each pair shows unchanged / experimental. The order reverses in the second pair. The mean horizon weights each input horizon by the time since the preceding report. Late submissions count individual rings, including the initial grace period, and can still supply part of a block.

### Trial A · Initial increase up to four blocks

| CPU slowdown | Pair | Missing quanta | Late submissions | Mean horizon, ms | Peak horizon, ms | First increase in trial, ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1× | 1 | 0 / 0 | 0 / 0 | 39.8 / 43.2 | 50 / 50 | 10 |
| 1× | 2 | 0 / 0 | 0 / 0 | 43.1 / 43.1 | 50 / 50 | 10 |
| 2.1× | 1 | 108 / 280 | 83 / 102 | 60.2 / 53.5 | 70 / 90 | 10 |
| 2.1× | 2 | 192 / 0 | 104 / 56 | 60.3 / 62.4 | 70 / 70 | 30 |
| 2.4× | 1 | 172 / 308 | 108 / 150 | 76.1 / 72.3 | 90 / 90 | 10 |
| 2.4× | 2 | 548 / 176 | 375 / 325 | 94.6 / 102.9 | 110 / 120 | 40 |
| 2.8× | 1 | 404 / 140 | 365 / 212 | 88.4 / 99.1 | 100 / 110 | 40 |
| 2.8× | 2 | 1460 / 392 | 867 / 501 | 132.1 / 131.2 | 150 / 150 | 40 |

Trial A added up to three extra blocks to a normal increase. It required at least 48 completed requests, an oldest pending request younger than a block, a 99th percentile reply time at least as long as the horizon and a fifth percentile margin at least one block late. It rounded the deficit down to whole blocks.

Both 2.8× pairs improved, but both still missed deadlines. The two pairs at 2.1× disagreed, as did the two at 2.4×. The first jump could add 40 ms to edit latency after one burst, even when every new submission was already on time. This variant did not ship.

### Trial B · One earlier step after two fresh misses

| CPU slowdown | Pair | Missing quanta | Late submissions | Mean horizon, ms | Peak horizon, ms | First increase in trial, ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1× | 1 | 128 / 0 | 32 / 0 | 45.0 / 43.6 | 50 / 50 | 10 |
| 1× | 2 | 0 / 0 | 0 / 0 | 40.0 / 43.1 | 40 / 50 | 10 |
| 2.1× | 1 | 172 / 164 | 160 / 114 | 65.3 / 85.9 | 80 / 100 | 10 |
| 2.1× | 2 | 32 / 0 | 30 / 25 | 59.8 / 59.7 | 70 / 70 | 10 |
| 2.4× | 1 | 412 / 684 | 359 / 373 | 84.4 / 93.5 | 100 / 130 | 10 |
| 2.4× | 2 | 512 / 72 | 200 / 150 | 73.7 / 75.3 | 80 / 90 | 10 |
| 2.8× | 1 | 652 / 1048 | 474 / 495 | 113.1 / 129.0 | 140 / 150 | 10 |
| 2.8× | 2 | 948 / 792 | 534 / 334 | 125.6 / 103.5 | 150 / 120 | 10 |

Trial B kept the usual first step. It could take one more 10 ms step after 500 ms when each of two consecutive windows had a new, fully expired block. Both audio clocks had to advance by at least 12 blocks in each window. The trial excluded recording, live input, idle transport, locked timing and native audio. It still required pressure and an oldest outstanding request younger than the current horizon.

In Trial A, two of 61 increases with at least two subsequent observations were followed by fresh expirations in both intervals with no new reported loss. Both occurred in the unchanged arm at 2.8×. In Trial B the experimental arm made 39 voluntary increases with two subsequent observations. It never took the additional early step. The differences in the table cannot show a benefit from that step. We kept the original policy.

One unthrottled control in Trial B missed 128 quanta. Each of the eight rings missed 16. The reported 99th percentile reply time before that incident was 15.5 ms and the fifth percentile margin was 38.27 ms. The next interval included a 66.1 ms gap between clock messages during a return to Groove at 25.46 seconds. There was no individual main-thread task above 50 ms. The timing shows when the disruption occurred. It does not isolate a cause.

## Reference and port with the release test

The [24 runs](runs/linux-paired.json.gz) used the same [release test](../../../tests/e2e/acceptance.mjs) without the extra instrumentation for submission deadlines. Each pair compares the frozen [7023da4 reference](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) with the [378a8ed Linux build](https://github.com/sandwichfarm/wubl/actions/runs/51426173650). The test recorded the FLOW message rate on the port. The reference predates FLOW and does not expose that counter. It has the same audio, timing and edit assertions.

The table shows reference / port. At each CPU rate the order reversed between pairs. Chromium 159 ran headless on four local Linux arm64 cores using a silent 48 kHz PulseAudio device. The native rate used no throttling or attached profiler. The other rates used Chromium's CPU emulation. The 30-second test changed views every second and selected a track and edited a filter five times per second while eight Poly, Delay and Reverb chains played. The original limits were three missing quanta and two main-thread tasks above 50 ms. Both limits still apply.

| CPU slowdown | Pair | Missing quanta | Final horizon, ms | Estimated live latency, ms | Tasks over 50 ms |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1× | 1 | 0 / 0 | 40 / 50 | 83 / 93 | 0 / 0 |
| 1× | 2 | 0 / 0 | 40 / 40 | 83 / 83 | 0 / 0 |
| 1× | 3 | 0 / 0 | 40 / 40 | 83 / 83 | 0 / 0 |
| 1× | 4 | 0 / 0 | 40 / 50 | 83 / 93 | 0 / 0 |
| 2.1× | 1 | 192 / 160 | 80 / 60 | 123 / 103 | 0 / 0 |
| 2.1× | 2 | 256 / 64 | 90 / 70 | 133 / 113 | 0 / 0 |
| 2.1× | 3 | 260 / 28 | 80 / 60 | 123 / 103 | 0 / 0 |
| 2.1× | 4 | 180 / 224 | 80 / 70 | 123 / 113 | 0 / 0 |
| 2.4× | 1 | 1116 / 256 | 130 / 80 | 173 / 123 | 1 / 0 |
| 2.4× | 2 | 668 / 432 | 130 / 80 | 173 / 123 | 0 / 0 |
| 2.4× | 3 | 344 / 316 | 110 / 70 | 153 / 113 | 0 / 0 |
| 2.4× | 4 | 272 / 416 | 70 / 80 | 113 / 123 | 0 / 0 |

At normal speed both builds completed all four runs without a missing quantum. The port ended at 50 ms twice and 40 ms twice, so its reported live latency was 10 ms higher in two pairs. The reference stayed at 40 ms at the end of each run.

Every throttled run exceeded the audio limit. With 2.1× throttling the median missing count was 224 on the reference and 112 on the port. At 2.4× it was 506 and 366. The port missed fewer quanta in six of the eight pairs. Both fourth pairs went the other way. These results identify a limit under CPU pressure shared by both builds. They do not establish that the specific hosted failure would have occurred on the reference.

## Linux run after the Discover wait changed

[e6158458](https://github.com/sandwichfarm/wubl/actions/runs/51454696949) ran on test merge `6a215ee177cd`, with the same tree as the branch. All 68 release journeys passed. The application and packaged device sources match 378a8ed. The wait now follows the updated job. The 24-module case ran with identical Studio assets to the preceding run. Its successful result does not resolve the earlier timing variability.

| Job | Passed | Observations |
| --- | ---: | --- |
| [Shard 1](https://github.com/sandwichfarm/wubl/actions/runs/51454696949/job/159007945428) | 17/17 | Discover observed the new publication status. Torus passed. |
| [Shard 2](https://github.com/sandwichfarm/wubl/actions/runs/51454696949/job/159007945456) | 17/17 | The 24-module case finished 30 s of editing with zero missed quanta, a 50 ms horizon, 93 ms estimated live latency and 4,501 FLOW messages/s. |
| [Shard 3](https://github.com/sandwichfarm/wubl/actions/runs/51454696949/job/159007945477) | 17/17 | FLOW controls, the Workbench, live listening and publication passed. |
| [Shard 4](https://github.com/sandwichfarm/wubl/actions/runs/51454696949/job/159007945482) | 17/17 | Prism and all 24 OP-1 windows passed. No OP-1 window missed a quantum. |
| [Browser parity](https://github.com/sandwichfarm/wubl/actions/runs/51454696949/job/159004667112) | 540/540 | The 150 device cases covered 1,286,400 stereo frames. The PCM digest matched the local run. |
| [Rust](https://github.com/sandwichfarm/wubl/actions/runs/51454696949/job/159007945311) | 9,742/9,742 lines | The Linux measurement included all 8,470 added lines. Target fixtures exercised the remaining 37 Wasm lines. |
| [Application](https://github.com/sandwichfarm/wubl/actions/runs/51454696949/job/159007945363) | 59,526/59,535 lines | All 57 profiled journeys ran. All 3,806 added lines were covered. No unmapped sources. |

Eleven of the twelve jobs in the Linux workflow passed. The separate [distribution run](https://github.com/sandwichfarm/wubl/actions/runs/51454696959) passed its Linux and Windows packaging and [offline Live tests](live.md#second-kvm-run). The [records](runs/linux-release.json) list the workflow jobs, reports and measured counts.

### Checking the Acid response display

All 57 profiled journeys ran successfully, but the application coverage job left nine lines unmeasured. They all belong to the [Acid drawing callback](../../../devices/acid/src/main.ts#L36-L67). The earlier unit test exercised the pointer gestures and did not advance an animation frame. A [deterministic regression test](../../../devices/acid/test/filter-drag.test.ts) now advances two frames. It checks that switching from four poles to two reduces attenuation at the top of the spectrum and that the activity light fades after 250 ms.

The focused local run measured all 50 lines mapped by the unit runner. The browser and unit maps together list 51 distinct lines. The focused run executed all nine lines missed on Linux. It does not replace the hosted result.

| Source lines | Local executions per line |
| --- | ---: |
| 43–45, 60–61, 63–65 | 2 |
| 53 | 322 |

## Linux run with the Acid drawing test

[ee24d24d](https://github.com/sandwichfarm/wubl/actions/runs/51471805127) ran on test merge `3841068d8ce2`, with the same tree as the branch. The Acid drawing test ran on Linux and every measured source line was covered. Eleven of the twelve jobs passed, including all 57 profiled journeys. The release suite passed 67 of 68.

| Job | Passed | Observations |
| --- | ---: | --- |
| [Shard 1](https://github.com/sandwichfarm/wubl/actions/runs/51471805127/job/159066315362) | 17/17 | Discover observed the new publication status. Torus passed. |
| [Shard 2](https://github.com/sandwichfarm/wubl/actions/runs/51471805127/job/159066315357) | 16/17 | The 24-module test missed 168 mixer quanta. All 24 devices kept streaming. |
| [Shard 3](https://github.com/sandwichfarm/wubl/actions/runs/51471805127/job/159066315537) | 17/17 | FLOW controls, the Workbench, live listening and publication passed. |
| [Shard 4](https://github.com/sandwichfarm/wubl/actions/runs/51471805127/job/159066315460) | 17/17 | Prism and all 24 OP-1 windows passed. No OP-1 window missed a quantum. |
| [Browser parity](https://github.com/sandwichfarm/wubl/actions/runs/51471805127/job/159062569482) | 540/540 | The 150 device cases covered 1,286,400 stereo frames. The PCM digest matched the local run. |
| [Rust](https://github.com/sandwichfarm/wubl/actions/runs/51471805127/job/159066315250) | 9,742/9,742 lines | The Linux measurement included all 8,470 added lines. Target fixtures exercised the remaining 37 Wasm lines. |
| [Application](https://github.com/sandwichfarm/wubl/actions/runs/51471805127/job/159066315308) | 59,535/59,535 lines | All 57 profiled journeys ran. All 3,806 added lines were covered. No unmapped sources. |

During the [36 observations](runs/linux-hosted-tracker.json.gz) the total number of missing quanta increased once, between 3,270 and 3,491 ms. Tracker was active at both samples. The render horizon rose from 60 to 70 ms. No individual main-thread task exceeded 50 ms. The test ended at a 60 ms render horizon, 103 ms estimated live latency and 4,452 FLOW messages per second. Eight rings can contribute to one counter increase. The sampling interval does not measure the duration of a gap.

The 158 files in the hosted Studio build matched the preceding run byte for byte. That build passed the same test. The [distribution run](https://github.com/sandwichfarm/wubl/actions/runs/51471805152) passed its Linux and Windows packaging and [four offline Live boots](live.md#third-kvm-run). The [records](runs/linux-acid.json) list jobs, measurements and report digests.

The [matched editor trials](track-switching.md) reproduce the missing intervals locally and separate the cost of updating the piano roll, fitting tabs and revealing the Tracker cursor.
