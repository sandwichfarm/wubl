# Live playback performance

[What changed](decisions.md) · [Test method and commands](method.md) · [Isolated costs](isolated.md) · [CPU, allocation and callbacks](profiling.md) · [Onset and stalls](live.md) · [Packaged desktop](../../native/benchmarks.md) · [Kehto placement](../../kehto-placement.md)

The [main build](https://github.com/sandwichfarm/wubl/commit/9442e803b1b7b071d1c3c1cadf700a9481d9b35e) and [candidate application](https://github.com/sandwichfarm/wubl/commit/4079d8de872c28fd04eec972f9963274429536a6) use the same 64-track mixer capacity. The comparisons use identical project layouts, audio settings and hardware. All playback is muted or uses a simulated output. The live quality option stays off for timing measurements.

## The 72-module case from #109

At the original 32-track limit, the song reaches 64 modules by duplicating the eight-track arrangement four times in total. Four compressors and four Saturate inserts bring it to 72. At the current 64-track limit, the same count uses 36 instrument tracks and a different set of inserts. Keep the two layouts separate.

The [six observations](runs/historical-72.jsonl.gz) compare the same 32-track song in the Chromium headless shell, at normal speed and a locked 40 ms horizon. Every run had 1,552 note-ons during the measurement, nonzero signal on all tracks, 72 streaming devices and full quality. All 609,336 requested replies arrived. Late replies can still cause a dropout. Both arms used the original builds in the [test method](method.md).

| 15 s after a 2 s startup | Main | Candidate |
|---|---:|---:|
| Clean from Play | 0/3 | 3/3 |
| Clean after startup | 1/3 | 3/3 |
| Startup XRUNs by trial | 43, 274, 120 | 0, 0, 0 |
| Steady XRUNs by trial | 77, 10,567, 0 | 0, 0, 0 |
| Affected seconds by trial | 2, 5, 0 | 0, 0, 0 |
| Late PCM by trial | 40, 4,292, 0 | 0, 0, 0 |
| Missing replies | 0 | 0 |
| Block reply p50, p95, p99 in ms | 9.3, 17.1, 40.9 | 6.9, 10.4, 12.9 |
| Deadline margin p5 in ms | 26.7 | 34.7 |
| Main thread ms/s | 849 | 658 |
| Process CPU % of one core | 101.9 | 83.0 |
| Process RSS MiB | 1,501 | 1,183 |
| Page heap MiB | 133 | 150 |
| UI timer delay p95 in ms | 2.8 | 2.4 |
| Animation frame gap p95 in ms | 16.8 | 16.7 |

Timings and memory are medians across the three trials. The sampled page heap rose while total resident memory fell. The run with 10,567 XRUNs on main shows how variable failure can be around this load. This is a tested point, with no inference about counts above 72.

## Packaged desktop at 16 modules

All three matched trials on each build played cleanly from the first scheduled block. The manual horizon stayed at 40 ms. Median process CPU fell from 45.15% to 39.52% of one core. The median paired reduction was 13.1%. Block reply p99 fell from 2.40 to 2.20 ms. Note-to-mix time was similar at 49.23 and 49.43 ms. All 48 strikes reached the mixer at the same offset from the latest audio clock. All twelve WAV exports matched byte for byte. The [desktop measurements](../../native/benchmarks.md#matched-16-module-runs) include deadline margins, callback timing, raw data and the deliberate stall test.

An isolated 64-ring native mix took 65% less time at 48 kHz. All 105 mixer comparisons matched the sample checksum and output length. The 42 instrument and effect comparisons produced matching stereo hashes at 44.1, 48 and 96 kHz. See [CPU times and test inputs](isolated.md). These component tests cannot establish the maximum playable song size.

## Using the controls

The status bar opens a live report with track costs, the reply deadline margin and a suggested freeze. The following captures show the same arrangement before and after the change. The screenshots show [the measured application](https://github.com/sandwichfarm/wubl/commit/4079d8de872c28fd04eec972f9963274429536a6). Each panel describes the instant of capture.

<details>
<summary>Before</summary>

![The original arrangement and playback status bar](screens/before-studio.png)

</details>

![The same arrangement with the LOAD panel open](screens/web-studio.png)

| Normal playback | Under pressure | Native callback timing |
|---|---|---|
| ![Web playback with positive headroom](screens/web-load.png) | ![Fourfold page slowdown with a locked horizon, 1.3 ms of deadline margin and a 15 fps display target](screens/pressure-load.png) | ![Packaged desktop showing callback p99 of 0.10 ms on the simulated clock](screens/native-load.png) |

See the [user and agent controls](decisions.md) for quality, freeze, projection and calibration behavior.
