# Linux playback and browser checks

## Hosted results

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

The first local replay of the unminified build at [7cec629](https://github.com/sandwichfarm/wubl/commit/7cec629d367ba4047772b9a23f67fe74bf9363f6) passed the eight-module rig with no missing quanta. Spring reported 16 missing quanta in its individual window, above the limit of one. The filter, sound, FLOW and both Torus checks passed. The full command failed.

### Recovery from a blocked renderer

Block the host thread for 3.2 seconds with seven processors attached. The audio context keeps moving. Measure FLOW pressure before each send, then sample the Studio at 0.5 and 1.7 seconds after the stall. The [four observations](runs/linux-clock-stalls.jsonl.gz) are single fault injections. The earlier product was [31a6855](https://github.com/sandwichfarm/wubl/commit/31a68551dbbb246b545921f52dd327032854b739). The second build used the clock and refusal repairs plus edit recovery, before the final expired-job accounting change.

| Transport | Clock handling | Maximum outstanding before send | Refused | Largest Studio count at 1.7 s | Skipped blocks | Reported missing quanta |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Idle | Earlier | 256 | 46 | 249 | 0 | 112 |
| Idle | Catch up | 2 | 0 | 0 | 0 | 0 |
| Playing | Earlier | 256 | 56 | 258 | 0 | 4,992 |
| Playing | Catch up | 2 | 0 | 1 | 299 | 4,736 |

Every refusal occurred at the 256-request limit on a registered channel. The Studio's earlier counter included requests that had already failed. The host now drops expired clock notifications and uses the existing planner restart path. It keeps meter reports, counts the skipped time and releases local request accounting when a job is discarded. The forced interruption remains audible. It cannot be recovered after its playback deadline.
