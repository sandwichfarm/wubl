# Native desktop playback in the packaged builds

The six standard trials passed, including all 48 onsets and 12 identical WAV exports. At a 40 ms lock a deliberate 50 ms stall caused more missed quanta on the port in each pair. The median paired increase was 11 quanta.

We compared [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) with [378a8ed](https://github.com/sandwichfarm/wubl/commit/378a8ed3f84107c4860f6844817ce42412599885), using one set of test scripts from [3f26d65](https://github.com/sandwichfarm/wubl/commit/3f26d65331dc6e6f1d8bb967dc6c2f8e8fe632c6). Each pair used the same Apple M4 Max with 48 GiB on macOS 15.6. [Run conditions](conditions.md) record power, thermal state and total system activity. The runner launched one application at a time with a separate temporary profile. Browser output was muted. The macOS arm64 package used its paced native test clock. All times measure software behavior. Testing a physical interface, keyboard or loopback cable requires a separate run.

Use [the comparison harness](../../../apps/desktop/test/benchmark.mjs) with the two unpacked `wubl-darwin-arm64` package directories. Set `a` and `b` to the corresponding Studio distributions. Run from the port with a clean output directory. [All six observations and the runner summary](runs/port-desktop.jsonl.gz) preserve individual rounds, build hashes, export checks and deliberate stalls.

```sh
export WUBL_TEST_CLOCK=1 WUBL_BENCH_HARDWARE=0 WUBL_TEST_HIDDEN=1
WUBL_BENCH_BASELINE_DIR="$packageA" WUBL_BENCH_FEATURE_DIR="$packageB" \
  DIST="$b" TRIALS=3 pnpm desktop:bench "$a" "$dir/desktop"
```

## Packaged desktop at 16 modules

The runner schedules three alternating pairs at a 40 ms lock with the simulated native clock, a muted 1440 × 900 window and a fresh profile per trial. Each trial starts playback in the dense project, allows five seconds for startup, measures 20 seconds, then drains for at least 250 ms. Subsequent diagnostics include six horizon cases, eight live notes in Starter groove and two exports of the same scene.

**Paired timing** uses 3/3 rounds. 1 Matched · 2 Matched · 3 Matched.

| Round | Playback | XRUNs | Skips | Lost | Replies M/L/D | Received / sent | Over / callbacks | Onsets | WAVs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 Reference | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,064 / 30,064 | 0 / 9,504 | 8/8 | 2 |
| 1 Port | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,016 / 30,016 | 0 / 9,496 | 8/8 | 2 |
| 2 Port | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,064 / 30,064 | 0 / 9,504 | 8/8 | 2 |
| 2 Reference | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,032 / 30,032 | 0 / 9,496 | 8/8 | 2 |
| 3 Reference | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,080 / 30,080 | 0 / 9,504 | 8/8 | 2 |
| 3 Port | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,064 / 30,064 | 0 / 9,504 | 8/8 | 2 |

The first three counter columns show startup / steady / drain. Reply counts show missing / late / duplicate during the measured workload. Callback totals include all three phases. A failed trial can retain partial counts. An em dash means a value was unavailable or excluded.

All 12 completed-trial WAV exports share 6,329,848 bytes and SHA-256 `40174f524ad4e5844997fba872e9a626e65d0e1fd44f5221258533a91b1bb2ce`.

Steady native telemetry recorded 48,000 Hz and 128 frames per callback. The runner compares the Studio tree, helper, executable and host identifiers against each selected package. It pairs equal layouts, runtime versions and samples, native outputs, buffers, rates and WAV hashes. The Electron framework fingerprint samples three regions.

### Matched timing

Only rounds clean from play through drain on both builds contribute. Values are medians of trial statistics with their ranges. Δ is port minus reference within a round. Relative changes use each paired reference as the denominator. The absolute CPU change is in percentage points.

| Metric | n | Reference [min, max] | Port [min, max] | Median Δ | Δ by round | Δ % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| CPU, % of a core | 3 | 33.65 [33.19, 33.80] | 35.96 [35.80, 36.64] | +2.77 | +2.84 / +2.77 / +2.15 | +8.34 |
| RSS, MiB | 3 | 903.7 [901.2, 916.9] | 914.0 [907.5, 914.9] | +6.3 | +10.3 / +6.3 / −2.0 | +0.70 |
| Play to first plan, ms | 3 | 1.90 [1.80, 3.30] | 5.70 [2.00, 5.80] | +2.40 | +4.00 / +2.40 / +0.10 | — |
| Plan to final reply p50, ms | 3 | 1.20 [1.10, 1.20] | 1.30 [1.30, 1.30] | +0.10 | +0.10 / +0.20 / +0.10 | — |
| Plan to final reply p95, ms | 3 | 1.40 [1.40, 1.40] | 1.60 [1.50, 1.60] | +0.20 | +0.20 / +0.20 / +0.10 | — |
| Plan to final reply p99, ms | 3 | 1.70 [1.70, 1.80] | 2.00 [1.80, 2.00] | +0.30 | +0.30 / 0.00 / +0.30 | — |
| Reply margin p5, ms | 3 | 42.67 [42.67, 42.67] | 42.67 [42.67, 42.67] | 0.00 | 0.00 / 0.00 / 0.00 | — |
| Plan interval p99, ms | 3 | 12.20 [12.20, 12.30] | 12.20 [12.20, 12.20] | 0.00 | 0.00 / −0.10 / 0.00 | — |
| Longest plan interval, ms | 3 | 13.10 [12.90, 13.10] | 13.10 [12.70, 13.10] | 0.00 | +0.20 / 0.00 / −0.40 | — |
| Page timer excess p95, ms | 3 | 1.90 [1.80, 2.00] | 1.90 [1.90, 1.90] | 0.00 | −0.10 / 0.00 / +0.10 | — |
| Page timer excess p99, ms | 3 | 2.40 [2.30, 2.40] | 2.30 [2.30, 2.30] | −0.10 | 0.00 / −0.10 / −0.10 | — |
| Callback maximum p99, µs | 3 | 47.0 [46.0, 52.0] | 49.0 [48.0, 73.0] | +2.0 | +2.0 / +2.0 / +21.0 | — |
| Peak callback, µs | 3 | 153.0 [102.0, 171.0] | 396.0 [109.0, 554.0] | +294.0 | +294.0 / −62.0 / +401.0 | — |
| Live onset median, ms | 3 | 50.48 [49.68, 52.28] | 48.23 [48.03, 48.48] | −2.00 | −1.65 / −2.00 / −4.05 | — |
| Live onset p95, ms | 3 | 53.33 [53.23, 53.33] | 53.13 [50.63, 53.23] | −0.20 | −2.60 / −0.20 / −0.10 | — |
| First WAV, ms | 3 | 1,076.0 [1,066.6, 1,078.0] | 934.9 [924.9, 955.5] | −141.1 | −141.1 / −153.1 / −111.1 | — |
| Repeat WAV, ms | 3 | 1,052.1 [1,014.4, 1,053.5] | 907.5 [895.3, 928.6] | −146.0 | −85.8 / −156.8 / −146.0 | — |

CPU spans the sampled process tree through the drain. RSS is its final summed resident memory. Play to first plan measures the scheduler after pressing play. Reply latency ends at the last accepted module reply for each 512-frame plan. Margin uses the latest reported mixer clock. A larger margin is better. A plan interval measures the time between scheduler calls. Page timer excess is delay beyond a 50 ms timer. Callback p99 is a quantile of reported interval maxima. Live onset estimates note-to-mix time from the 48 kHz clock, corrected for clock age. With at most eight probes, nearest-rank onset p95 is the slowest observed note in a trial. These probes do not measure app launch or physical audio latency.

### Deliberate stress

| Horizon | Stall ms | Reference XRUNs | Port XRUNs | Median paired Δ |
| --- | ---: | ---: | ---: | ---: |
| 40 ms | 25 | 0 / 0 / 0 | 0 / 0 / 0 | 0.0 |
| 40 ms | 50 | 16 / 20 / 20 | 27 / 31 / 26 | +11.0 |
| 40 ms | 100 | 184 / 152 / 152 | 160 / 160 / 168 | +8.0 |
| 20 ms | 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0.0 |
| 10 ms | 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0.0 |
| Adaptive | 100 | 152 / 128 / 168 | 144 / 144 / 168 | 0.0 |

The reported adaptive horizon after the stall was 50 / 60 / 50 ms for the reference and 60 / 60 / 50 ms for the port.

Each triplet lists XRUN counts by round for completed trials, including unclean playback. Paired changes use the same matched rounds as timing. A zero stall means two seconds of playback at the lower horizon. Other cases block the page for the specified interval and observe another 500 ms. These stress counts are separate from steady playback. Three pairs do not establish statistical significance.

## Repeating the stalled editor

All 18 normal playback runs passed and all 36 WAVs matched. The port’s first export was faster in nine of nine pairs, by 127.5 ms at the paired median. Playback used 2.7 more percentage points of one core. A 50 ms forced stall caused more missed quanta on the port in five pairs and fewer in four.

The follow-up used [six more pairs](runs/repeat-desktop.jsonl.gz) with the same packages, simulated driver and benchmark. Set `TRIALS=6 MODES=desktop-feature,desktop-baseline` for the repeat so the port runs first in its first pair. Launch order then alternates over all nine pairs. The repeat tables restart numbering at 1. The repeat ran on battery for 530.6 s. Low power mode was off and all 107 thermal samples were nominal.

The first three pairs all favored the reference at a 50 ms stall. Four of the six repeats favored the port. Across all nine pairs the median difference was three extra missed quanta. Both packages missed deadlines in every 50 ms stall and neither missed any during the 25 ms stall. At 100 ms the median paired change was zero with either fixed or adaptive lead. The difference in CPU was more consistent. The port used more in every pair. Resident memory varied in both directions.

### Nine pairs together

The first table uses matched steady trials. The second keeps the deliberate stalls separate. Each list follows the combined sequence of nine pairs. An XRUN is one missing 128-frame interval on one ring. Intervals can overlap across rings. They cannot be multiplied by the callback period to determine the length of a gap at the speakers.

| Metric | n | Reference [min, max] | Port [min, max] | Median Δ | Δ by round | Δ % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| CPU, % of a core | 9 | 33.63 [33.19, 33.85] | 36.11 [35.80, 36.64] | +2.70 | +2.84 / +2.77 / +2.15 / +3.19 / +2.33 / +2.00 / +2.98 / +2.70 / +2.46 | +8.04 |
| RSS, MiB | 9 | 915.9 [901.2, 918.3] | 914.0 [906.3, 916.2] | −2.0 | +10.3 / +6.3 / −2.0 / +0.3 / −8.7 / +3.5 / −4.1 / −9.8 / −3.8 | −0.22 |
| Play to first plan, ms | 9 | 5.70 [1.80, 8.60] | 5.80 [2.00, 10.70] | +1.20 | +4.00 / +2.40 / +0.10 / +3.60 / +4.50 / +1.20 / +0.10 / +0.60 / −6.10 | — |
| Plan to final reply p50, ms | 9 | 1.20 [1.10, 1.20] | 1.30 [1.30, 1.30] | +0.10 | +0.10 / +0.20 / +0.10 / +0.20 / +0.10 / +0.10 / +0.10 / +0.10 / +0.10 | — |
| Plan to final reply p95, ms | 9 | 1.40 [1.40, 1.40] | 1.60 [1.50, 1.60] | +0.20 | +0.20 / +0.20 / +0.10 / +0.20 / +0.20 / +0.20 / +0.20 / +0.20 / +0.20 | — |
| Plan to final reply p99, ms | 9 | 1.70 [1.60, 1.80] | 1.90 [1.70, 2.00] | +0.10 | +0.30 / 0.00 / +0.30 / +0.20 / +0.10 / +0.10 / +0.10 / 0.00 / +0.20 | — |
| Reply margin p5, ms | 9 | 42.67 [42.67, 42.67] | 42.67 [42.67, 42.67] | 0.00 | 0.00 / 0.00 / 0.00 / 0.00 / 0.00 / 0.00 / 0.00 / 0.00 / 0.00 | — |
| Plan interval p99, ms | 9 | 12.20 [12.20, 12.30] | 12.20 [12.20, 12.30] | 0.00 | 0.00 / −0.10 / 0.00 / +0.10 / +0.10 / +0.10 / +0.10 / 0.00 / 0.00 | — |
| Longest plan interval, ms | 9 | 13.00 [12.80, 13.20] | 13.10 [12.70, 13.30] | +0.10 | +0.20 / 0.00 / −0.40 / +0.10 / −0.30 / +0.40 / +0.40 / −0.10 / +0.10 | — |
| Page timer excess p95, ms | 9 | 1.90 [1.80, 2.00] | 1.90 [1.80, 2.00] | 0.00 | −0.10 / 0.00 / +0.10 / −0.10 / +0.10 / 0.00 / −0.10 / +0.10 / 0.00 | — |
| Page timer excess p99, ms | 9 | 2.30 [2.20, 2.40] | 2.30 [2.10, 2.40] | −0.10 | 0.00 / −0.10 / −0.10 / −0.20 / −0.10 / 0.00 / −0.10 / +0.20 / +0.10 | — |
| Callback maximum p99, µs | 9 | 48.0 [36.0, 65.0] | 51.0 [45.0, 73.0] | +2.0 | +2.0 / +2.0 / +21.0 / +15.0 / +7.0 / −16.0 / +1.0 / −8.0 / +9.0 | — |
| Peak callback, µs | 9 | 136.0 [83.0, 374.0] | 99.0 [81.0, 554.0] | −2.0 | +294.0 / −62.0 / +401.0 / −2.0 / +1.0 / −288.0 / −110.0 / −50.0 / +10.0 | — |
| Live onset median, ms | 9 | 48.53 [44.03, 52.28] | 48.03 [44.08, 48.48] | −2.00 | −1.65 / −2.00 / −4.05 / −2.05 / +4.30 / −1.85 / −4.60 / +2.55 / −3.80 | — |
| Live onset p95, ms | 9 | 53.23 [50.33, 53.33] | 53.03 [49.13, 53.23] | −0.20 | −2.60 / −0.20 / −0.10 / +1.60 / −1.70 / −4.10 / −2.90 / +2.70 / −0.10 | — |
| First WAV, ms | 9 | 1,075.1 [1,064.9, 1,080.7] | 944.5 [924.9, 955.5] | −127.5 | −141.1 / −153.1 / −111.1 / −123.7 / −136.9 / −149.6 / −121.7 / −127.5 / −119.3 | — |
| Repeat WAV, ms | 9 | 1,044.1 [1,014.4, 1,055.6] | 899.6 [888.7, 928.6] | −139.6 | −85.8 / −156.8 / −146.0 / −137.1 / −152.3 / −139.6 / −135.1 / −135.5 / −166.9 | — |

| Horizon | Stall ms | Reference XRUNs | Port XRUNs | Median paired Δ |
| --- | ---: | ---: | ---: | ---: |
| 40 ms | 25 | 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 | 0.0 |
| 40 ms | 50 | 16 / 20 / 20 / 26 / 24 / 30 / 18 / 28 / 24 | 27 / 31 / 26 / 24 / 21 / 27 / 24 / 24 / 27 | +3.0 |
| 40 ms | 100 | 184 / 152 / 152 / 160 / 152 / 160 / 176 / 160 / 160 | 160 / 160 / 168 / 152 / 152 / 160 / 152 / 160 / 160 | 0.0 |
| 20 ms | 0 | 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 | 0.0 |
| 10 ms | 0 | 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 / 0 | 0.0 |
| Adaptive | 100 | 152 / 128 / 168 / 136 / 160 / 136 / 172 / 136 / 128 | 144 / 144 / 168 / 128 / 128 / 144 / 128 / 136 / 136 | 0.0 |

The reported adaptive horizon after the stall was 50 / 60 / 50 / 60 / 50 / 60 / 50 / 60 / 60 ms for the reference and 60 / 60 / 50 / 60 / 60 / 60 / 60 / 60 / 60 ms for the port.

### Six additional pairs

The runner schedules six alternating pairs at a 40 ms lock with the simulated native clock, a muted 1440 × 900 window and a fresh profile per trial. Each trial starts playback in the dense project, allows five seconds for startup, measures 20 seconds, then drains for at least 250 ms. Subsequent diagnostics include six horizon cases, eight live notes in Starter groove and two exports of the same scene.

**Paired timing** uses 6/6 rounds. 1 Matched · 2 Matched · 3 Matched · 4 Matched · 5 Matched · 6 Matched.

| Round | Playback | XRUNs | Skips | Lost | Replies M/L/D | Received / sent | Over / callbacks | Onsets | WAVs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 Port | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,064 / 30,064 | 0 / 9,504 | 8/8 | 2 |
| 1 Reference | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,000 / 30,000 | 0 / 9,488 | 8/8 | 2 |
| 2 Reference | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,080 / 30,080 | 0 / 9,504 | 8/8 | 2 |
| 2 Port | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,000 / 30,000 | 0 / 9,488 | 8/8 | 2 |
| 3 Port | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,016 / 30,016 | 0 / 9,496 | 8/8 | 2 |
| 3 Reference | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,032 / 30,032 | 0 / 9,488 | 8/8 | 2 |
| 4 Reference | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,064 / 30,064 | 0 / 9,504 | 8/8 | 2 |
| 4 Port | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,016 / 30,016 | 0 / 9,488 | 8/8 | 2 |
| 5 Port | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,064 / 30,064 | 0 / 9,512 | 8/8 | 2 |
| 5 Reference | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,064 / 30,064 | 0 / 9,504 | 8/8 | 2 |
| 6 Reference | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,000 / 30,000 | 0 / 9,480 | 8/8 | 2 |
| 6 Port | Clean | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 30,000 / 30,000 | 0 / 9,488 | 8/8 | 2 |

The first three counter columns show startup / steady / drain. Reply counts show missing / late / duplicate during the measured workload. Callback totals include all three phases. A failed trial can retain partial counts. An em dash means a value was unavailable or excluded.

All 24 completed-trial WAV exports share 6,329,848 bytes and SHA-256 `40174f524ad4e5844997fba872e9a626e65d0e1fd44f5221258533a91b1bb2ce`.

Steady native telemetry recorded 48,000 Hz and 128 frames per callback. The runner compares the Studio tree, helper, executable and host identifiers against each selected package. It pairs equal layouts, runtime versions and samples, native outputs, buffers, rates and WAV hashes. The Electron framework fingerprint samples three regions.

#### Matched timing

Only rounds clean from play through drain on both builds contribute. Values are medians of trial statistics with their ranges. Δ is port minus reference within a round. Relative changes use each paired reference as the denominator. The absolute CPU change is in percentage points.

| Metric | n | Reference [min, max] | Port [min, max] | Median Δ | Δ by round | Δ % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| CPU, % of a core | 6 | 33.63 [33.33, 33.85] | 36.21 [35.85, 36.54] | +2.58 | +3.19 / +2.33 / +2.00 / +2.98 / +2.70 / +2.46 | +7.68 |
| RSS, MiB | 6 | 916.9 [911.7, 918.3] | 913.9 [906.3, 916.2] | −4.0 | +0.3 / −8.7 / +3.5 / −4.1 / −9.8 / −3.8 | −0.43 |
| Play to first plan, ms | 6 | 6.50 [4.40, 8.60] | 8.00 [2.30, 10.70] | +0.90 | +3.60 / +4.50 / +1.20 / +0.10 / +0.60 / −6.10 | — |
| Plan to final reply p50, ms | 6 | 1.20 [1.10, 1.20] | 1.30 [1.30, 1.30] | +0.10 | +0.20 / +0.10 / +0.10 / +0.10 / +0.10 / +0.10 | — |
| Plan to final reply p95, ms | 6 | 1.40 [1.40, 1.40] | 1.60 [1.60, 1.60] | +0.20 | +0.20 / +0.20 / +0.20 / +0.20 / +0.20 / +0.20 | — |
| Plan to final reply p99, ms | 6 | 1.75 [1.60, 1.80] | 1.85 [1.70, 1.90] | +0.10 | +0.20 / +0.10 / +0.10 / +0.10 / 0.00 / +0.20 | — |
| Reply margin p5, ms | 6 | 42.67 [42.67, 42.67] | 42.67 [42.67, 42.67] | 0.00 | 0.00 / 0.00 / 0.00 / 0.00 / 0.00 / 0.00 | — |
| Plan interval p99, ms | 6 | 12.20 [12.20, 12.20] | 12.30 [12.20, 12.30] | +0.10 | +0.10 / +0.10 / +0.10 / +0.10 / 0.00 / 0.00 | — |
| Longest plan interval, ms | 6 | 13.00 [12.80, 13.20] | 13.10 [12.90, 13.30] | +0.10 | +0.10 / −0.30 / +0.40 / +0.40 / −0.10 / +0.10 | — |
| Page timer excess p95, ms | 6 | 1.90 [1.80, 1.90] | 1.85 [1.80, 2.00] | 0.00 | −0.10 / +0.10 / 0.00 / −0.10 / +0.10 / 0.00 | — |
| Page timer excess p99, ms | 6 | 2.30 [2.20, 2.40] | 2.30 [2.10, 2.40] | −0.05 | −0.20 / −0.10 / 0.00 / −0.10 / +0.20 / +0.10 | — |
| Callback maximum p99, µs | 6 | 50.5 [36.0, 65.0] | 52.0 [45.0, 57.0] | +4.0 | +15.0 / +7.0 / −16.0 / +1.0 / −8.0 / +9.0 | — |
| Peak callback, µs | 6 | 117.0 [83.0, 374.0] | 92.5 [81.0, 158.0] | −26.0 | −2.0 / +1.0 / −288.0 / −110.0 / −50.0 / +10.0 | — |
| Live onset median, ms | 6 | 47.86 [44.03, 50.38] | 46.23 [44.08, 48.48] | −1.95 | −2.05 / +4.30 / −1.85 / −4.60 / +2.55 / −3.80 | — |
| Live onset p95, ms | 6 | 52.48 [50.33, 53.33] | 51.73 [49.13, 53.23] | −0.90 | +1.60 / −1.70 / −4.10 / −2.90 / +2.70 / −0.10 | — |
| First WAV, ms | 6 | 1,073.6 [1,064.9, 1,080.7] | 945.1 [931.1, 953.4] | −125.6 | −123.7 / −136.9 / −149.6 / −121.7 / −127.5 / −119.3 | — |
| Repeat WAV, ms | 6 | 1,043.7 [1,034.7, 1,055.6] | 898.2 [888.7, 908.8] | −138.4 | −137.1 / −152.3 / −139.6 / −135.1 / −135.5 / −166.9 | — |

CPU spans the sampled process tree through the drain. RSS is its final summed resident memory. Play to first plan measures the scheduler after pressing play. Reply latency ends at the last accepted module reply for each 512-frame plan. Margin uses the latest reported mixer clock. A larger margin is better. A plan interval measures the time between scheduler calls. Page timer excess is delay beyond a 50 ms timer. Callback p99 is a quantile of reported interval maxima. Live onset estimates note-to-mix time from the 48 kHz clock, corrected for clock age. With at most eight probes, nearest-rank onset p95 is the slowest observed note in a trial. These probes do not measure app launch or physical audio latency.

#### Deliberate stress

| Horizon | Stall ms | Reference XRUNs | Port XRUNs | Median paired Δ |
| --- | ---: | ---: | ---: | ---: |
| 40 ms | 25 | 0 / 0 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 / 0 | 0.0 |
| 40 ms | 50 | 26 / 24 / 30 / 18 / 28 / 24 | 24 / 21 / 27 / 24 / 24 / 27 | −2.5 |
| 40 ms | 100 | 160 / 152 / 160 / 176 / 160 / 160 | 152 / 152 / 160 / 152 / 160 / 160 | 0.0 |
| 20 ms | 0 | 0 / 0 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 / 0 | 0.0 |
| 10 ms | 0 | 0 / 0 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 / 0 | 0.0 |
| Adaptive | 100 | 136 / 160 / 136 / 172 / 136 / 128 | 128 / 128 / 144 / 128 / 136 / 136 | −4.0 |

The reported adaptive horizon after the stall was 60 / 50 / 60 / 50 / 60 / 60 ms for the reference and 60 / 60 / 60 / 60 / 60 / 60 ms for the port.

Each list gives XRUN counts by round for completed trials, including unclean playback. Paired changes use the same matched rounds as timing. A zero stall means two seconds of playback at the lower horizon. Other cases block the page for the specified interval and observe another 500 ms. These stress counts are separate from steady playback. Three pairs do not establish statistical significance.
