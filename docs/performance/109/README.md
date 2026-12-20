# Live playback performance

[What changed](decisions.md) · [Test method and commands](method.md) · [Isolated costs](isolated.md) · [CPU, allocation and callbacks](profiling.md) · [Onset and stalls](live.md) · [Packaged desktop](../../native/benchmarks.md) · [Kehto placement](../../kehto-placement.md)

The [main build](https://github.com/sandwichfarm/wubl/commit/9442e803b1b7b071d1c3c1cadf700a9481d9b35e) and [candidate application](https://github.com/sandwichfarm/wubl/commit/4079d8de872c28fd04eec972f9963274429536a6) use the same 64-track mixer capacity. The comparisons use identical project layouts, audio settings and hardware. All playback is muted or uses a simulated output. The live quality option stays off for timing measurements.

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
