# Live editing and long playback

The same 80-bar song plays through two vocoders, a per-track sidechain, a synthetic live input, pre- and post-fader sends, a reverb return and a master compressor. The editor switches between MIX and ARRANGE every 250 ms. After playback, the harness disconnects live input and exports the same project twice. See the [recipe](method.md#matched-editor-and-onset-trials) and [separate comparison of six routing paths](routing.md).

## Five minutes at 32 modules

Each host ran one pair with 20 tracks, 32 active modules and 152 regions. Each run started after loading had settled and crossed the arrangement loop. Results show [main](https://github.com/sandwichfarm/wubl/commit/9442e803b1b7b071d1c3c1cadf700a9481d9b35e) → [playback build](https://github.com/sandwichfarm/wubl/commit/4079d8de872c28fd04eec972f9963274429536a6). Automatic render-ahead was on, quality adaptation was off. The candidate ran cleanly from Play on all three hosts. This is an endurance check. Use repeated trials at a fixed horizon to compare capacity.

| Host | XRUNs | Affected seconds | Late PCM | Input underflows | Switch p95, ms |
|---|---:|---:|---:|---:|---:|
| Headless | 187 → 0 | 19 → 0 | 146 → 0 | 3 → 0 | 39.8 → 32.6 |
| Chromium | 190 → 0 | 18 → 0 | 115 → 0 | 1 → 0 | 41.2 → 32.4 |
| Desktop | 393 → 0 | 19 → 0 | 50 → 0 | 1 → 0 | 47.5 → 18.6 |

| Host | Reply p99, ms | Margin p5, ms | Peak horizon, ms | Final horizon, ms | Process CPU |
|---|---:|---:|---:|---:|---:|
| Headless | 23.7 → 11.6 | 42.7 → 34.7 | 123 → 50 | 43 → 40 | 65.0% → 51.7% |
| Chromium | 20.5 → 11.1 | 45.3 → 37.3 | 133 → 40 | 70 → 40 | 79.9% → 63.3% |
| Desktop | 24.3 → 17.6 | 42.7 → 42.7 | 115 → 50 | 80 → 40 | — |

The [six runs](runs/workload-long.jsonl.gz) received all 5,404,160 requested module replies. No blocks were skipped. Delivery after the deadline can still cause a dropout. The main build sometimes showed larger margins because it buffered further ahead. Desktop process sampling was incomplete across the project change. All 12 exported WAVs matched, including across hosts. The offline render omits live input. The playback probe checks the live path separately.

## Five minutes at 64 modules

Each host ran one matched pair on [main](https://github.com/sandwichfarm/wubl/commit/9442e803b1b7b071d1c3c1cadf700a9481d9b35e) and [the integrated build](https://github.com/sandwichfarm/wubl/commit/d757f355ec3651b5fc895b8c4651c9a24146c951). The [six runs](runs/endurance-integrated.jsonl.gz) started after loading settled. Each song had 38 tracks, 296 regions and 64 active modules. All six crossed the 154.84-second loop boundary once. The test switched editors every 250 ms, used full quality and let the horizon adapt. Headless, Chromium and desktop ran separately.

| Host | Steady XRUNs | Affected seconds | Late PCM | Empty input reads | Input underflows | Switch p95 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Headless shell | 141 → 0 | 16 → 0 | 50 → 0 | 10 → 0 | 1 → 0 | 46.6 → 32.6 |
| Chromium | 147 → 0 | 16 → 0 | 92 → 0 | 10 → 0 | 3 → 0 | 48.3 → 32.4 |
| Packaged desktop | 810 → 0 | 14 → 0 | 177 → 0 | 11 → 0 | 1 → 0 | 54.5 → 16.4 |

| Host | Reply p50 ms | p95 ms | p99 ms | Margin p5 ms | Process CPU | Peak horizon ms | Final horizon ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Headless shell | 6.8 → 4.7 | 53.1 → 8.4 | 81.3 → 13.8 | 53.3 → 37.3 | 100.9 → 75.6% | 150 → 40 | 110 → 40 |
| Chromium | 5.7 → 4.4 | 35.3 → 7.5 | 60.4 → 12.5 | 50.7 → 32.0 | 130.3 → 102.0% | 150 → 40 | 105 → 40 |
| Packaged desktop | 6.0 → 4.6 | 42.2 → 8.3 | 70.6 → 15.2 | 53.3 → 42.7 | 165.1 → 131.3% | 150 → 40 | 107 → 40 |

Process CPU covers the last 285 seconds. All six process samples were complete. The integrated build held 40 ms on every host. The extra lead on main gave it a larger typical margin but still left late blocks. The median time from receiving a live input block to its scheduled mixer frame fell from 186.7 to 80.0 ms in the headless shell, 189.3 to 74.7 ms in Chromium and 202.7 to 85.3 ms on desktop. This interval omits capture and output device delays. The [input checks](input.md) count unsuccessful reads separately from underflow episodes.

**Both integrated browser runs passed from Play. The integrated desktop run failed.** The desktop mixer received every block on time, but one of its 112,608 callbacks took 5,711 µs against a 2,667 µs budget. Its p99 of reported window maxima was 77 µs. Main had zero overruns in 112,560 callbacks and 242 late arrivals at the native mixer. These native counts can overlap the Studio late PCM count. The only startup XRUNs in this series were six on headless main.

All 10,810,048 requested steady module replies arrived. There were no skipped plans. All 12 offline WAVs matched across hosts and builds. One five-minute pair per host tests endurance at this load. Use the [repeated sweeps](README.md) to compare capacity.

For the [editing workload](method.md#matched-editor-and-onset-trials), set `WORKLOAD_MODULES=64 DURATION_SEC=300 MODE=adaptive WORKLOAD_START=settled WORKLOAD_CPU_AFTER=15 CAPTURE_FLOW=1`.

## Retaining editors during playback

The [switching experiment](runs/switching.jsonl.gz) plays a 64-module arrangement and alternates MIX and ARRANGE every 250 ms. Each variant ran three times for 18 seconds at 48 kHz and a locked 40 ms. The control already keeps the editors mounted. The two changes let hidden reactive reads detach after a change and keep the hidden panel at zero size with CSS containment. See the [reproduction steps](../../../tests/bench/sweep/README.md#inspect-retained-editors).

| Host and variant | MIX, ms | ARRANGE, ms | Switch p95, ms | Reply p99, ms | Steady XRUNs in trial order |
|---|---:|---:|---:|---:|---|
| Headless control | 5.1 | 11.8 | 33.4 | 30.4 | 5, 0, 2 |
| Headless with reactive change | 3.1 | 9.4 | 32.7 | 25.0 | 0, 0, 0 |
| Headless with containment | 4.9 | 6.5 | 32.2 | 17.8 | 0, 10, 0 |
| Headless with both | 3.0 | 4.4 | 32.6 | 14.5 | 0, 0, 4 |
| Chromium control | 5.2 | 11.9 | 32.2 | 23.2 | 0, 0, 0 |
| Chromium with reactive change | 3.3 | 9.9 | 32.0 | 22.4 | 0, 0, 0 |
| Chromium with containment | 7.1 | 6.6 | 32.4 | 17.3 | 0, 3, 0 |
| Chromium with both | 5.5 | 4.7 | 32.5 | 13.0 | 0, 0, 0 |
| Desktop control | 5.6 | 12.5 | 20.4 | 28.8 | 0, 0, 1 |
| Desktop with containment | 5.4 | 6.9 | 16.4 | 20.0 | 0, 0, 0 |

MIX and ARRANGE show the median time through the next microtask, pooled by editor. The switch column uses the median trial p95 through two animation frames. The largest saving was in ARRANGE. MIX in Chromium took 0.3 ms more with both changes, and its two-frame measurement was nearly unchanged. The desktop isolation test changes only CSS on the same package.

All 2,160 checks showed the intended editor, with its hidden peer inert and collapsed. All 3,276,928 requested replies arrived. All 60 offline WAVs matched. These are immediate-start trials, so a masked startup cannot qualify a clean run. In desktop trial 3, the control exceeded its native callback budget and the containment case delivered two late native blocks during startup. The table keeps steady XRUNs separate from those failures.

## Live input meters

The [input indicator probe](../../../tests/bench/sweep/README.md#check-playback-meter-cadence-and-recovery) sets a reproducible sequence of peaks with acquisition disabled. It asks for 60, 15 and 60 visual updates per second in turn. Each interval lasts 120 animation frames, about two seconds on this display. The audio capture callback, its peak detector and the recorded samples run independently.

In the [sharing comparison](runs/input-levels.jsonl.gz), RECORD and the inspector read the same published level. At 15 fps, both updated 30 or 31 times. Before the change the inspector still updated about 94 times. On recovery both displays handled 93–95 changes in two seconds, matching the available telemetry rather than polling the input again from RECORD. The centre rows of both bars matched at five fixed levels in all six pairs.

| Browser | Layout passes at 15 fps | Main CPU at 15 fps | Main CPU at 60 fps |
| --- | ---: | ---: | ---: |
| Headless shell | 102 → 32 | 179.1 → 144.1 ms | 208.2 → 194.8 ms |
| Chromium | 101 → 31 | 158.3 → 122.4 ms | 187.2 → 174.2 ms |

Values are medians per 120 frames across three trials. The 60 fps column includes the initial and recovery intervals. In a separate three-way comparison, limiting only the inspector reached 62 layout passes. Clipping and scaling the bars brought the count down to 31–32 but changed up to two pixels on the sampled row. Sharing one level reading achieved the same layout reduction with the original CSS. The archive identifies the two comparisons as `style` and `sharing`.
