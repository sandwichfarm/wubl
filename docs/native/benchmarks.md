# Web and desktop audio measurements

**The Mac desktop build kept up with the dense song and used more CPU and memory.** Both branch builds returned every planned block. The desktop's median note reached the mix an estimated 2.20 ms earlier than branch web, a difference smaller than one clock update. These measurements do not establish an audible latency advantage. The default horizon stays at 40 ms with adaptive recovery.

[Raw trial data](observations.json) · [Benchmark](../../apps/desktop/test/benchmark.mjs) · [Table generator](../../apps/desktop/test/report.mjs) · [Build guide](README.md)

## Results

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

## When the renderer stalls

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

## Method and limits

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

## Reproduce

Regenerate both tables from the committed observations without starting audio.

```sh
node apps/desktop/test/report.mjs docs/native/observations.json test-results/recheck
```

For fresh measurements, use the [host prerequisites](README.md). The desktop trial plays audio. Start from the root of this branch.

```sh
git worktree add --detach ../wubl-benchmark-base 53b41204ab3329ebda2b3b874fe0b6cbe3c64fff
pnpm --dir ../wubl-benchmark-base install --frozen-lockfile
pnpm --dir ../wubl-benchmark-base build
pnpm install --frozen-lockfile
pnpm desktop:build
pnpm exec playwright install chromium
pnpm desktop:bench ../wubl-benchmark-base/apps/studio/dist test-results/comparison
node apps/desktop/test/report.mjs test-results/comparison test-results/report
```

The runner resumes matching trials. Choose a new output directory for a fresh comparison. A different build, desktop driver, buffer, display environment or machine can change these numbers. The [screenshots](README.md#verification) come from independent smoke runs involving project changes and live device mounting. Their instantaneous meters and counters are independent of the steady playback measurements.
