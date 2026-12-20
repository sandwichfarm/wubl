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

## Interrupting the renderer

These are deliberate interruptions in separate playback periods. Counts are median starved track quanta after one pause in each trial. The first three columns keep the manual 40 ms lock. The adaptive test reports its horizon after 500 ms of recovery. The recovery path can skip work after a long interruption. These numbers characterize a failure and cannot establish clean capacity.

| Host | 25 ms pause | 50 ms pause | 100 ms pause | Adaptive 100 ms pause | Adaptive H ms |
|---|---:|---:|---:|---:|---:|
| Headless shell | 0 → 0 | 36 → 16 | 220 → 205 | 266 → 164 | 150 → 60 |
| Full Chromium | 0 → 0 | 41 → 10 | 206 → 169 | 201 → 180 | 150 → 50 |
| Desktop | 0 → 0 | 32 → 13 | 152 → 168 | 160 → 160 | 150 → 50 |
| Desktop repeat | 0 → 0 | 22 → 19 | 160 → 168 | 160 → 160 | 150 → 50 |
