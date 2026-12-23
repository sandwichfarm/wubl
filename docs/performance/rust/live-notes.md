# Live notes and worker recovery

All 288 notes sounded with no underruns. Adaptive engine onset moved from 32.46 to 27.13 ms on Web and 29.38 to 30.27 ms on desktop. After deliberate worker loss, all 36 primary and 12 additional trials recovered. Eight of nine Web pairs had equal held-note gaps. The port lost one extra 10.67 ms block in the other pair.

We compared [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) with [378a8ed](https://github.com/sandwichfarm/wubl/commit/378a8ed3f84107c4860f6844817ce42412599885), using one set of test scripts from [3f26d65](https://github.com/sandwichfarm/wubl/commit/3f26d65331dc6e6f1d8bb967dc6c2f8e8fe632c6). Each pair used the same Apple M4 Max with 48 GiB on macOS 15.6. [Run conditions](conditions.md) record power, thermal state and total system activity. The runner launched one application at a time with a separate temporary profile. Browser output was muted. The macOS arm64 package used its paced native test clock. All times measure software behavior. Testing a physical interface, keyboard or loopback cable requires a separate run.

The [live note test](../../../tests/bench/sweep/sink.mjs) uses a Poly instrument and a Saturate effect. The [note checks](../../../tests/bench/sweep/sink-note.mjs) observe the mixer frontier at key down and key up. The [recovery checks](../../../tests/bench/sweep/sink-recovery.mjs) measure from the call to terminate the worker. They distinguish interruption, resumption, note release and retrigger.

The first series has [24 steady trials](runs/port-onset.jsonl.gz). The second has [36 deliberate failures](runs/port-faults.jsonl.gz) with a 40 ms lock. Use the [two-checkout setup](../../../tests/bench/sweep/README.md#set-up). Set `ARM`, `DIST` and `OUT` per build. Use `TARGET=web CHANNEL=chromium` for the Web run and `TARGET=desktop WUBL_BENCH_DIR="$package"` for its matched desktop package. Choose `lock` or `adaptive` for the first probe and `held`, `on` or `off` for the second.

```sh
export WUBL_TEST_CLOCK=1 WUBL_BENCH_HARDWARE=0 WUBL_TEST_HIDDEN=1
MODE=control HORIZON=lock PROBES=12 WARMUP_MS=14000 TRIALS=3 pnpm bench:sink
MODE=sink HORIZON=lock FAULT=held PROBES=6 WARMUP_MS=2000 TRIALS=3 pnpm bench:sink
```

The recorded trials launched one at a time with `TRIALS=1` and `TRIAL_START` set to the pair number. The example runs each set of three together.

## Does the longer Web interruption repeat?

In pair 2 the held Web note went silent for 64 ms on the port. Six [additional matched pairs](runs/held-repeat-faults.jsonl.gz) used the same packages, browser, warmup and 40 ms lock. We changed only the pair number and alternated order. Both arms lost 53.33 ms on each repeat. All 18 held Web trials recovered and accepted note release and retrigger. This does not rule out a rare longer gap. A desktop interruption also left a 48 ms gap once on the original. The three desktop pairs are too few to establish an improvement.

Each cell gives original / port. Recovery times are upper bounds from the termination call. Gaps count consecutive silent audio. The first three pairs also appear in the primary tables below. The extra pairs ran on battery over 209.5 s with nominal thermal state at all 43 samples.

| Pair | First | Gap ms | Recovery ms | XRUNs | Lost blocks |
| ---: | --- | ---: | ---: | ---: | ---: |
| 1 | Original | 53.33 / 53.33 | 103.4 / 103.7 | 20 / 20 | 5 / 5 |
| 2 | Port | 53.33 / 64.00 | 102.2 / 102.1 | 20 / 24 | 5 / 6 |
| 3 | Original | 53.33 / 53.33 | 101.7 / 104.0 | 20 / 20 | 5 / 5 |
| 4 | Port | 53.33 / 53.33 | 104.1 / 103.7 | 20 / 20 | 5 / 5 |
| 5 | Original | 53.33 / 53.33 | 102.7 / 102.7 | 20 / 20 | 5 / 5 |
| 6 | Port | 53.33 / 53.33 | 102.7 / 103.0 | 20 / 20 | 5 / 5 |
| 7 | Original | 53.33 / 53.33 | 102.4 / 103.1 | 20 / 20 | 5 / 5 |
| 8 | Port | 53.33 / 53.33 | 101.6 / 102.0 | 20 / 20 | 5 / 5 |
| 9 | Original | 53.33 / 53.33 | 102.3 / 102.3 | 20 / 20 | 5 / 5 |

## Routing and recovery checks

[Short fixture checks](insert-notes.md) ran alongside other verification. They establish functional parity only. The first 2,048 live sample values and two WAV exports matched in each of 16 pairs. All 112 notes met the window checks and all 20 interruptions reached a valid release and retrigger. The insert cases exercise stereo, mid, side and dry with and without a worker interruption. The interrupted notes can contain a gap while the worker is down.

## Live note onset

Results read **original / port**. Each trial starts a fresh process. Times are milliseconds. A dash means no relevant measurement. A successful trial requires all probe checks, both exports and a normal process exit.

Each trial warms up for 14 seconds and plays 12 notes through Poly and Saturate. The engine tap measures time to the first audible sample. The output estimate uses the browser time origin or the simulated desktop clock. These runs cannot establish physical input-to-speaker latency. Times pool finite observations from valid note windows across three trials per arm. The engine and output columns count these observations separately.

| Host | Lead | Passed | Engine n | Output n | Engine p50 | Engine p95 | Max engine | Output p50 | Output p95 | XRUNs | Lost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | 40 ms | 3/3 / 3/3 | 36 / 36 | 36 / 36 | 48.47 / 48.46 | 53.81 / 53.81 | 53.81 / 53.81 | 80.33 / 79.92 | 84.61 / 84.61 | 0 / 0 | 0 / 0 |
| Web | Adaptive | 3/3 / 3/3 | 36 / 36 | 36 / 36 | 32.46 / 27.13 | 37.79 / 32.48 | 37.81 / 32.48 | 60.99 / 58.49 | 70.10 / 63.16 | 0 / 0 | 0 / 0 |
| Desktop | 40 ms | 3/3 / 3/3 | 36 / 36 | 36 / 36 | 50.51 / 50.02 | 56.46 / 56.36 | 56.46 / 56.46 | 50.51 / 50.02 | 56.46 / 56.36 | 0 / 0 | 0 / 0 |
| Desktop | Adaptive | 3/3 / 3/3 | 36 / 36 | 36 / 36 | 29.38 / 30.27 | 34.82 / 35.02 | 35.12 / 35.12 | 29.38 / 30.27 | 34.82 / 35.02 | 0 / 0 | 0 / 0 |

### Live samples and WAV comparisons

Each capture supplies 2,048 stereo sample values starting at the first audible frame of the first probe. The difference columns count unequal values for each pair and give the largest absolute difference across the available pairs. WAV comparisons use both complete exports on every run. Matching PCM and matching export digests are independent of timing.

| Host | Lead | Complete captures | Mismatched values in pairs 1 / 2 / 3 | Max difference | WAV |
| --- | ---: | ---: | ---: | ---: | ---: |
| Web | 40 ms | 3/3 / 3/3 | 0 / 0 / 0 | 0 | Same |
| Web | Adaptive | 3/3 / 3/3 | 0 / 0 / 0 | 0 | Same |
| Desktop | 40 ms | 3/3 / 3/3 | 0 / 0 / 0 | 0 | Same |
| Desktop | Adaptive | 3/3 / 3/3 | 0 / 0 / 0 | 0 | Same |

### Paired changes

The first and third trials start on the original. Each delta subtracts the original trial median or single measurement from the port’s. Parentheses show the median change across all three pairs.

| Host | Lead | Engine p50 Δ | Output p50 Δ |
| --- | ---: | ---: | ---: |
| Web | 40 ms | -0.01 / -5.33 / 0.00 (-0.01) | 0.15 / -1.21 / 0.36 (0.15) |
| Web | Adaptive | 0.00 / -5.33 / 0.01 (0.00) | -0.25 / -6.16 / -0.56 (-0.56) |
| Desktop | 40 ms | -1.14 / 0.60 / 0.50 (0.50) | -1.14 / 0.60 / 0.50 (0.50) |
| Desktop | Adaptive | 0.65 / 1.70 / 0.90 (0.90) | 0.65 / 1.70 / 0.90 (0.90) |

### All trials

| Host | Lead | Build | Trial | Pass | Engine n | Output n | Engine p50 | Output p50 | Max lead | WAV SHA-256 prefix |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | 40 ms | Original | 1 | Yes | 12 | 12 | 48.47 | 79.59 | 40 | bb3500d03bd40a |
| Web | 40 ms | Port | 1 | Yes | 12 | 12 | 48.46 | 79.74 | 40 | bb3500d03bd40a |
| Web | 40 ms | Port | 2 | Yes | 12 | 12 | 48.46 | 79.84 | 40 | bb3500d03bd40a |
| Web | 40 ms | Original | 2 | Yes | 12 | 12 | 53.79 | 81.05 | 40 | bb3500d03bd40a |
| Web | 40 ms | Original | 3 | Yes | 12 | 12 | 48.46 | 80.01 | 40 | bb3500d03bd40a |
| Web | 40 ms | Port | 3 | Yes | 12 | 12 | 48.46 | 80.37 | 40 | bb3500d03bd40a |
| Web | Adaptive | Original | 1 | Yes | 12 | 12 | 27.13 | 58.74 | 20 | bb3500d03bd40a |
| Web | Adaptive | Port | 1 | Yes | 12 | 12 | 27.13 | 58.49 | 20 | bb3500d03bd40a |
| Web | Adaptive | Port | 2 | Yes | 12 | 12 | 27.13 | 58.74 | 20 | bb3500d03bd40a |
| Web | Adaptive | Original | 2 | Yes | 12 | 12 | 32.46 | 64.90 | 20 | bb3500d03bd40a |
| Web | Adaptive | Original | 3 | Yes | 12 | 12 | 27.13 | 59.25 | 20 | bb3500d03bd40a |
| Web | Adaptive | Port | 3 | Yes | 12 | 12 | 27.14 | 58.69 | 20 | bb3500d03bd40a |
| Desktop | 40 ms | Original | 1 | Yes | 12 | 12 | 51.16 | 51.16 | 40 | bb3500d03bd40a |
| Desktop | 40 ms | Port | 1 | Yes | 12 | 12 | 50.02 | 50.02 | 40 | bb3500d03bd40a |
| Desktop | 40 ms | Port | 2 | Yes | 12 | 12 | 51.51 | 51.51 | 40 | bb3500d03bd40a |
| Desktop | 40 ms | Original | 2 | Yes | 12 | 12 | 50.91 | 50.91 | 40 | bb3500d03bd40a |
| Desktop | 40 ms | Original | 3 | Yes | 12 | 12 | 49.96 | 49.96 | 40 | bb3500d03bd40a |
| Desktop | 40 ms | Port | 3 | Yes | 12 | 12 | 50.46 | 50.46 | 40 | bb3500d03bd40a |
| Desktop | Adaptive | Original | 1 | Yes | 12 | 12 | 29.62 | 29.62 | 20 | bb3500d03bd40a |
| Desktop | Adaptive | Port | 1 | Yes | 12 | 12 | 30.27 | 30.27 | 20 | bb3500d03bd40a |
| Desktop | Adaptive | Port | 2 | Yes | 12 | 12 | 30.83 | 30.83 | 20 | bb3500d03bd40a |
| Desktop | Adaptive | Original | 2 | Yes | 12 | 12 | 29.12 | 29.12 | 20 | bb3500d03bd40a |
| Desktop | Adaptive | Original | 3 | Yes | 12 | 12 | 28.72 | 28.72 | 20 | bb3500d03bd40a |
| Desktop | Adaptive | Port | 3 | Yes | 12 | 12 | 29.62 | 29.62 | 20 | bb3500d03bd40a |

### Live note windows

Each trial shows the maximum pre-press, pre-press final block and tail levels, and the minimum held and held final block peaks, across valid notes. Timing uses the actual mixer frames at press and release. A final block contains 512 stereo frames.

| Host | Lead | Build | Trial | Valid notes | Pre-press | Pre-press block | Held | Held block | Released block |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | 40 ms | Original | 1 | 12 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000019 |
| Web | 40 ms | Port | 1 | 12 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000019 |
| Web | 40 ms | Port | 2 | 12 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000019 |
| Web | 40 ms | Original | 2 | 12 | 0.000001 | 0.000000 | 0.267269 | 0.232892 | 0.000017 |
| Web | 40 ms | Original | 3 | 12 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000024 |
| Web | 40 ms | Port | 3 | 12 | 0.000001 | 0.000000 | 0.267269 | 0.232892 | 0.000024 |
| Web | Adaptive | Original | 1 | 12 | 0.000002 | 0.000000 | 0.267269 | 0.226810 | 0.000019 |
| Web | Adaptive | Port | 1 | 12 | 0.000002 | 0.000000 | 0.267269 | 0.226810 | 0.000019 |
| Web | Adaptive | Port | 2 | 12 | 0.000003 | 0.000000 | 0.267269 | 0.232892 | 0.000024 |
| Web | Adaptive | Original | 2 | 12 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000016 |
| Web | Adaptive | Original | 3 | 12 | 0.000002 | 0.000000 | 0.267269 | 0.226810 | 0.000019 |
| Web | Adaptive | Port | 3 | 12 | 0.000002 | 0.000000 | 0.267269 | 0.226810 | 0.000019 |
| Desktop | 40 ms | Original | 1 | 12 | 0.000000 | 0.000000 | 0.267269 | 0.232892 | 0.000011 |
| Desktop | 40 ms | Port | 1 | 12 | 0.000000 | 0.000000 | 0.267269 | 0.226810 | 0.000011 |
| Desktop | 40 ms | Port | 2 | 12 | 0.000000 | 0.000000 | 0.267269 | 0.232892 | 0.000014 |
| Desktop | 40 ms | Original | 2 | 12 | 0.000000 | 0.000000 | 0.267269 | 0.226810 | 0.000014 |
| Desktop | 40 ms | Original | 3 | 12 | 0.000000 | 0.000000 | 0.267269 | 0.226810 | 0.000014 |
| Desktop | 40 ms | Port | 3 | 12 | 0.000000 | 0.000000 | 0.267269 | 0.226810 | 0.000015 |
| Desktop | Adaptive | Original | 1 | 12 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000011 |
| Desktop | Adaptive | Port | 1 | 12 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000014 |
| Desktop | Adaptive | Port | 2 | 12 | 0.000001 | 0.000000 | 0.267269 | 0.232892 | 0.000011 |
| Desktop | Adaptive | Original | 2 | 12 | 0.000001 | 0.000000 | 0.267269 | 0.232892 | 0.000014 |
| Desktop | Adaptive | Original | 3 | 12 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000014 |
| Desktop | Adaptive | Port | 3 | 12 | 0.000001 | 0.000000 | 0.267269 | 0.232892 | 0.000014 |

## Worker interruption

Results read **original / port**. Each trial starts a fresh process. Times are milliseconds. A dash means no relevant measurement. A successful trial requires all probe checks, both exports and a normal process exit.

Each run injects a worker failure after six baseline probes. Counters cover the interruption only. The held-note case captures six seconds and checks the longest quiet interval against a 250 ms budget. “Gaps” counts interrupted captures, including those within budget. The transition cases interrupt a note-on or note-off. All cases check a subsequent release, retrigger and second release.

Elapsed time starts immediately before termination. The page checks recovery at 100 ms intervals. Each upper bound ends at the first successful observation, including any page stall. Its lower bound starts at the last negative observation, or at zero if the first poll succeeded. A timeout has no recovery measurement. Small differences between bounds cannot resolve the actual recovery order.

| Host | Fault | Passed | Detected | Median upper bound | Gaps | Longest gap | XRUNs | Lost blocks | Release and retrigger |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Held | 3/3 / 3/3 | 3/3 / 3/3 | 102.20 / 103.70 | 3 / 3 | 53.33 / 64.00 | 60 / 64 | 15 / 16 | 3/3 / 3/3 |
| Web | Key down | 3/3 / 3/3 | 3/3 / 3/3 | 103.60 / 104.10 | — | — / — | 60 / 60 | 15 / 15 | 3/3 / 3/3 |
| Web | Key up | 3/3 / 3/3 | 3/3 / 3/3 | 103.00 / 103.50 | — | — / — | 60 / 60 | 15 / 15 | 3/3 / 3/3 |
| Desktop | Held | 3/3 / 3/3 | 3/3 / 3/3 | 104.30 / 103.30 | 1 / 0 | 48.00 / 0.00 | 19 / 0 | 1 / 0 | 3/3 / 3/3 |
| Desktop | Key down | 3/3 / 3/3 | 3/3 / 3/3 | 104.80 / 102.70 | — | — / — | 60 / 59 | 3 / 3 | 3/3 / 3/3 |
| Desktop | Key up | 3/3 / 3/3 | 3/3 / 3/3 | 104.20 / 103.10 | — | — / — | 60 / 60 | 3 / 3 | 3/3 / 3/3 |

### Live samples and WAV comparisons

Each capture supplies 2,048 stereo sample values starting at the first audible frame of the first probe. The difference columns count unequal values for each pair and give the largest absolute difference across the available pairs. WAV comparisons use both complete exports on every run. Matching PCM and matching export digests are independent of timing.

| Host | Fault | Complete captures | Mismatched values in pairs 1 / 2 / 3 | Max difference | WAV |
| --- | ---: | ---: | ---: | ---: | ---: |
| Web | Held | 3/3 / 3/3 | 0 / 0 / 0 | 0 | Same |
| Web | Key down | 3/3 / 3/3 | 0 / 0 / 0 | 0 | Same |
| Web | Key up | 3/3 / 3/3 | 0 / 0 / 0 | 0 | Same |
| Desktop | Held | 3/3 / 3/3 | 0 / 0 / 0 | 0 | Same |
| Desktop | Key down | 3/3 / 3/3 | 0 / 0 / 0 | 0 | Same |
| Desktop | Key up | 3/3 / 3/3 | 0 / 0 / 0 | 0 | Same |

### Paired changes

The first and third trials start on the original. Each delta subtracts the original trial median or single measurement from the port’s. Parentheses show the median change across all three pairs.

| Host | Fault | Recovery upper bound Δ | Longest gap Δ |
| --- | ---: | ---: | ---: |
| Web | Held | 0.30 / -0.10 / 2.30 (0.30) | 0.00 / 10.67 / 0.00 (0.00) |
| Web | Key down | 0.60 / 0.20 / -0.80 (0.20) | — / — / — (—) |
| Web | Key up | 0.60 / 0.10 / 0.90 (0.60) | — / — / — (—) |
| Desktop | Held | -1.00 / -2.80 / 0.40 (-1.00) | -48.00 / 0.00 / 0.00 (0.00) |
| Desktop | Key down | -2.10 / -2.40 / -0.90 (-2.10) | — / — / — (—) |
| Desktop | Key up | -0.80 / -1.90 / -0.90 (-0.90) | — / — / — (—) |

### All trials

| Host | Fault | Build | Trial | Pass | Engine n | Output n | Engine p50 | Output p50 | Max lead | State | Lower | Upper | Quiet | XRUNs | Lost | WAV SHA-256 prefix |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Held | Original | 1 | Yes | 6 | 6 | 51.12 | 80.59 | 40 | resumed | 0.00 | 103.40 | 53.33 | 20 | 5 | bb3500d03bd40a |
| Web | Held | Port | 1 | Yes | 6 | 6 | 51.12 | 80.55 | 40 | resumed | 0.00 | 103.70 | 53.33 | 20 | 5 | bb3500d03bd40a |
| Web | Held | Port | 2 | Yes | 6 | 6 | 51.13 | 80.88 | 40 | resumed | 0.00 | 102.10 | 64.00 | 24 | 6 | bb3500d03bd40a |
| Web | Held | Original | 2 | Yes | 6 | 6 | 56.47 | 88.02 | 40 | resumed | 0.00 | 102.20 | 53.33 | 20 | 5 | bb3500d03bd40a |
| Web | Held | Original | 3 | Yes | 6 | 6 | 53.79 | 85.55 | 40 | resumed | 0.00 | 101.70 | 53.33 | 20 | 5 | bb3500d03bd40a |
| Web | Held | Port | 3 | Yes | 6 | 6 | 48.46 | 79.32 | 40 | resumed | 0.00 | 104.00 | 53.33 | 20 | 5 | bb3500d03bd40a |
| Web | Key down | Original | 1 | Yes | 6 | 6 | 51.12 | 81.33 | 40 | resumed | 0.00 | 103.60 | — | 20 | 5 | bb3500d03bd40a |
| Web | Key down | Port | 1 | Yes | 6 | 6 | 51.12 | 80.64 | 40 | resumed | 0.00 | 104.20 | — | 20 | 5 | bb3500d03bd40a |
| Web | Key down | Port | 2 | Yes | 6 | 6 | 48.46 | 79.27 | 40 | resumed | 0.00 | 104.10 | — | 20 | 5 | bb3500d03bd40a |
| Web | Key down | Original | 2 | Yes | 6 | 6 | 51.12 | 80.39 | 40 | resumed | 0.00 | 103.90 | — | 20 | 5 | bb3500d03bd40a |
| Web | Key down | Original | 3 | Yes | 6 | 6 | 53.79 | 84.41 | 40 | resumed | 0.00 | 103.10 | — | 20 | 5 | bb3500d03bd40a |
| Web | Key down | Port | 3 | Yes | 6 | 6 | 48.46 | 79.17 | 40 | resumed | 0.00 | 102.30 | — | 20 | 5 | bb3500d03bd40a |
| Web | Key up | Original | 1 | Yes | 6 | 6 | 51.12 | 81.19 | 40 | resumed | 0.00 | 103.00 | — | 20 | 5 | bb3500d03bd40a |
| Web | Key up | Port | 1 | Yes | 6 | 6 | 48.46 | 79.12 | 40 | resumed | 0.00 | 103.60 | — | 20 | 5 | bb3500d03bd40a |
| Web | Key up | Port | 2 | Yes | 6 | 6 | 48.46 | 80.52 | 40 | resumed | 0.00 | 103.30 | — | 20 | 5 | bb3500d03bd40a |
| Web | Key up | Original | 2 | Yes | 6 | 6 | 51.12 | 79.63 | 40 | resumed | 0.00 | 103.20 | — | 20 | 5 | bb3500d03bd40a |
| Web | Key up | Original | 3 | Yes | 6 | 6 | 53.79 | 84.40 | 40 | resumed | 0.00 | 102.60 | — | 20 | 5 | bb3500d03bd40a |
| Web | Key up | Port | 3 | Yes | 6 | 6 | 48.46 | 79.12 | 40 | resumed | 0.00 | 103.50 | — | 20 | 5 | bb3500d03bd40a |
| Desktop | Held | Original | 1 | Yes | 6 | 6 | 51.81 | 51.81 | 40 | resumed | 0.00 | 104.30 | 48.00 | 19 | 1 | bb3500d03bd40a |
| Desktop | Held | Port | 1 | Yes | 6 | 6 | 52.06 | 52.06 | 40 | resumed | 0.00 | 103.30 | 0.00 | 0 | 0 | bb3500d03bd40a |
| Desktop | Held | Port | 2 | Yes | 6 | 6 | 52.26 | 52.26 | 40 | resumed | 0.00 | 102.30 | 0.00 | 0 | 0 | bb3500d03bd40a |
| Desktop | Held | Original | 2 | Yes | 6 | 6 | 51.71 | 51.71 | 40 | resumed | 0.00 | 105.10 | 0.00 | 0 | 0 | bb3500d03bd40a |
| Desktop | Held | Original | 3 | Yes | 6 | 6 | 53.41 | 53.41 | 40 | resumed | 0.00 | 103.70 | 0.00 | 0 | 0 | bb3500d03bd40a |
| Desktop | Held | Port | 3 | Yes | 6 | 6 | 50.66 | 50.66 | 40 | resumed | 0.00 | 104.10 | 0.00 | 0 | 0 | bb3500d03bd40a |
| Desktop | Key down | Original | 1 | Yes | 6 | 6 | 52.87 | 52.87 | 40 | resumed | 0.00 | 104.80 | — | 20 | 1 | bb3500d03bd40a |
| Desktop | Key down | Port | 1 | Yes | 6 | 6 | 51.41 | 51.41 | 40 | resumed | 0.00 | 102.70 | — | 19 | 1 | bb3500d03bd40a |
| Desktop | Key down | Port | 2 | Yes | 6 | 6 | 51.67 | 51.67 | 40 | resumed | 0.00 | 102.60 | — | 20 | 1 | bb3500d03bd40a |
| Desktop | Key down | Original | 2 | Yes | 6 | 6 | 51.76 | 51.76 | 40 | resumed | 0.00 | 105.00 | — | 20 | 1 | bb3500d03bd40a |
| Desktop | Key down | Original | 3 | Yes | 6 | 6 | 52.67 | 52.67 | 40 | resumed | 0.00 | 104.30 | — | 20 | 1 | bb3500d03bd40a |
| Desktop | Key down | Port | 3 | Yes | 6 | 6 | 51.36 | 51.36 | 40 | resumed | 0.00 | 103.40 | — | 20 | 1 | bb3500d03bd40a |
| Desktop | Key up | Original | 1 | Yes | 6 | 6 | 50.36 | 50.36 | 40 | resumed | 0.00 | 104.20 | — | 20 | 1 | bb3500d03bd40a |
| Desktop | Key up | Port | 1 | Yes | 6 | 6 | 51.26 | 51.26 | 40 | resumed | 0.00 | 103.40 | — | 20 | 1 | bb3500d03bd40a |
| Desktop | Key up | Port | 2 | Yes | 6 | 6 | 50.16 | 50.16 | 40 | resumed | 0.00 | 103.10 | — | 20 | 1 | bb3500d03bd40a |
| Desktop | Key up | Original | 2 | Yes | 6 | 6 | 49.11 | 49.11 | 40 | resumed | 0.00 | 105.00 | — | 20 | 1 | bb3500d03bd40a |
| Desktop | Key up | Original | 3 | Yes | 6 | 6 | 53.31 | 53.31 | 40 | resumed | 0.00 | 103.80 | — | 20 | 1 | bb3500d03bd40a |
| Desktop | Key up | Port | 3 | Yes | 6 | 6 | 52.06 | 52.06 | 40 | resumed | 0.00 | 102.90 | — | 20 | 1 | bb3500d03bd40a |

### Interruption and retrigger levels

These are absolute stereo peaks. The held-note rows use the continuity windows. For interrupted transitions, before and after use the final 512 frames recorded on either side. The release column covers the last 100 ms after the first release. The last two columns check the final held and released blocks of a second note.

| Host | Fault | Build | Trial | Before | After | Release | Retrigger | Final release |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Held | Original | 1 | 0.256872 | 0.261513 | 0.000000 | 0.284727 | 0.000000 |
| Web | Held | Port | 1 | 0.256872 | 0.261513 | 0.000000 | 0.286631 | 0.000000 |
| Web | Held | Port | 2 | 0.256872 | 0.261513 | 0.000000 | 0.286484 | 0.000000 |
| Web | Held | Original | 2 | 0.256809 | 0.261475 | 0.000000 | 0.286014 | 0.000000 |
| Web | Held | Original | 3 | 0.256521 | 0.261503 | 0.000000 | 0.286577 | 0.000000 |
| Web | Held | Port | 3 | 0.255464 | 0.261503 | 0.000000 | 0.286161 | 0.000000 |
| Web | Key down | Original | 1 | 0.000000 | 0.245146 | 0.000000 | 0.276646 | 0.000000 |
| Web | Key down | Port | 1 | 0.000000 | 0.245146 | 0.000000 | 0.276646 | 0.000000 |
| Web | Key down | Port | 2 | 0.000000 | 0.245367 | 0.000000 | 0.274748 | 0.000000 |
| Web | Key down | Original | 2 | 0.000000 | 0.245146 | 0.000000 | 0.276646 | 0.000000 |
| Web | Key down | Original | 3 | 0.000000 | 0.245634 | 0.000000 | 0.276092 | 0.000000 |
| Web | Key down | Port | 3 | 0.000000 | 0.245194 | 0.000000 | 0.276327 | 0.000000 |
| Web | Key up | Original | 1 | 0.230033 | 0.000000 | 0.000000 | 0.271683 | 0.000000 |
| Web | Key up | Port | 1 | 0.230895 | 0.000000 | 0.000000 | 0.271066 | 0.000000 |
| Web | Key up | Port | 2 | 0.230452 | 0.000000 | 0.000000 | 0.270914 | 0.000000 |
| Web | Key up | Original | 2 | 0.231718 | 0.000000 | 0.000000 | 0.270241 | 0.000000 |
| Web | Key up | Original | 3 | 0.231722 | 0.000000 | 0.000000 | 0.270790 | 0.000000 |
| Web | Key up | Port | 3 | 0.230895 | 0.000000 | 0.000000 | 0.271066 | 0.000000 |
| Desktop | Held | Original | 1 | 0.256571 | 0.261503 | 0.000000 | 0.281317 | 0.000000 |
| Desktop | Held | Port | 1 | 0.256202 | 0.261514 | 0.000000 | 0.281962 | 0.000000 |
| Desktop | Held | Port | 2 | 0.256901 | 0.261516 | 0.000000 | 0.283336 | 0.000000 |
| Desktop | Held | Original | 2 | 0.256809 | 0.261475 | 0.000000 | 0.283734 | 0.000000 |
| Desktop | Held | Original | 3 | 0.256901 | 0.261516 | 0.000000 | 0.283336 | 0.000000 |
| Desktop | Held | Port | 3 | 0.257189 | 0.261492 | 0.000000 | 0.282727 | 0.000000 |
| Desktop | Key down | Original | 1 | 0.000000 | 0.246016 | 0.000000 | 0.273422 | 0.000000 |
| Desktop | Key down | Port | 1 | 0.000000 | 0.248590 | 0.000000 | 0.265441 | 0.000000 |
| Desktop | Key down | Port | 2 | 0.000000 | 0.247236 | 0.000000 | 0.271663 | 0.000000 |
| Desktop | Key down | Original | 2 | 0.000000 | 0.248670 | 0.000000 | 0.270104 | 0.000000 |
| Desktop | Key down | Original | 3 | 0.000000 | 0.246013 | 0.000000 | 0.273089 | 0.000000 |
| Desktop | Key down | Port | 3 | 0.000000 | 0.247236 | 0.000000 | 0.271663 | 0.000000 |
| Desktop | Key up | Original | 1 | 0.230033 | 0.000000 | 0.000000 | 0.270967 | 0.000000 |
| Desktop | Key up | Port | 1 | 0.231603 | 0.000000 | 0.000000 | 0.271486 | 0.000000 |
| Desktop | Key up | Port | 2 | 0.230895 | 0.000000 | 0.000000 | 0.272041 | 0.000000 |
| Desktop | Key up | Original | 2 | 0.230895 | 0.000000 | 0.000000 | 0.272041 | 0.000000 |
| Desktop | Key up | Original | 3 | 0.231718 | 0.000000 | 0.000000 | 0.271196 | 0.000000 |
| Desktop | Key up | Port | 3 | 0.230452 | 0.000000 | 0.000000 | 0.270054 | 0.000000 |

### Live note windows

Each trial shows the maximum pre-press, pre-press final block and tail levels, and the minimum held and held final block peaks, across valid notes. Timing uses the actual mixer frames at press and release. A final block contains 512 stereo frames.

| Host | Fault | Build | Trial | Valid notes | Pre-press | Pre-press block | Held | Held block | Released block |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Held | Original | 1 | 6 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000024 |
| Web | Held | Port | 1 | 6 | 0.000001 | 0.000000 | 0.267269 | 0.232892 | 0.000024 |
| Web | Held | Port | 2 | 6 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000024 |
| Web | Held | Original | 2 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.232892 | 0.000008 |
| Web | Held | Original | 3 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.226810 | 0.000016 |
| Web | Held | Port | 3 | 6 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000019 |
| Web | Key down | Original | 1 | 6 | 0.000001 | 0.000000 | 0.267269 | 0.232892 | 0.000024 |
| Web | Key down | Port | 1 | 6 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000024 |
| Web | Key down | Port | 2 | 6 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000019 |
| Web | Key down | Original | 2 | 6 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000024 |
| Web | Key down | Original | 3 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.226810 | 0.000016 |
| Web | Key down | Port | 3 | 6 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000019 |
| Web | Key up | Original | 1 | 6 | 0.000001 | 0.000000 | 0.267269 | 0.232892 | 0.000024 |
| Web | Key up | Port | 1 | 6 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000019 |
| Web | Key up | Port | 2 | 6 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000019 |
| Web | Key up | Original | 2 | 6 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000024 |
| Web | Key up | Original | 3 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.232892 | 0.000016 |
| Web | Key up | Port | 3 | 6 | 0.000001 | 0.000000 | 0.267269 | 0.226810 | 0.000019 |
| Desktop | Held | Original | 1 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.232892 | 0.000016 |
| Desktop | Held | Port | 1 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.232892 | 0.000014 |
| Desktop | Held | Port | 2 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.226810 | 0.000014 |
| Desktop | Held | Original | 2 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.232892 | 0.000014 |
| Desktop | Held | Original | 3 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.232892 | 0.000016 |
| Desktop | Held | Port | 3 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.226810 | 0.000015 |
| Desktop | Key down | Original | 1 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.232892 | 0.000006 |
| Desktop | Key down | Port | 1 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.226810 | 0.000011 |
| Desktop | Key down | Port | 2 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.232892 | 0.000008 |
| Desktop | Key down | Original | 2 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.226810 | 0.000015 |
| Desktop | Key down | Original | 3 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.232892 | 0.000006 |
| Desktop | Key down | Port | 3 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.226810 | 0.000014 |
| Desktop | Key up | Original | 1 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.226810 | 0.000014 |
| Desktop | Key up | Port | 1 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.232892 | 0.000014 |
| Desktop | Key up | Port | 2 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.226810 | 0.000011 |
| Desktop | Key up | Original | 2 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.226810 | 0.000011 |
| Desktop | Key up | Original | 3 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.232892 | 0.000016 |
| Desktop | Key up | Port | 3 | 6 | 0.000000 | 0.000000 | 0.267269 | 0.226810 | 0.000015 |
