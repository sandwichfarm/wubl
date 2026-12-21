# Dense playback near the limit

## Repeating the high counts under lighter background load

This [72-run comparison](runs/dense-repeat.jsonl.gz) repeats selected points on [main](https://github.com/sandwichfarm/wubl/commit/9442e803b1b7b071d1c3c1cadf700a9481d9b35e) and [an intermediate playback build](https://github.com/sandwichfarm/wubl/commit/bf06092e906d5cbfbf60b39a5a00d4518f13df9c). It uses the 64-track layout, two seconds of startup, 15 measured seconds and three matched pairs at each point. Both builds use the same song, 48 kHz stereo, 512-frame blocks and full quality. The desktop driver is simulated. The browser outputs are muted.

With **render-ahead locked to 40 ms**, all 18 candidate trials completed the steady interval cleanly. The startup window had XRUNs in four of them. The 18 main trials had 24,282 steady XRUNs across 22 affected seconds, including 9,914 late PCM blocks. The candidate had zero steady XRUNs and zero late PCM blocks. Across the locked pairs, median background CPU was 253% for main and 256% for the candidate, with 100% equal to one core.

| Host | Modules | Clean from Play | Clean steady | Startup XRUNs | Steady XRUNs | Reply p99 ms | Margin p5 ms | Process CPU |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| Headless shell | 80 | 0 → 3 | 3 → 3 | 556 → 0 | 0 → 0 | 16.3 → 11.0 | 24.0 → 34.7 | 92.4 → 75.4% |
| Headless shell | 96 | 0 → 1 | 0 → 3 | 3,746 → 153 | 21,478 → 0 | 94.4 → 14.9 | −13.3 → 29.3 | 108.4 → 89.7% |
| Chromium | 96 | 1 → 3 | 3 → 3 | 130 → 0 | 0 → 0 | 25.5 → 14.2 | 26.7 → 29.3 | 156.3 → 134.4% |
| Chromium | 112 | 0 → 2 | 0 → 3 | 1,528 → 5 | 2,804 → 0 | 50.0 → 19.9 | 5.3 → 29.3 | 183.9 → 159.5% |
| Desktop | 80 | 3 → 3 | 3 → 3 | 0 → 0 | 0 → 0 | 10.1 → 10.0 | 42.7 → 42.7 | 178.9 → 145.2% |
| Desktop | 96 | 0 → 2 | 3 → 3 | 701 → 9 | 0 → 0 | 26.0 → 11.1 | 32.0 → 42.7 | 211.2 → 175.0% |

Counts are totals across three trials. Times and CPU are medians. Startup and steady playback use separate counters.

With **adaptive render-ahead**, main reached 150 ms and the candidate reached 60 ms. Runs clean from Play improved from 1/18 to 17/18. Startup XRUNs fell from 23,324 to 15. Neither arm registered steady mixer XRUNs. A 3,562 µs callback exceeded the 2,667 µs budget in the first main desktop trial at 96 modules, leaving 17/18 steady runs clean on main and 18/18 on the candidate.

Across both policies, every one of 9,478,768 requested module replies arrived. There were no skipped blocks or automatic quality changes. These points illustrate startup and steady behavior at the same load. A capacity limit needs the surrounding counts in the [full sweep](README.md).

## Cost of a chord on each track

The [oscillator comparison](runs/oscillator-songs.jsonl.gz) isolates [the Poly and Acid change](https://github.com/sandwichfarm/wubl/commit/75225abcdfbace2c9a22322cc54ef4a044b9d88e) on [the preceding DSP](https://github.com/sandwichfarm/wubl/commit/e4dc2241ed51cace1ab29a9feb90987359aa524a). The builds differ in the oscillator code and Poly calibration version. All trials use full quality, normal speed, a 40 ms lock, two seconds at startup and ten seconds of steady playback. Each cell compares medians over three trials. CPU includes the browser or desktop process tree and uses 100% per core.

| Dense song | Modules | Process CPU | Paired CPU change | Reply p99 ms |
| --- | ---: | --- | ---: | --- |
| Headless shell | 64 | 66.8 → 64.9% | −2.5% | 8.9 → 8.2 |
| Headless shell | 96 | 97.3 → 93.8% | −3.0% | 18.2 → 17.1 |
| Chromium | 64 | 93.8 → 90.5% | −3.5% | 6.3 → 5.9 |
| Chromium | 96 | 140.1 → 138.6% | −1.7% | 15.2 → 15.7 |
| Packaged desktop | 64 | 122.4 → 120.8% | −1.3% | 7.4 → 6.9 |
| Packaged desktop | 96 | 173.2 → 172.6% | −0.4% | 14.8 → 12.9 |

All 36 dense trials completed steady playback cleanly. All 2,712,544 scheduled processor replies arrived. Startup XRUNs affected two control trials and one revised trial, all in the headless shell at 96 modules. The largest isolated patch gains in [the DSP tests](isolated.md#oscillator-retuning) translate into smaller changes across the song.

The second fixture plays a four-note Poly chord through Saturate on **every** track. At 64 modules in Chromium the control missed all three steady intervals. The revised build passed all three but had startup XRUNs in each. On desktop both builds missed all three steady intervals. The headless shell lost track signal at 64 modules, and all three hosts failed validation at 128. All failed rows remain in the archive. Some processes retired during sampling after the project change, so the CPU comparison above uses only the dense song where all process samples were complete.

To reproduce, build the control with and without the changes to `packages/device/src/dsp.ts`, `devices/{poly,acid}/src/device.ts` and the calibration version in `apps/studio/src/audio/load.ts`. Use the [paired sweep](method.md#commands) twice, with `THROTTLES=1 MODES=lock TRIALS=3 SECS=10` and either `LAYOUT=dense COUNTS=64,96` or `LAYOUT=reference COUNTS=64,128`. The current harness lets the previous project retire before starting the latter fixture. The original measurements used the shorter settling time.
