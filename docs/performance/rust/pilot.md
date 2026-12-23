# Fixed 40 ms playback at 16 and 64 modules

This pilot predates the FLOW migration. Both applications still used INC. The [guest buffer comparison](guest-buffers.md) measures FLOW on both hosts.

All 24 runs completed without an audio interruption, missing reply or horizon increase. The two builds together received all 2,704,720 scheduled module replies. Each run plays for a fixed time, so one or two blocks can cross the measurement boundary.

At 64 modules, Chromium CPU was nearly unchanged. The port’s desktop CPU moved by +8.2, −3.3 and −3.3 percentage points across the three pairs. The first pair also had the greatest increase in simultaneous CPU use outside the measured process tree. These observations do not establish an overall CPU improvement. At 64 modules the port used more resident memory in all three pairs on each target. Median RSS rose 39 MiB in Chromium and 21 MiB on the desktop.

[Download the 24 observations](runs/pilot.jsonl.gz). The Chromium version was 159.0.8154.6. Desktop used Electron 45.7.0 and Chromium 156.0.8078.129.

## Method

The reference is [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21). The Rust application build is [a156c42](https://github.com/sandwichfarm/wubl/commit/a156c42). The same [comparison harness](../../../tests/bench/sweep/compare.mjs) drives both static directories and both unpacked macOS packages. Its [artifact fingerprints](../../../tests/bench/sweep/artifacts.mjs) are separate from the distribution checksum. They cover the studio tree, executable, audio helper, desktop host and a sample of the runtime. Each pair requires the same runtime version, layout hash, track count and audio driver.

The machine was an Apple M4 Max with 16 CPU cores and 48 GiB of unified memory, running macOS 15.6 (24G84) on AC. The runner launched one target at a time in fresh processes. No other build, coverage run or benchmark ran on the machine during these intervals. Other applications remained open. The detailed tables include a background CPU estimate. Small differences across three trials can reflect scheduling and changes in background load.

- Headless shell and full Chromium used muted Web Audio. Desktop used the packaged Electron app with a hidden window, disposable profile, mock keychain and a simulated native clock. No physical input or output or live MIDI controller was involved.
- Each dense session uses the same song, module payloads, track limit and 512-frame guest render size. The fixed mode locks the requested horizon to 40 ms. Adaptive playback can choose another horizon. The table shows both the number of clean trials and the subset within the 40 ms limit.
- Each trial starts playback, allows two seconds for startup, measures a fixed playing interval and drains pending messages. A start miss disqualifies the full trial even when playback subsequently settles. [Classification](../../../tests/bench/sweep/report.mjs) uses output and clock evidence as well as late or lost audio and incomplete replies. A missing observation cannot prove a clean run.
- A [qualified point](../../../tests/bench/sweep/capacity.mjs) needs at least three matched clean trials of the same duration without contradictory observations. A larger isolated pass cannot establish the capacity of an untested layout. The trials exercise the simulated clocks and transport. They provide no measurement of physical round-trip latency.

## Repeat

Follow the [setup instructions](../../../tests/bench/sweep/README.md#set-up) to build both distributions. Start in the candidate checkout and set `base` to the clean reference. The directory variables must point to already packaged applications. Use a new output file on every run.

```sh
export WUBL_TEST_CLOCK=1 WUBL_TEST_HIDDEN=1 WUBL_BENCH_HARDWARE=0
export BASELINE_PACKAGE="$base/apps/desktop/dist/bundles.noindex/wubl-darwin-arm64"
export FEATURE_PACKAGE="$PWD/apps/desktop/dist/bundles.noindex/wubl-darwin-arm64"
mkdir -p test-results/sweep
TARGETS=chromium,desktop THROTTLES=1 COUNTS=16,64 MODES=lock TRIALS=3 SECS=30 \
  node tests/bench/sweep/compare.mjs "$base/apps/studio/dist" apps/studio/dist test-results/sweep/pilot.jsonl
```

Read the archived measurements directly or substitute the new JSONL file.

```sh
input=docs/performance/rust/runs/pilot.jsonl.gz
node tests/bench/sweep/capacity.mjs --from-start --within-40 --min-seconds=30 "$input"
node tests/bench/sweep/trial-table.mjs "$input" > test-results/sweep/pilot.csv
node tests/bench/sweep/report.mjs --metrics "$input"
```

## Reading the results

Each point has 3 trials per build. The tables show **reference / Rust**. The first three results count clean trials. Timing and resource columns report the median of the individual runs unless marked as a range or maximum. Times are in milliseconds unless a column specifies another unit. The maximum horizon is the largest steady playback sample across those trials. XRUNs, scheduling and delivery figures are totals across the trials. A dash indicates missing or inapplicable telemetry.

CPU counts the measured process tree as a percentage of one core. Other CPU is simultaneous system activity. For each Δ column, three values show the Rust result minus the reference in trial order. A smaller reply time and a larger margin both help. A positive CPU delta means the port used more CPU.

## Chromium · 30 s · 1×

| Modules | From play | Steady | From play ≤40 ms | CPU % | RSS MiB | Reply p99 | Margin p05 | Max horizon |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed 16 | 3 / 3 | 3 / 3 | 3 / 3 | 28.4 / 28.3 | 1,278 / 1,254 | 1.8 / 1.9 | 48.0 / 48.0 | 40.0 / 40.0 |
| Fixed 64 | 3 / 3 | 3 / 3 | 3 / 3 | 88.0 / 88.1 | 1,608 / 1,647 | 5.7 / 5.7 | 42.7 / 48.0 | 40.0 / 40.0 |

<details><summary>Timing, memory and paired changes</summary>

| Modules | Startup to 16 ready | First plan | Reply p50 | Reply p95 | Timer p95 | Timer p99 | Frame gap p95 | Callback p99 µs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed 16 | 704 / 717 | 5.0 / 9.4 | 1.2 / 1.2 | 1.5 / 1.5 | 1.7 / 1.7 | 2.0 / 1.9 | 16.8 / 16.7 | — / — |
| Fixed 64 | 702 / 709 | 8.4 / 6.8 | 4.4 / 4.3 | 5.0 / 5.0 | 1.4 / 1.4 | 1.9 / 1.7 | 16.7 / 16.8 | — / — |

| Modules | CPU range % | RSS range MiB | Other CPU % | Reply p99 range | Margin p05 range |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fixed 16 | 28.1–29.2 / 28.1–29.6 | 1,277–1,279 / 1,252–1,255 | 268.3 / 276.5 | 1.8–1.9 / 1.8–1.9 | 42.7–48.0 / 42.7–48.0 |
| Fixed 64 | 87.7–89.4 / 87.5–90.0 | 1,605–1,626 / 1,645–1,652 | 241.6 / 240.4 | 5.7–5.7 / 5.7–5.9 | 42.7–48.0 / 42.7–48.0 |

| Modules | Δ CPU points | Δ RSS MiB | Δ Reply p99 | Δ Margin p05 | Δ Startup to 16 ready |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fixed 16 | +0.5 · +0.3 · −0.3 | −24 · −23 · −27 | +0.1 · 0.0 · 0.0 | 0.0 · +5.3 · −5.3 | −297 · +46 · +4 |
| Fixed 64 | +0.6 · −0.4 · +0.4 | +19 · +39 · +47 | +0.2 · 0.0 · 0.0 | +5.3 · −5.3 · +5.3 | +7 · −41 · +8 |

</details>

<details><summary>All audio interruptions and module delivery counts</summary>

| Modules | Startup XRUNs | Running XRUNs | Drain XRUNs | Late PCM | Missing | Lost | Skipped |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed 16 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Fixed 64 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |

| Modules | Sends | Replies | Scheduled blocks | Late replies | Affected seconds |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fixed 16 | 135,296 / 135,248 | 135,296 / 135,248 | 8,456 / 8,453 | 0 / 0 | 0 / 0 |
| Fixed 64 | 541,248 / 541,120 | 541,248 / 541,120 | 8,457 / 8,455 | 0 / 0 | 0 / 0 |

</details>

## Desktop · 30 s · 1×

| Modules | From play | Steady | From play ≤40 ms | CPU % | RSS MiB | Reply p99 | Margin p05 | Max horizon |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed 16 | 3 / 3 | 3 / 3 | 3 / 3 | 36.0 / 37.0 | 925 / 938 | 1.9 / 2.0 | 42.7 / 42.7 | 40.0 / 40.0 |
| Fixed 64 | 3 / 3 | 3 / 3 | 3 / 3 | 121.9 / 118.6 | 1,259 / 1,280 | 6.7 / 6.5 | 42.7 / 42.7 | 40.0 / 40.0 |

<details><summary>Timing, memory and paired changes</summary>

| Modules | Startup to 16 ready | First plan | Reply p50 | Reply p95 | Timer p95 | Timer p99 | Frame gap p95 | Callback p99 µs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed 16 | 481 / 500 | 7.1 / 4.1 | 1.2 / 1.3 | 1.5 / 1.5 | 1.4 / 1.5 | 1.7 / 1.7 | 9.2 / 9.1 | 25 / 32 |
| Fixed 64 | 487 / 504 | 7.3 / 4.2 | 4.7 / 4.6 | 5.4 / 5.3 | 1.3 / 1.3 | 1.6 / 2.1 | 9.1 / 9.1 | 73 / 89 |

| Modules | CPU range % | RSS range MiB | Other CPU % | Reply p99 range | Margin p05 range |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fixed 16 | 35.6–36.4 / 35.3–41.0 | 923–926 / 928–941 | 275.7 / 306.1 | 1.9–1.9 / 1.9–2.2 | 42.7–42.7 / 42.7–42.7 |
| Fixed 64 | 119.0–122.4 / 115.8–130.7 | 1,255–1,269 / 1,273–1,291 | 316.4 / 363.2 | 6.7–6.9 / 6.3–8.1 | 42.7–42.7 / 42.7–42.7 |

| Modules | Δ CPU points | Δ RSS MiB | Δ Reply p99 | Δ Margin p05 | Δ Startup to 16 ready |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fixed 16 | +5.0 · −0.3 · +0.6 | +4 · +15 · +13 | +0.3 · 0.0 · +0.1 | 0.0 · 0.0 · 0.0 | +38 · +18 · +20 |
| Fixed 64 | +8.2 · −3.3 · −3.3 | +11 · +14 · +36 | +1.4 · −0.4 · −0.4 | 0.0 · 0.0 · 0.0 | +40 · −10 · +7 |

</details>

<details><summary>All audio interruptions and module delivery counts</summary>

| Modules | Startup XRUNs | Running XRUNs | Drain XRUNs | Late PCM | Missing | Lost | Skipped |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed 16 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Fixed 64 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |

| Modules | Sends | Replies | Scheduled blocks | Late replies | Affected seconds |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fixed 16 | 135,152 / 135,120 | 135,152 / 135,120 | 8,447 / 8,445 | 0 / 0 | 0 / 0 |
| Fixed 64 | 540,800 / 540,736 | 540,800 / 540,736 | 8,450 / 8,449 | 0 / 0 | 0 / 0 |

</details>
