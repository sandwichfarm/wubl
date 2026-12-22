# Rust engine measurements and compatibility

The Rust planner took **4.05 µs per block** on a 64-track score with 16 notes per clip and one region per lane, down from 8.69 µs. Setup rose from **0.012 to 0.214 ms**. With 2,048 notes per clip, scheduler setup took 5.083 ms. The port also imported dense arrangements faster, took longer on small imports, checked edit permissions faster and spent more time on named edits.

These measurements compare the JavaScript implementation at [`7023da4`](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) with development snapshots of the Rust port on 22 December 2026. **JS → Rust** gives the reading for each implementation, in that order. Lower times are better. The Rust column includes the host adapter and WebAssembly unless a row specifies native Rust.

The machine also ran builds and other work. Each timing describes an isolated operation. Wall time includes interruptions. Thread CPU measures time on the calling thread. Neither predicts playback capacity, physical device latency or total render time. The page separates [repeatable fixtures](#repeatable-fixtures) from [additional compatibility trials](#additional-compatibility-trials) and [local timing experiments](#local-timing-experiments).

## Repeatable fixtures

The [reproduction guide](../../tests/parity/engine.md) lists prerequisites and how to create a clean reference checkout. Run these from the port checkout after installing dependencies. The first group uses committed references and synthetic audio.

```sh
pnpm build:rust
pnpm test:parity
node tests/bench/sweep/native-mixer.mjs --check
pnpm exec vitest run --project unit packages/worklet/test/parity.test.ts
pnpm exec vitest run --project timed --no-file-parallelism packages/engine/test/bus-budget.test.ts
```

With `base` set to the clean reference checkout and its dependencies installed, the second group compares the two implementations directly.

```sh
PARITY_SEEDS=100 node tests/parity/engine.mjs "$base"
TRIALS=31 node tests/bench/sweep/planner.mjs "$base"
```

| Check | What matched or passed |
| --- | --- |
| [Engine traces](../../tests/parity/engine.mjs) and [reference digests](../../tests/parity/7023da4.json) | All 24 digests matched across 5,870 rows, including 5,406 playback plans. The comparison preserves object and map order, typed-array bytes, missing fields, negative zero and nonfinite numbers. |
| [Seeded live edits](../../tests/parity/edit-playback.mjs) | 100 seeds × 480 extra plans matched. The instrumented run observed 53,406 completed `planner_next` calls, including the 5,406 plans above. |
| [Web Audio replay](../../packages/worklet/test/parity.test.ts) | Both SHA-256 digests matched across [140 blocks of 512 frames](../../packages/worklet/test/trace.ts), rendered in 128-frame quanta. One digest covers both output channels. The other covers ordered messages, including capture, after filtering out the ready acknowledgement. |
| [Native mixer](../../tests/bench/sweep/native-mixer.rs) and [reference rows](../../tests/parity/native-7023da4.json) | All 15 combinations matched the stereo checksum, output frame count and callback count. Each run asserted zero starved quanta and zero late blocks. |
| [Bus summing budget](../../packages/engine/test/bus-budget.test.ts) | The mean stayed below 2 ms over 1,000 blocks after 100 warmups. The graph had 60 source tracks, four groups, eight returns and a master. The test passes bus PCM straight through without running effects. |

The [native fixture](../../tests/bench/sweep/native-mixer.mjs) invokes the callback directly without opening a device. Each rate ran with 0, 8, 32, 64 and 73 rings. The reference field `samples` counts stereo frames. The checksum reads both channel values in every frame.

| Output rate | Frames per callback | Callbacks per case | Output frames per case |
| --- | --- | ---: | ---: |
| 44.1 kHz | Repeating 128, 31, 256, 511, 79, 512, 97 | 783 | 180,671 |
| 48 kHz | 128 | 1,536 | 196,608 |
| 96 kHz | Repeating 128, 31, 256, 511, 79, 512, 97 | 1,707 | 393,719 |

### Planner setup and playback

The [planner benchmark](../../tests/bench/sweep/planner.mjs) checks the full event stream before timing. A separate instrumented pass verified 1,000 Wasm calls for each score. Each timed arm creates a scheduler, starts playback near the end of a 512-bar arrangement, then plans 1,000 blocks at 48 kHz with 512 frames per block and a seek at block index 400. Setup includes construction and play. The planning loop includes counting note events.

The table reports the median of 31 alternating trials per implementation after a 200-block warmup. The fixture prints planning time in milliseconds per 1,000 blocks, numerically equal to microseconds per block. Each of the 64 tracks has the listed score density.

| Notes per clip | Regions per lane | Automation points per track | Setup ms, JS → Rust | Planning µs/block, JS → Rust |
| ---: | ---: | ---: | ---: | ---: |
| 16 | 1 | 0 | 0.012 → 0.214 | 8.69 → 4.05 |
| 16 | 512 | 2,048 | 0.008 → 2.559 | 38.02 → 13.75 |
| 2,048 | 1 | 0 | 0.007 → 5.083 | 8.79 → 3.05 |

## Additional compatibility trials

The following comparisons ran in development harnesses. The links point to related regression tests in the repository. Those tests cover the behavior described here with their own fixtures. The counts below come from the original trials. Several checks examine the same data at different stages, so adding the counts would overstate coverage.

| Area | Observed agreement |
| --- | --- |
| [Musical time](../../packages/engine/test/time-rust.test.ts) | At least 440,638 comparisons matched through Wasm. A separate native run matched 805,858 comparisons over 68,071 input rows, including frame conversions, tempo ramps and meter group accents. |
| [Frozen playback](../../packages/engine/test/frozen-playback.test.ts) and [Studio integration](../../apps/studio/test/frozen-blocks.test.ts) | 2,500 randomized blocks × eight tracks gave 20,000 matching track blocks and 40,725,344 interleaved sample values. Cases included missing sources, seeks, clipping and positions beyond 32 bits. |
| [Startup](../../apps/studio/test/startup-pacing.test.ts) and [render lead](../../apps/studio/test/render-lead.test.ts) | 74 Studio tests passed on each implementation. A seeded run matched the advice and cooldown time for each of 120,000 observations, including 13,505 live-sidechain observations, 4,738 manual locks and 2,893 misses. Categories can overlap. |
| [Module deadlines](../../apps/studio/test/module-lifecycle.test.ts) | 48,000 watchdog results and associated state transitions matched. Another 768 checks matched health labels and measurements. |
| [Arrangement and context](../../packages/engine/test/arrangement-parity.test.ts) | 26,303 comparisons matched across 18,001 seeded cases, 8,140 extreme inputs, 160 mixed annotation arrays and two individual regressions. Cases included sparse arrays, generated ID collisions and UTF-16 truncation. |
| [Project documents](../../packages/engine/test/project-document.test.ts) | 49,182 calls matched, including 148 follow rules, 222 clip checks, 7,183 project checks, 4,816 normalizations, 4,813 serialized files, 12,000 output graphs and 20,000 recorded-note operations. |
| [History](../../apps/studio/test/edits-parity.test.ts) and [edit permissions](../../apps/studio/test/edits-authority.test.ts) | 22 shared tests passed on both versions. All 2,000 rows of a mixed action trace matched byte for byte, including snapshot digests, identity, stack order, permissions, timestamps and delivery counts. |
| [Samples and keymaps](../../packages/engine/test/sample-parity.test.ts) | 147,940 assertions matched, including 560 stretches, 680 resamples and 40,000 keymap events with separate checks of the chosen result, resulting state and candidate set. |
| [Signal processing](../../packages/engine/test/signal-parity.test.ts) | 977,210 randomized stereo frames, 1,728 overlapping filter spans, 1,000 gain maps and click samples at six rates matched. The comparison checked float array bits and treated pairs of NaNs as equal. |
| [Send gains](../../packages/engine/test/signal-parity.test.ts) | 5,120 values matched an independent calculation in each of three configurations under Node. These used direct imports, an esbuild bundle and Vite output with an in-memory Wasm response. |
| [Audio routing](../../packages/engine/test/routing-parity.test.ts) | 360 projects × five variable-length blocks gave 39,165 bus callbacks and 5,119,032 matching PCM sample values. Plans, latency and callback order matched. An additional 1,728 overlapping direct-ring views matched. |
| [Live capture](../../packages/engine/test/routing-parity.test.ts) | 1,200 pushes, 1,200 reads and 1,200 repeated requests at the same clock position matched through 46 misses and 17 forced memory growths. The bridge recorded 1,200 Wasm reads. |
| [Offline mix](../../packages/engine/test/export-offline.test.ts) | 80 trials with one to 73 rings completed 151 rows. All 480 output buffers matched across 2,642,832 bytes, including absolute positions above 32 bits. |
| [WAV encoding](../../packages/engine/test/export-wav.test.ts) | All 160 finite-PCM comparisons matched across 16 lengths, two encodings and five rate arguments, including invalid rates. Cases used offset views and Unicode INFO fields. |

### Browser and worker checks

| Isolated path | Observation |
| --- | --- |
| [Project reader and writer](../../packages/engine/test/project-document.test.ts) | 224 checks passed in each of Chromium 159, Firefox 159 and WebKit 27.2 under `/app/`. Each loaded the actual project Wasm asset. |
| [Stretch worker](../../apps/studio/test/stretch-worker.test.ts) | In Chromium, two concurrent initial jobs and a repeat returned the same content IDs under `/`, under `/app/` and under `/app/` with workers disabled. The fixture delayed Wasm responses by 150 ms. |
| [WAV worker and fallback](../../apps/studio/test/export-fallback.test.ts) | Chromium 159, Firefox 159 and WebKit 27.2 each returned a 131,122-byte WAV with the reference digest. The input buffer detached after transfer. |

### Known differences

- A [standalone delay line](../../packages/engine/test/signal-latency.test.ts) constructed with zero or −1 frames returned `[0, 0, NaN, NaN]` for a two-frame reference input. The port returns a fresh copy of the input or silence for a missing input. The production delay bank still bypasses nonpositive delays and preserves the input object.
- The [float WAV writer](../../packages/engine/test/export-wav.test.ts) consistently quiets signaling NaNs while preserving sign and payload. The earlier V8 encoder could retain signaling bits after JIT warmup. The finite-PCM matches above do not establish byte parity for signaling NaNs.

## Local timing experiments

These are measurements from separate development harnesses on a shared machine, including Node 26.14.0 on Arm64. The repository fixtures above can check the corresponding behavior. The exact timing harnesses in this section were local to the trials. The rows below use wall time unless labeled thread CPU. Each pair reads **JS → Rust**.

### Frozen tracks and clock operations

The reader trial used distinct buffers per track, 48 kHz stereo and 512-frame blocks. Each cell gives the median of 11 alternating batches after warmup. Each operation read all listed tracks for one block. The second run included an early return for blocks with no song anchor, outside these timed cases. Both runs show the effect of sharing a tempo lookup across frozen tracks.

| Ramp steps | Tracks | Blocks per batch | First run µs/block | Repeat µs/block |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 1 | 8,000 | 2.21 → 0.73 | 2.28 → 1.05 |
| 0 | 8 | 1,000 | 18.09 → 5.33 | 20.39 → 5.95 |
| 0 | 24 | 333 | 59.02 → 17.26 | 122.79 → 30.38 |
| 64 | 1 | 8,000 | 3.98 → 0.81 | 3.83 → 0.74 |
| 64 | 8 | 1,000 | 34.70 → 5.68 | 35.21 → 5.84 |
| 64 | 24 | 333 | 82.83 → 17.11 | 82.69 → 16.36 |
| 2,048 | 1 | 1,800 | 19.01 → 0.70 | 23.10 → 0.88 |
| 2,048 | 8 | 225 | 142.50 → 5.49 | 196.22 → 5.57 |
| 2,048 | 24 | 75 | 390.68 → 13.77 | 799.37 → 16.38 |

Separate scalar probes recorded slower position formatting, meter validation and meter normalization through the host boundary. Their log lacked timing units and batch sizes, so those results are directional only.

### Web Audio mixer

A synthetic Node host ran the worklet at 48 kHz. Each ring count had one warmup batch per implementation followed by nine alternating pairs, each with 1,024 quanta of 128 frames. The table gives the median of the nine batch medians, the median of the nine batch p99s, and the median of the nine thread CPU averages.

Wall time covers `process()` alone. Thread CPU also includes PCM writes, click messages and the measurement loop. The synthetic host bypassed MessagePort cloning. A sampled checksum matched for every pair. The separate [worklet replay](../../packages/worklet/test/trace.ts) above checks every output sample.

| Active rings | Median µs/quantum | p99 µs/quantum | Thread CPU µs/quantum |
| ---: | ---: | ---: | ---: |
| 0 | 0.459 → 0.458 | 4.125 → 0.709 | 1.001 → 0.538 |
| 8 | 3.000 → 1.667 | 15.209 → 7.500 | 4.012 → 2.183 |
| 32 | 9.834 → 5.208 | 37.000 → 24.917 | 13.479 → 7.750 |
| 64 | 20.083 → 9.917 | 214.500 → 48.125 | 28.766 → 15.313 |
| 73 | 21.791 → 11.209 | 59.875 → 31.709 | 28.602 → 17.004 |

### Bus summing and gain changes

Each graph had four groups and a master. Each source sent to every return. One pass ran JS, Rust, Rust, JS, with 100 warmup blocks per run. These are the individual run medians over 512-frame blocks. The accumulated checksums matched. This experiment preceded the live capture buffer changes.

| Sources | Returns | Measured blocks per run | JS medians µs/block | Rust medians µs/block |
| ---: | ---: | ---: | ---: | ---: |
| 8 | 2 | 2,000 | 49.08, 45.25 | 23.88, 21.46 |
| 60 | 8 | 700 | 818.75, 817.42 | 263.83, 260.42 |

The signal trials below report the median **thread CPU** per call across 17 alternating pairs after warmup. Audio calls operated on 512 stereo frames. Gain calls calculated controls for 64 tracks. Static calls could reuse cached conversions. With all 512 sends changing, both implementations took about 8 µs per call.

| Operation | Calls per batch | Thread CPU µs/call |
| --- | ---: | ---: |
| Constant mix | 3,000 | 1.243 → 0.706 |
| Gain ramp | 3,000 | 1.301 → 0.827 |
| Peak | 3,000 | 0.958 → 0.647 |
| High-pass, low-pass and width | 3,000 | 3.917 → 3.794 |
| Width only | 3,000 | 0.916 → 0.884 |
| Delay 1 frame | 3,000 | 1.997 → 0.570 |
| Delay 63 frames | 3,000 | 1.639 → 0.828 |
| Delay 512 frames | 3,000 | 1.595 → 0.672 |
| Delay 1,025 frames | 3,000 | 1.595 → 0.639 |
| Mid input | 3,000 | 1.201 → 0.686 |
| Side output and blend | 3,000 | 2.786 → 1.286 |
| Stereo blend | 3,000 | 1.143 → 0.897 |
| Strip gains | 3,000 | 0.735 → 0.407 |
| Routing gains without sends | 3,000 | 1.135 → 0.649 |
| 512 static sends | 700 | 7.586 → 3.031 |
| One changing track and send | 800 | 7.530 → 2.805 |
| Eight changing tracks and sends | 800 | 7.494 → 2.984 |
| 64 changing tracks and one send each | 800 | 7.381 → 4.011 |
| All tracks and 512 sends changing | 800 | 8.330 → 8.221 |
| Same case repeated | 800 | 8.195 → 8.054 |
| All changing with distinct send values | 800 | 8.785 → 8.021 |

### Sample processing and WAV export

The sample trials alternated implementations in one process. Each run used three warmup batches per implementation. The table gives medians per call for two separate runs. Timings include input and result copies and exclude worker transfer and startup. The large change between the two JS stretch runs makes a single speedup estimate unreliable.

| Stereo input and operation | Timed batches × calls | First run ms/call | Repeat ms/call |
| --- | ---: | ---: | ---: |
| 48,000 frames, stretch 1.5× at 48 kHz | 13 × 1 | 24.313 → 1.031 | 96.106 → 1.137 |
| 48,000 frames, stretch 0.75× at 44.1 kHz | 13 × 1 | 9.862 → 0.485 | 41.750 → 0.538 |
| 48,000 frames, downmix to mono | 21 × 4 | 0.063 → 0.040 | 0.070 → 0.041 |
| 48,000 frames, resample 44.1 to 48 kHz | 21 × 2 | 0.151 → 0.141 | 0.170 → 0.155 |
| 48,000 frames, transient detection | 21 × 5 | 0.066 → 0.051 | 0.070 → 0.054 |
| 480,000 frames, downmix to mono | 21 × 4 | 0.653 → 0.407 | 0.770 → 0.429 |
| 480,000 frames, resample 44.1 to 48 kHz | 21 × 2 | 1.507 → 1.423 | 1.651 → 1.517 |
| 480,000 frames, transient detection | 21 × 5 | 0.658 → 0.499 | 1.603 → 0.537 |

The WAV encoder received 15 seconds of stereo PCM at 48 kHz. Two warmup pairs preceded ten alternating pairs per format. Each timing covers a single encode, with forced garbage collection before timing and a digest check afterwards. Every output digest matched.

| Encoding | Median thread CPU ms/file | Median wall ms/file |
| --- | ---: | ---: |
| Signed 16-bit | 21.9645 → 3.8570 | 37.574 → 7.819 |
| Float 32-bit | 1.9995 → 1.2630 | 2.764 → 1.443 |

### Arrangement and document operations

The arrangement test used 11 alternating timed batches after warmup. Rows show median µs per call. Normalization and validation each processed eight sorted lanes. Placement inserted one region in a single lane. Small-lane normalization and placement cost more on the port. The direction reversed for normalization at 128 and 512 regions per lane.

| Regions per lane | Normalize µs | Place µs | Validate µs | Calls per batch, normalize / place / validate |
| ---: | ---: | ---: | ---: | ---: |
| 4 | 5.12 → 10.03 | 0.47 → 0.78 | 0.04 → 0.99 | 60 / 6,250 / 750 |
| 16 | 33.45 → 40.82 | 0.68 → 0.99 | 0.10 → 0.93 | 15 / 1,562 / 187 |
| 128 | 1,087.19 → 112.89 | 2.19 → 2.84 | 0.66 → 1.57 | 3 / 195 / 23 |
| 512 | 16,740.92 → 302.33 | 7.56 → 9.86 | 2.85 → 4.54 | 3 / 100 / 15 |

In the same trial, normalizing 32 automation lanes with 256 points each took **338.65 → 170.75 µs** per call, 30 calls per batch. Metadata normalization took **0.52 → 4.06 µs** per call, 500 calls per batch.

The later context-import trial rotated the reference, an earlier port and the optimized port across three fresh processes. Each process discarded seven warmup batches and measured 27. The table compares the reference to the optimized port using the median of three process medians. At 500 notes the three Rust readings were 228.584, 242.083 and 225.625 µs. Their spread exceeds the observed difference between implementations.

| Context input | Calls per batch | Median µs/call |
| --- | ---: | ---: |
| Brief without notes | 75 | 1.989 → 6.215 |
| 8 notes | 75 | 6.093 → 10.253 |
| 64 notes | 9 | 31.685 → 35.519 |
| 500 notes | 1 | 236.500 → 228.584 |
| 512 notes | 1 | 234.541 → 212.708 |
| 2,000 notes | 1 | 939.458 → 753.875 |
| 500 mixed long and invalid notes | 2 | 210.750 → 210.292 |

The project trial used an empty eight-track project and a 64-track project with eight populated slots per track sharing a 128-note clip. The table shows the last of three development runs, with five warmup batches and 25 alternating timed batches. The median and p95 refer to batch averages. Concurrent work made this run particularly noisy. For example, 64-track serialization had median times of 8,995.125 → 9,146.750 µs in the preceding run. Its direction changed in the last run.

| Operation | Calls per batch | Median µs/call | p95 µs/call |
| --- | ---: | ---: | ---: |
| Validate eight tracks | 300 | 0.588 → 1.686 | 5.711 → 5.368 |
| Normalize eight tracks | 300 | 17.976 → 27.270 | 392.287 → 379.114 |
| Serialize eight tracks | 300 | 23.093 → 8.032 | 205.194 → 44.889 |
| Normalize eight outputs | 1,200 | 0.655 → 0.080 | 21.200 → 0.671 |
| Validate 64 tracks | 5 | 97.475 → 108.158 | 133.033 → 9,172.217 |
| Normalize 64 tracks | 5 | 1,266.025 → 212.992 | 6,837.958 → 3,801.642 |
| Serialize 64 tracks | 1 | 55,632.833 → 39,805.834 | 148,784.042 → 193,929.708 |
| Normalize 64 outputs | 20 | 6.046 → 0.931 | 13.767 → 2.990 |
| Normalize a chain of 64 groups | 150 | 226.547 → 6.344 | 883.837 → 450.193 |
| Record a note in a 128-note clip | 300 | 3.412 → 3.516 | 143.046 → 26.604 |

### Edit history and permissions

The Studio fixture mocked delivery and timers. It alternated which implementation ran first across four pairs. Each arm used 15 warmup batches and 75 timed batches. The table reports the median of the four batch-average percentiles for each implementation. With 75 batches the p99 is the slowest batch of each run.

The permission and rollback cases used 64 tracks sharing a bank of 200 notes. The scene case used 64 rows. Reusing the same arrays and creating new ones produced different costs. Fresh arrays with two consumers had a lower median on Rust, yet a higher p99.

| Operation | Calls per batch | p50 µs/call | p95 µs/call | p99 µs/call |
| --- | ---: | ---: | ---: | ---: |
| Return the same project | 400 | 0.040 → 0.039 | 0.128 → 0.070 | 0.183 → 0.099 |
| Coalesce a change | 120 | 1.045 → 1.185 | 2.046 → 1.910 | 8.169 → 6.808 |
| Name a change | 120 | 0.592 → 0.793 | 0.864 → 1.202 | 1.781 → 2.481 |
| Undo and redo | 70 | 1.265 → 1.240 | 2.721 → 3.711 | 4.908 → 6.109 |
| Update and read 200 history rows | 35 | 2.290 → 2.867 | 4.584 → 6.873 | 5.870 → 10.822 |
| Check ASSIST permission | 2 | 1,310.469 → 7.781 | 1,463.979 → 12.563 | 1,588.010 → 18.625 |
| Roll back while preserving a later edit | 1 | 2,832.562 → 4.375 | 3,741.730 → 8.896 | 4,953.229 → 12.980 |
| Reconcile unchanged track IDs | 200 | 2.054 → 0.446 | 2.781 → 0.501 | 6.664 → 0.576 |
| Reread a track move | 120 | 1.861 → 0.097 | 2.324 → 0.149 | 3.186 → 0.238 |
| Reread a scene move | 150 | 0.883 → 0.079 | 0.940 → 0.107 | 1.036 → 0.133 |
| Fresh track arrays, one reader | 100 | 1.843 → 2.642 | 2.088 → 3.306 | 3.323 → 12.822 |
| Fresh scene arrays, one reader | 100 | 0.906 → 2.649 | 1.079 → 3.150 | 1.435 → 9.385 |
| Fresh track arrays, two readers | 80 | 4.765 → 3.694 | 5.607 → 4.312 | 7.130 → 11.472 |
