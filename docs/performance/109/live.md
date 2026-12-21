# Live onset and renderer stalls

These trials use the [same two application builds](method.md) as the dense sweep. Main is on the left of each arrow. Each group has three matched trials, with both builds running on the same host. The extra desktop trials repeat the original comparison because the first 100 ms stall test showed more missing audio on the candidate.

## Manual 40 ms lock

The test starts the 16-module song at LIFT 2. After five seconds of startup, it measures 20 seconds of steady playback. Each trial also measures eight strikes at a track tap and two WAV exports. Timing and memory figures below are medians of the per-trial values. Process CPU is a percentage of one core. RSS can include shared pages multiple times.

| Host | Clean from Play | CPU % | RSS MiB | Reply p50 ms | p95 ms | p99 ms | Margin p5 ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Headless shell | 3/3 → 3/3 | 26.52 → 23.10 | 782.9 → 773.0 | 1.70 → 1.40 | 2.00 → 1.70 | 2.50 → 2.20 | 34.67 → 37.33 |
| Full Chromium | 3/3 → 3/3 | 34.11 → 29.46 | 1281.2 → 1267.2 | 1.50 → 1.30 | 1.80 → 1.50 | 2.30 → 1.90 | 34.67 → 42.67 |
| Desktop | 3/3 → 3/3 | 45.15 → 39.52 | 922.1 → 910.9 | 1.60 → 1.40 | 1.90 → 1.60 | 2.40 → 2.20 | 42.67 → 42.67 |
| Desktop repeat | 3/3 → 3/3 | 45.51 → 39.88 | 929.4 → 915.4 | 1.60 → 1.40 | 1.90 → 1.60 | 2.40 → 2.10 | 42.67 → 42.67 |

| Host | Timer p95 ms | Onset ms | Onset offset in frames |
|---|---:|---:|---:|
| Headless shell | 2.3 → 2.3 | 47.12 → 48.98 | 2432–2688 → 2560 |
| Full Chromium | 1.6 → 1.6 | 46.77 → 51.37 | 2432–2816 → 2688–2816 |
| Desktop | 1.4 → 1.4 | 49.23 → 49.43 | 2560 → 2560 |
| Desktop repeat | 1.3 → 1.4 | 49.98 → 48.23 | 2560 → 2560 |

The timer probe measures the delay of a page callback. Onset is the median of each trial's median note-to-mix time. The offset is measured from the latest audio clock. It varies with the point in the worklet's 512-frame cycle at which the studio starts. The key press can also arrive a few milliseconds after that clock. This is a measurement at the mixer, before speaker output.

| Host | Expected replies | XRUNs | Affected seconds | Missing replies | Late module replies | Late PCM | Skipped blocks |
|---|---:|---:|---:|---:|---:|---:|---:|
| Headless shell | 90096 → 90080 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| Full Chromium | 90112 → 90048 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| Desktop | 90128 → 90096 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| Desktop repeat | 90080 → 90096 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |

The [24 complete records](runs/live-locked.jsonl.gz) account for 45,046 scheduled blocks across 16 modules, 720,736 module replies and 192 note onsets. Both builds kept all 16 modules streaming. None of the candidate's quality samples indicated a reduction. The baseline has fixed quality. All 48 offline exports were 6,329,848 bytes with SHA-256 `40174f524ad4e5844997fba872e9a626e65d0e1fd44f5221258533a91b1bb2ce`.

Median paired CPU changed by −12.9% in headless Chromium, −14.3% in full Chromium, −13.1% on desktop and −12.0% on the repeat. Reply p99 improved in all four groups. With the same 40 ms lock the browser recorded slower strike medians by 1.86 and 4.60 ms. The two desktop comparisons went in opposite directions (+0.20 and −1.75 ms). These trials establish a CPU saving for this song with clean playback. They give no evidence of a consistent reduction in live latency at a fixed horizon.

### Integrated build at 16 modules

Three more matched pairs per host used [the integrated build](https://github.com/sandwichfarm/wubl/commit/d757f355ec3651b5fc895b8c4651c9a24146c951) and [main](https://github.com/sandwichfarm/wubl/commit/9442e803b1b7b071d1c3c1cadf700a9481d9b35e). The [18 observations](runs/fixed-integrated.jsonl.gz) cover the same five-second startup, 20-second steady window and manual 40 ms lock. Every trial passed the startup, steady and drain checks. All 540,736 expected steady processor replies arrived. There were no XRUNs, late blocks, skipped plans or quality reductions. All 36 offline WAVs matched.

| Host | Process CPU | Paired CPU change | Process RSS MiB | Timer p95 ms |
| --- | ---: | ---: | ---: | ---: |
| Headless shell | 24.23 → 20.30% | −16.8% | 780.5 → 766.8 | 2.2 → 2.3 |
| Chromium | 31.44 → 26.85% | −14.1% | 1,278.1 → 1,271.9 | 2.3 → 2.3 |
| Packaged desktop | 41.03 → 34.85% | −14.6% | 929.5 → 903.0 | 1.8 → 1.8 |

| Host | Reply p50 ms | p95 ms | p99 ms | Margin p5 ms | Onset ms | Offset in frames |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Headless shell | 1.6 → 1.2 | 1.9 → 1.5 | 2.5 → 2.0 | 37.33 → 42.67 | 48.48 → 52.52 | 2,432–2,816 → 2,688–2,816 |
| Chromium | 1.4 → 1.2 | 1.7 → 1.4 | 2.2 → 1.7 | 42.67 → 40.00 | 53.72 → 50.55 | 2,432–2,816 → 2,432–2,816 |
| Packaged desktop | 1.5 → 1.2 | 1.7 → 1.4 | 2.2 → 1.9 | 42.67 → 42.67 | 47.28 → 47.63 | 2,560 → 2,560 |

The paired change is the median of the three percentage changes. The other timings are medians of the per-trial values. All nine CPU pairs favored the integrated build. Faster delivery did not consistently move the note earlier under a lock. In the headless shell, the measured onset increased by 4.04 ms as the phase of the worklet at launch varied. On desktop all 48 strikes reached the same offset. The median p99 of native callback interval maxima fell from 49 to 35 µs.

### Reproduction

Follow [the build guide](../../../tests/bench/sweep/README.md#set-up). Run one command at a time with the candidate checkout. The first web test uses Playwright's headless shell. The second runs the full Chromium binary without a visible window.

```sh
export WUBL_TEST_CLOCK=1 WUBL_BENCH_HARDWARE=0
export WUBL_BENCH_BASELINE_DIR="$BASELINE_PACKAGE" WUBL_BENCH_FEATURE_DIR="$FEATURE_PACKAGE"
unset CHANNEL TARGET MODES WUBL_SINK_WORKER WUBL_RUNTIME_WORKER
MODES=baseline,web DIST="$b" TRIALS=3 pnpm desktop:bench "$a" test-results/sweep/notes-shell
CHANNEL=chromium MODES=baseline,web DIST="$b" TRIALS=3 pnpm desktop:bench "$a" test-results/sweep/notes-full
DIST="$b" TRIALS=3 pnpm desktop:bench "$a" test-results/sweep/notes-desktop
DIST="$b" TRIALS=3 pnpm desktop:bench "$a" test-results/sweep/notes-repeat
```

## Adaptive playback at 16 and 32 modules

All [36 runs](runs/adaptive.jsonl.gz) were clean from Play through drain. Three trials per build and host used the dense arrangement at normal speed and a 22-second observation after startup. All 1,786,240 expected replies arrived. Every track produced signal. Automatic quality changes were off. These runs used the original comparison builds in the [test method](method.md).

At 16 modules the governor reduced the horizon from 40 to 20 ms on every host in all nine candidate trials. This left a smaller deadline margin, shown below. The displayed lead estimate fell by 20 ms. Separate note probes measure time to the mixer. Neither figure measures speaker latency.

| Host | Modules | Process CPU % | Reply p99 ms | Margin p5 ms | Final H ms | Highest H ms |
|---|---:|---:|---:|---:|---:|---:|
| Headless | 16 | 25.77 → 24.05 | 2.5 → 2.2 | 40.0 → 18.7 | 40 → 20 | 40 → 40 |
| Chromium | 16 | 32.26 → 29.54 | 2.2 → 1.9 | 40.0 → 18.7 | 40 → 20 | 40 → 40 |
| Desktop | 16 | 45.24 → 38.87 | 2.5 → 2.1 | 42.7 → 21.3 | 40 → 20 | 40 → 40 |
| Headless | 32 | 45.92 → 39.83 | 4.4 → 3.8 | 40.0 → 34.7 | 40 → 40 | 40 → 40 |
| Chromium | 32 | 57.98 → 50.23 | 3.9 → 3.2 | 40.0 → 24.0 | 40 → 20 | 40 → 40 |
| Desktop | 32 | 81.52 → 66.11 | 3.8 → 3.4 | 42.7 → 42.7 | 40 → 40 | 40 → 50 |

Values are medians, except the highest horizon across all three trials. One full core is 100%. The desktop governor temporarily raised the horizon to 50 ms in two 32-module trials. Those runs cannot support a claim of clean playback at a 40 ms ceiling. At 32 modules the candidate finished at 40, 20 and 40 ms in the headless shell, 30, 20 and 20 ms in Chromium and 40, 40 and 30 ms on desktop.

## Live notes through Poly and Saturate

The [two-module test](../../../tests/bench/sweep/sink.mjs) opens a different project, starts playback and sends 12 live notes per trial through Poly and Saturate. A tap after the effect locates the first signal. The browser uses its audio clock. Desktop interpolates from the last native mixer report, accounting for the reported buffer. Timing includes scheduling, in-app transport and processing. It excludes physical input, speakers and acoustic propagation.

The tables pool 36 notes per cell from three matched trials on the same host. Main precedes the arrow and [4079d8d](https://github.com/sandwichfarm/wubl/commit/4079d8de872c28fd04eec972f9963274429536a6) follows it. The browser output column uses `getOutputTimestamp()` to estimate presentation on the muted output. It includes a further delay of roughly 50 ms on this system. The desktop driver was simulated. The locked results vary by a few milliseconds in either direction.

### After 14 seconds

| Host | Horizon | Median to mixer, ms | p95 to mixer, ms | Median to web output, ms |
|---|---|---:|---:|---:|
| Headless | Locked 40 | 51.1 → 52.5 | 56.5 → 59.1 | 100.7 → 101.9 |
| Headless | Adaptive | 51.1 → 35.1 | 59.1 → 53.8 | 101.2 → 83.8 |
| Chromium | Locked 40 | 52.5 → 49.8 | 59.1 → 56.5 | 103.2 → 100.1 |
| Chromium | Adaptive | 51.1 → 33.8 | 56.5 → 53.8 | 101.8 → 84.3 |
| Desktop | Locked 40 | 51.6 → 51.4 | 56.4 → 56.3 | — |
| Desktop | Adaptive | 51.0 → 52.5 | 56.5 → 56.3 | — |

In each browser, two of the three adaptive trials reached 20 ms before the first note. The other stayed at 40 ms. Desktop stayed at 40 ms in all three trials. The [36 recordings](runs/onset.jsonl.gz) had no XRUNs or lost blocks. All 29,010 module replies arrived. All first-note PCM checks and 72 offline WAVs matched. See the [reproduction commands](method.md#matched-editor-and-onset-trials) and [project replacement test](#changing-songs-while-stopped) for a later fix to the recovery delay.

### After 45 seconds

| Host | Horizon | Median to mixer, ms | p95 to mixer, ms | Median to web output, ms |
|---|---|---:|---:|---:|
| Headless | Locked 40 | 51.1 → 53.8 | 56.5 → 56.5 | 100.9 → 102.6 |
| Headless | Adaptive | 53.8 → 29.8 | 59.1 → 35.1 | 102.4 → 81.9 |
| Chromium | Locked 40 | 53.8 → 51.1 | 59.1 → 59.1 | 102.3 → 101.7 |
| Chromium | Adaptive | 52.5 → 35.1 | 59.1 → 37.8 | 102.0 → 84.6 |
| Desktop | Locked 40 | 50.5 → 51.9 | 56.4 → 56.4 | — |
| Desktop | Adaptive | 51.4 → 29.5 | 55.8 → 34.8 | — |

The candidate reached 20 ms for every note in all nine adaptive trials. Main stayed at 40 ms. Both builds held 40 ms for every locked note. This identifies the lower render horizon as the source of the latency improvement. With the lock in place there was no consistent reduction.

The [45-second series](runs/onset-long.jsonl.gz) retains an initial desktop baseline failure during setup and its unpaired counterpart. Desktop adaptive trials 2, 3 and 4 form three complete pairs. All other cells use trials 1, 2 and 3. Across the 36 matched recordings, 432 live notes produced the expected signal. All 28,918 module replies arrived without XRUNs, skips, late blocks or loss. The first-note stereo samples and all 72 offline renders matched. Repeat the [live note test](method.md#matched-editor-and-onset-trials) with `WARMUP_MS=45000` and a fresh output file.

## Interrupting the renderer

These are deliberate interruptions in separate playback periods. Counts are median starved track quanta after one pause in each trial. The first three columns keep the manual 40 ms lock. The adaptive test reports its horizon after 500 ms of recovery. The recovery path can skip work after a long interruption. These numbers characterize a failure and cannot establish clean capacity.

| Host | 25 ms pause | 50 ms pause | 100 ms pause | Adaptive 100 ms pause | Adaptive H ms |
|---|---:|---:|---:|---:|---:|
| Headless shell | 0 → 0 | 36 → 16 | 220 → 205 | 266 → 164 | 150 → 60 |
| Full Chromium | 0 → 0 | 41 → 10 | 206 → 169 | 201 → 180 | 150 → 50 |
| Desktop | 0 → 0 | 32 → 13 | 152 → 168 | 160 → 160 | 150 → 50 |
| Desktop repeat | 0 → 0 | 22 → 19 | 160 → 168 | 160 → 160 | 150 → 50 |

### Desktop stall timing

The higher count after the first locked 100 ms pause led to a [separate phase test](../../../tests/bench/sweep/README.md#separate-renderer-stalls-from-normal-playback) with the same 16-module song. Six process pairs received 24 interruptions per process at a fixed 40 ms horizon. The harness varied the delay from the latest audio clock before blocking the renderer and waited 500 ms for recovery. Each row contains 18 interruptions per build. Clock age is the median observed delay. It can differ from the requested offset when the renderer has work queued.

| Pause ms | Requested offset ms | Clock age ms | Median XRUNs | p95 XRUNs | Median late PCM at helper |
|---:|---:|---:|---:|---:|---:|
| 50 | 0 | 0.1 → 0.1 | 38.0 → 34.5 | 44 → 41 | 14.0 → 11.5 |
| 50 | 3 | 3.9 → 3.6 | 11.0 → 10.0 | 16 → 15 | 8.0 → 8.0 |
| 50 | 6 | 6.9 → 7.0 | 21.5 → 21.0 | 31 → 25 | 8.0 → 8.0 |
| 50 | 9 | 9.7 → 9.8 | 35.0 → 31.5 | 39 → 37 | 14.0 → 10.0 |
| 100 | 0 | 0.1 → 0.1 | 176.0 → 176.0 | 184 → 184 | 16.0 → 16.0 |
| 100 | 3 | 3.9 → 3.6 | 152.0 → 152.0 | 160 → 160 | 8.0 → 8.0 |
| 100 | 6 | 7.2 → 7.0 | 168.0 → 160.0 | 168 → 168 | 8.0 → 8.0 |
| 100 | 9 | 9.8 → 9.7 | 176.0 → 176.0 | 176 → 176 | 8.0 → 8.0 |

Across the 72 long pauses per build, the median was **168 → 168 XRUNs**, with p95 of 176 on both. The 152 and 168 readings in the first comparison lie within the observed variation across clock phases. For 50 ms pauses the median fell from 31 to 25.5. The helper received 761 → 686 late blocks after 50 ms pauses and 744 → 752 after 100 ms pauses.

The [twelve records](runs/stalls.jsonl.gz) show the same 2,560-frame target lead and 16 streaming devices at every interruption. Across the entire test, including recovery, the scheduler skipped 465 → 462 blocks. The renderer counted 1,694 → 1,682 late PCM replies. All 119,216 → 119,232 requested module replies arrived once. There were no native callback overruns. Each build issued 72 quiet commands during recovery, with no masked clock observations. These forced failures are excluded from the clean-playback comparisons.

## Changing songs while stopped

A stopped studio still asks the processors for audio so you can audition a note. Opening another song can close those processors with a block outstanding. The old governor then waited for replies that could never arrive. After 1.5 seconds it flagged a stall and delayed the next attempt to shorten the horizon by 30 seconds.

The [replacement probe](../../../tests/bench/sweep/README.md#change-projects-with-a-block-outstanding) switches projects immediately after dispatch. Every trial began with one unfinished measurement. It then played the same new project for 14 seconds before measuring 12 note onsets at the mixer. These are three paired trials per host with adaptive buffering. The table pools the 36 strikes per build on each host. Times exclude hardware input and output.

| Host | Median onset ms | p95 ms | Horizon at each strike ms | Trials reporting a stall |
|---|---:|---:|---:|---:|
| Headless shell | 51.14 → 32.46 | 56.46 → 37.79 | 40 → 20 | 3 → 0 |
| Full Chromium | 48.46 → 32.46 | 56.46 → 40.46 | 40 → 20 | 3 → 0 |
| Desktop | 51.81 → 29.98 | 56.46 → 35.02 | 40 → 20 | 3 → 0 |

All [18 runs](runs/replacement.jsonl.gz) completed, with 14,260 expected module replies received, zero playback XRUNs and identical PCM probes. All 36 offline exports matched. [Before](https://github.com/sandwichfarm/wubl/commit/931c6533c14c8ea1384d82e081ce78d1aae08fe9), all nine runs reached the full 30-second cooldown. [After](https://github.com/sandwichfarm/wubl/commit/e4dc2241ed51cace1ab29a9feb90987359aa524a), each run retired one obsolete measurement and none entered cooldown. The change allows the existing recovery policy to shorten the lead when there is headroom. It leaves manual locks and real missed-deadline counters intact.

## Moving tracks during a render

The [track swap fixture](../../../tests/bench/sweep/swap.mjs) swaps two tracks after submitting both instruments for the same block. In three swaps per host, the original router passed both replies to the other job on every swap. The XRUN count stayed at zero. This demonstrates why a clean counter alone cannot establish correct routing.

Across the [two repeated comparisons](runs/live-moves.jsonl.gz), each strategy had nine swaps with all 16 devices still streaming. Cancelling both requests on a move avoided the misroutes but caused 48 XRUNs. Keeping the original mixer slots for work already submitted and moving request ownership with the tracks delivered all 18 replies to the intended jobs. There were zero new cancellations, skipped plans, lost blocks or XRUNs on that build. Both tracks produced sound and delivered at least 70 further replies per swap. The optimization applies to unambiguous permutations of the same tracks. An actual device change still retires stale work.
