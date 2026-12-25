# Starting playback while devices load

The [ordinary workload](../../../tests/bench/sweep/workload.mjs) started playback while its 64 modules were still loading. In desktop pair 2, two port submissions arrived after their scheduled start. That startup failed. All six [Web](runs/port-immediate-browser.jsonl.gz) and six [desktop](runs/port-immediate-desktop.jsonl.gz) primary trials completed the 24-second steady interval cleanly. The startup counters could not establish uninterrupted audio in the other 11 primary trials because some underrun accounting was suppressed while devices loaded.

We compared [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) with [378a8ed](https://github.com/sandwichfarm/wubl/commit/378a8ed3f84107c4860f6844817ce42412599885), using one set of test scripts from [3f26d65](https://github.com/sandwichfarm/wubl/commit/3f26d65331dc6e6f1d8bb967dc6c2f8e8fe632c6). Each pair used the same Apple M4 Max with 48 GiB on macOS 15.6. [Run conditions](conditions.md) record power, thermal state and total system activity. The runner launched one application at a time with a separate temporary profile. Browser output was muted. The macOS arm64 package used its paced native test clock. All times measure software behavior. Testing a physical interface, keyboard or loopback cable requires a separate run.

The [native mixer](../../../apps/desktop/audio/src/mixer.rs) counts a submission as late when the mixer has advanced past its first frame. If the entire block has elapsed it discards it. If part remains, playback can still use the tail. The native counter covers every ring and increments before duplicate and expiration checks. Those two submissions recorded no accompanying lost blocks, dropped blocks or skipped clock ticks. The callback sample windows covered 680 of the 696 callbacks counted between the startup snapshots. The peak measured callback was 131 µs against a 2,667 µs budget. These counters cannot identify the affected track or determine whether the listener missed audio in that run.

## Repeating the unmodified desktop run

We ran [six more pairs](runs/repeat-immediate-desktop.jsonl.gz) with the same packaged builds, 64 modules, adaptive lead, simulated input, immediate playback and two offline renders. The repeats ran on battery over 439.2 seconds with nominal thermal state at all 89 samples. The first three pairs are the [primary measurements](runs/port-immediate-desktop.jsonl.gz). The later pairs change only the trial number and alternate launch order. All 36 WAV files have the same digest. The two late submissions did not recur. Every startup had a masked interval, so zero detected losses still leave the start unverified.

Two repeats failed a different check. In pair 7 on the port, one of 9,088 measured callbacks took 3,000 µs, above the 2,667 µs limit. The 99th percentile of the reporting-window maxima was 117 µs. The original in pair 8 took 2,671 µs once in 9,080 callbacks, with a window p99 of 102 µs. Both runs received every module reply and showed zero late, lost or dropped steady blocks and zero underruns. Both failed their timing check. The [simulated clock](../../../apps/desktop/audio/src/device.rs) uses elapsed time, which can include time when the host descheduled its thread. The measurements do not separate that time from processing.

Each pair reads original / port. Late submissions count ring blocks. Callback peaks are maxima over the measured windows. The from-start verdict includes the steady interval. The clocks column counts loading-period notifications with masked counters.

| Pair | First | Late | Callbacks | Masked clocks | Startup peak µs | From start | Steady clean |
| ---: | --- | ---: | ---: | ---: | ---: | --- | --- |
| 1 | Original | 0 / 0 | 688 / 688 | 148 / 146 | 111 / 55 | Unverified / Unverified | Yes / Yes |
| 2 | Port | 0 / 2 | 688 / 696 | 148 / 147 | 79 / 131 | Unverified / No | Yes / Yes |
| 3 | Original | 0 / 0 | 696 / 688 | 149 / 147 | 77 / 66 | Unverified / Unverified | Yes / Yes |
| 4 | Port | 0 / 0 | 696 / 696 | 148 / 147 | 60 / 149 | Unverified / Unverified | Yes / Yes |
| 5 | Original | 0 / 0 | 688 / 696 | 148 / 147 | 139 / 129 | Unverified / Unverified | Yes / Yes |
| 6 | Port | 0 / 0 | 696 / 696 | 149 / 147 | 153 / 73 | Unverified / Unverified | Yes / Yes |
| 7 | Original | 0 / 0 | 688 / 696 | 148 / 147 | 158 / 77 | Unverified / No | Yes / No |
| 8 | Port | 0 / 0 | 688 / 688 | 148 / 146 | 202 / 63 | No / Unverified | No / Yes |
| 9 | Original | 0 / 0 | 688 / 688 | 147 / 147 | 71 / 115 | Unverified / Unverified | Yes / Yes |

## Steady callback timing

Across nine desktop pairs the port exceeded its deadline once in 81,744 callbacks. The original exceeded it once in 81,744. Neither build registered a steady underrun. These results leave open the possibility of a rare scheduling problem.

| Pair | Measured callbacks | Window p99 µs | Peak µs | Over budget | Module replies |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 9,088 / 9,080 | 66 / 58 | 148 / 118 | 0 / 0 | 145,152 / 145,152 |
| 2 | 9,080 / 9,088 | 83 / 64 | 388 / 277 | 0 / 0 | 145,152 / 145,152 |
| 3 | 9,088 / 9,080 | 65 / 56 | 164 / 486 | 0 / 0 | 145,152 / 145,152 |
| 4 | 9,088 / 9,088 | 100 / 100 | 1,383 / 145 | 0 / 0 | 145,152 / 145,216 |
| 5 | 9,080 / 9,080 | 120 / 90 | 1,028 / 192 | 0 / 0 | 145,088 / 145,088 |
| 6 | 9,072 / 9,080 | 100 / 112 | 191 / 1,067 | 0 / 0 | 145,024 / 145,088 |
| 7 | 9,088 / 9,088 | 115 / 117 | 1,215 / 3,000 | 0 / 1 | 145,216 / 145,216 |
| 8 | 9,080 / 9,080 | 102 / 94 | 2,671 / 1,604 | 1 / 0 | 145,088 / 145,152 |
| 9 | 9,080 / 9,080 | 131 / 112 | 1,679 / 1,722 | 0 / 0 | 145,152 / 145,216 |

## Checking mixer output from the first scheduled block

The ordinary run can leave the immediate start unverified because the counters ignore some clocks while devices load. We ran [12 separate instrumented trials](runs/immediate-output.json.gz) with the same workload and packages. All 77,406 expected ring submissions arrived exactly once. The capture matched 1,042,944 stereo frames without a differing or invalid sample, including audio before the startup grace period ended.

The probe started a two-second master capture in the same page task as Play. It collected each 512-frame submission by track and absolute sample position and copied the master block before handing it to the mixer. Only the master ring went directly to the output, with unity channel gains. The comparison applied the host’s master gain and clipping, then checked both channels against the aligned output. It covered the first scheduled frame through the first steady interval and required sound within the loading period. The last column counts 128-frame intervals with no sample above 0.00001 in magnitude. A quiet interval passes only when the submitted audio is equally quiet.

| Host | Build | Pair | Startup verdict | Masked clocks | Sends / expected | Frames compared | Mismatches | Quanta below threshold |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Chromium | Reference | 1 | Unverified | 147 | 6,422 / 6,422 | 86,528 | 0 | 0 |
| Chromium | Port | 1 | Unverified | 147 | 6,460 / 6,460 | 87,040 | 0 | 0 |
| Desktop | Reference | 1 | Unverified | 148 | 6,460 / 6,460 | 87,040 | 0 | 0 |
| Desktop | Port | 1 | Unverified | 147 | 6,460 / 6,460 | 87,040 | 0 | 0 |
| Chromium | Port | 2 | Unverified | 147 | 6,460 / 6,460 | 87,040 | 0 | 0 |
| Chromium | Reference | 2 | Unverified | 148 | 6,460 / 6,460 | 87,040 | 0 | 0 |
| Desktop | Port | 2 | Unverified | 147 | 6,460 / 6,460 | 87,040 | 0 | 0 |
| Desktop | Reference | 2 | Unverified | 148 | 6,422 / 6,422 | 86,528 | 0 | 0 |
| Chromium | Reference | 3 | Unverified | 148 | 6,460 / 6,460 | 87,040 | 0 | 0 |
| Chromium | Port | 3 | Unverified | 147 | 6,460 / 6,460 | 87,040 | 0 | 0 |
| Desktop | Reference | 3 | Unverified | 148 | 6,422 / 6,422 | 86,528 | 0 | 0 |
| Desktop | Port | 3 | Unverified | 147 | 6,460 / 6,460 | 87,040 | 0 | 0 |

These runs check the path from the submitted master to the mixer output. They cannot detect a mistake already present in the submitted audio or measure a physical interface. The regular timing runs retain their own startup verdicts.

The captured samples belong to the separate instrumented runs. They cannot reconstruct the earlier failed run.
