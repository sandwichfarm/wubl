# Web and desktop audio measurements

## Live playback at up to 128 modules

[The current playback study](../performance/109/README.md) compares the 64-track builds of Studio and the packaged Mac app with [main at 9442e80](https://github.com/sandwichfarm/wubl/commit/9442e803b1b7b071d1c3c1cadf700a9481d9b35e). It includes a separate 32-track layout for comparison with the earlier placement study. It reports startup misses separately from sustained playback and checks the actual render horizon, every module, delivered samples and callback budgets.

The current harness mutes Chromium and uses a paced, simulated 128-frame stereo output on desktop. It runs the packaged Rust mixer without opening an output device. These trials measure the path to the mix and cannot establish physical speaker latency or CoreAudio reliability. The original CoreAudio study below used different builds and a physical device.

Follow the [matched build instructions](../../tests/bench/sweep/README.md#set-up), including the cumulative callback counter patch on the baseline. For the packaged note, dense song and export comparison, use a fresh output directory and run

```sh
export WUBL_TEST_CLOCK=1 WUBL_BENCH_HARDWARE=0
WUBL_BENCH_BASELINE_DIR="$BASELINE_PACKAGE" WUBL_BENCH_FEATURE_DIR="$FEATURE_PACKAGE" \
  DIST="$b" TRIALS=3 pnpm desktop:bench "$a" test-results/sweep/desktop
```

See `desktop-benchmark-summary.json` in the output directory and inspect the six individual trial files for misses, note timings and WAV hashes. Development builds, simulated drivers and physical device measurements belong in separate comparisons.

### Matched 16-module runs

Three paired trials at normal speed measured 20 seconds of steady playback each, with a 40 ms lock. Each pair used the same late-song section, released dependencies, app settings and Rust build profile. The baseline includes the [cumulative timing counters](../../tests/bench/sweep/native-counters-9442e80.patch). The [six observations](../performance/109/runs/desktop.jsonl) include the five-second startup interval and drain checks. The [summary](../performance/109/runs/desktop-summary.json) uses the median of three trial results.

| Measurement | 9442e80 | Candidate |
|---|---:|---:|
| Clean from the first scheduled block | 3/3 | 3/3 |
| Module replies received / expected, all trials | 90,128 / 90,128 | 90,096 / 90,096 |
| XRUNs / affected seconds / late blocks | 0 / 0 / 0 | 0 / 0 / 0 |
| Block reply p50 / p95 / p99, ms | 1.60 / 1.90 / 2.40 | 1.40 / 1.60 / 2.20 |
| Deadline margin p5, ms | 42.67 | 42.67 |
| Process CPU, percent of one core | 45.15 | 39.52 |
| Summed process RSS, MiB | 922.1 | 910.9 |
| Callback interval maxima p99, µs | 63 | 45 |
| Median note to mixer tap, ms | 49.23 | 49.43 |
| Live notes detected | 24/24 | 24/24 |

The median paired CPU change was −13.1%. The table shows medians across the three trials on each build. Every one of the 48 strikes reached the mixer 2,560 frames after its latest reported clock. Subtracting the age of that clock when each key was pressed gives the estimated note time. Pooling strikes instead of taking the median of each run gives 48.03 → 50.48 ms. The median clock age changed by the same amount, from 5.30 to 2.85 ms. This fixed-lock test shows no change to the scheduling delay in frames.

Every run used the same 128-frame simulated callback. The callback column describes sampled interval maxima. Cumulative over-budget counts stayed at zero during the measured playback. The slight difference in block totals comes from the actual elapsed intervals. All twelve 6,329,848-byte WAVs had SHA-256 `40174f524ad4e5844997fba872e9a626e65d0e1fd44f5221258533a91b1bb2ce`.

A separate intentional 100 ms renderer stall still starved the mixer. Under the 40 ms lock the median rose from 152 to 168 starved track quanta. For 50 ms stalls the median fell from 32 to 13. With adaptive buffering the 100 ms stall produced a median of 160 on both versions, and the horizon observed half a second later was 150 → 50 ms. These fault trials ran after the capacity measurements. A [follow-up test](../performance/109/live.md#desktop-stall-timing) varied the clock phase over six matched pairs. Across 72 locked 100 ms interruptions per build the median was 168 on both, with p95 of 176.

### Integrated build

The [later comparison](../performance/109/live.md#integrated-build-at-16-modules) repeated three matched pairs at 16 modules on the same host. Both builds passed all six desktop playback windows. The integrated version reduced process CPU in each pair, with a median reduction of 14.6%. Reply p99 fell from 2.2 to 1.9 ms. The callback interval maximum p99 fell from 49 to 35 µs. Every note still reached the mixer 2,560 frames after the most recent clock update. The 12 WAVs had the same digest as the earlier runs.

The [five-minute 64-module check](../performance/109/editing.md#five-minutes-at-64-modules) alternated editors, used live and track sidechains and crossed an arrangement loop. Mixer XRUNs fell from 810 to zero. A 5,711 µs callback on the integrated version exceeded the 2,667 µs budget, so this run failed the callback test.

## Original CoreAudio study

**The Mac desktop build kept up with the dense song and used more CPU and memory.** Both branch builds returned every planned block. The desktop's median note reached the mix an estimated 2.20 ms earlier than branch web, a difference smaller than one clock update. These measurements do not establish an audible latency advantage. The default horizon stays at 40 ms with adaptive recovery.

[Raw trial data](observations.json) · [Benchmark](../../apps/desktop/test/benchmark.mjs) · [Table generator](../../apps/desktop/test/report.mjs) · [Build guide](README.md)

### Results

| Measurement | Main web | Branch web | Desktop | Desktop − branch web |
| --- | ---: | ---: | ---: | ---: |
| Note to mix, median (ms) | 51.97 | 50.73 | 48.53 | -2.20 |
| Note to mix, p95 (ms) | 58.57 | 58.67 | 53.23 | -5.43 |
| Missed note probes out of 40 | 0 | 0 | 0 | 0 |
| Plan to final track, median (ms) | 1.40 | 1.50 | 1.50 | 0.00 |
| Plan to final track, p95 (ms) | 2.80 | 2.90 | 2.90 | 0.00 |
| Plan to final track, p99 (ms) | 3.00 | 3.20 | 4.20 | +1.00 |
| Clock margin at last reply, p5 (ms) | 48.00 | 48.00 | 42.67 | -5.33 |
| Planning interval, p99 (ms) | 12.00 | 12.00 | 12.90 | +0.90 |
| Final track payload (MiB/s) | 2.93 | 2.93 | 2.93 | 0.00 |
| Unfinished blocks, 5 runs | 0 | 0 | 0 | 0 |
| CPU (% of one core) | 32.5 | 33.1 | 70.0 | +37.0 |
| Resident memory (MiB) | 710.6 | 709.6 | 872.2 | +162.6 |
| WAV export (ms) | 1651 | 1759 | 1443 | -316 |

- **Playback.** All 16 modules streamed on all 15 trials. Each trial scheduled 1,024 note events and finished 1,875–1,880 eight-track blocks. Both branch builds reported zero missing track quanta over five 20-second passages apiece. Main also reported zero, but its startup suppression can hide misses. See the separate diagnostic below.
- **Native engine.** Across 9,384 CoreAudio callbacks during measured playback, Rust reported no late PCM blocks or queue drops. The mixer reports its maximum work time every 1,024 frames. We sampled that value about every 50 ms. The median run's p95 was 47 µs and the largest sampled value was 53 µs, against a 10,667 µs buffer. This samples a subset of callback windows and excludes time spent waiting for the OS to schedule the callback.
- **Resource cost.** Desktop consumed about 2.1× the CPU and 162.6 MiB more resident memory than branch web. Desktop p99 plan-to-reply time was 1 ms longer. The native process, bridge, different Chromium builds and different window modes all contribute to this comparison. It cannot isolate the cost of Rust.
- **Export.** All 30 exports of the same starter scene matched at 6,329,848 bytes, SHA-256 `7831db4f968279792b353e7ee957116c2b59b06d80e532ff0029356e0b008b2d`. Offline rendering uses the shared studio code. This checks project and export parity. Live sample placement is checked separately with [Rust impulse tests](../../apps/desktop/audio/src/mixer.rs) and a [pipe round trip](../../apps/desktop/test/host.test.cjs).

### When the renderer stalls

These are median counts of missing 128-frame **track quanta** across five runs. Eight tracks missing the same 128 frames count eight times. A counter cannot tell us how much of a dropout a listener heard. Recovery can deliberately skip ahead and suppress further counts while the queues refill.

| Horizon and workload | Main corrected | Branch web | Desktop | Desktop − branch web |
| --- | ---: | ---: | ---: | ---: |
| 40 ms, 25 ms stall | 0 | 0 | 0 | 0 |
| 40 ms, 50 ms stall | 20 | 16 | 24 | +8 |
| 40 ms, 100 ms stall | 204 | 208 | 160 | -48 |
| 20 ms, steady | 0 | 0 | 0 | 0 |
| 10 ms, steady | 0 | 0 | 0 | 0 |
| Adaptive, 100 ms stall | 222 | 246 | 160 | -86 |

For example, the locked 100 ms stall cost desktop 160 track quanta. That is equivalent to 53.3 ms of missing coverage averaged over eight tracks, compared with 69.3 ms on branch web. The 50 ms stall went the other way. Both engines depend on the renderer to supply new music. The Rust clock continues through a stall, but cannot synthesize a missing napplet response.

Each trial injected one busy task per stall length after a 350 ms settling interval, then allowed 500 ms for recovery. The 20 and 10 ms settings each ran for two seconds without injection. All five runs on each build passed those short steady checks, which provide too little evidence to recommend a lower default. The final adaptive stall left web at 150 ms and desktop at 70 ms in all trials.

**Baseline correction.** Main [extends its quiet window](https://github.com/sandwichfarm/wubl/blob/53b41204ab3329ebda2b3b874fe0b6cbe3c64fff/packages/worklet/src/mixer.ts) across device loading and can leave it at the maximum safe frame. The main dense run above leaves that behavior intact. Only for the stress table, the runner sends one existing `quiet` message with `reset: true` and `until: 0` to main after loading. Both branch builds use the new [overlap handling](../../apps/studio/src/audio/quiet.ts) without a diagnostic reset.

### Method and limits

| Setting | Value |
| --- | --- |
| Machine | Apple M4 Max, arm64, macOS 15.6, Darwin 24.6.0, ordinary workstation activity |
| Main | [53b4120](https://github.com/sandwichfarm/wubl/commit/53b41204ab3329ebda2b3b874fe0b6cbe3c64fff), before the port |
| Branch | [b15b1a0](https://github.com/sandwichfarm/wubl/commit/b15b1a0d9f2dc6838143f073c4307dc1ec6d4f56) runtime, Node 26.14.0, Rust 1.99.1 release build |
| Web | Headless Playwright Chromium 159.0.8154.6, AudioWorklet, 128-frame quanta |
| Desktop | Packaged Electron 45.7.0, Chromium 156.0.8078.129, hidden window, CoreAudio stereo at 48 kHz, observed 512-frame buffers |
| Shared | 1440 × 900, 48 kHz project, 512-frame render blocks, 40 ms locked horizon except during the sweep |

Five rounds used a new process and disposable profile per target. Even-numbered rounds starting at zero ran main, branch web, desktop. Odd rounds reversed the order. The runner checked matching branch studio entry hashes and backend identity. The archive test also compared the complete extracted studio tree. The benchmark excludes the simulated CI clock.

**Dense playback** starts at LIFT 2 in “late tram home”, tick `56 × 3840`, with master at −30 dB. Warm up for five seconds, seek again and sample for 20 seconds. Plan to final track spans entry to `Scheduler.next` through the last of eight final PCM submissions for the same timestamp. It excludes consumption by the mixer and the device. Margin is the block timestamp minus the last clock received at that submission. Planning interval measures the spacing between successive planner calls. Payload counts stereo float PCM at the final track boundary before serialization.

**Note to mix** uses eight isolated hi-hat strikes per run, MIDI note 42 on the starter kit at −18 dB master. The first mixed sample above 0.001 in either channel after 4,096 quiet frames marks onset. A probe worklet observes the web mix. Rust observes its own mix. The estimate in milliseconds is `(onsetFrame − lastClockFrame) / 48 − ageOfClockAtNoteOnMs`. The clock update interval is about 10.67 ms and message delivery adds variable delay. The test begins at the studio note call and ends before output buffering. Hardware keys, microphone, external MIDI, speakers and physical loopback were not measured. Linux and Windows need their own hardware tests.

**Aggregation.** Note and export rows pool 40 strikes and 10 renders per build. Other quantiles use the median of five per-run quantiles. All quantiles use nearest rank. Unfinished blocks and misses are totals. Deltas are computed before rounding. CPU uses the change in cumulative process-tree CPU time over the dense interval, where 100% is one logical core. Memory sums resident sizes at the end and can double-count shared pages. Both are sampled with macOS `ps` and omitted on other hosts.

### Regenerate the historical tables

Regenerate both tables from the committed observations without starting audio.

```sh
node apps/desktop/test/report.mjs docs/native/observations.json test-results/recheck
```

The [original runner](https://github.com/sandwichfarm/wubl/blob/b15b1a0d9f2dc6838143f073c4307dc1ec6d4f56/apps/desktop/test/benchmark.mjs) used a hardware output device. Today's runner uses the simulated driver described above. The [screenshots](README.md#verification) come from independent smoke runs involving project changes and live device mounting.
