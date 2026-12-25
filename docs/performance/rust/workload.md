# Editing and capture with 64 modules

Across 12 five-minute runs, all 21,611,456 requests received replies on time. Each scene export was faster on the port. Averaging the two exports in each run, the paired median fell by 705 ms on Web and 894 ms on desktop. Median paired RSS rose by 49 and 60 MiB respectively. The second CPU window showed increases of 2.02 and 3.85 points of one core. All 72 WAVs across the three series matched. Immediate starts include 11 masked results and one failure.

We compared [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) with [378a8ed](https://github.com/sandwichfarm/wubl/commit/378a8ed3f84107c4860f6844817ce42412599885), using one set of test scripts from [3f26d65](https://github.com/sandwichfarm/wubl/commit/3f26d65331dc6e6f1d8bb967dc6c2f8e8fe632c6). Each pair used the same Apple M4 Max with 48 GiB on macOS 15.6. [Run conditions](conditions.md) record power, thermal state and total system activity. The runner launched one application at a time with a separate temporary profile. Browser output was muted. The macOS arm64 package used its paced native test clock. All times measure software behavior. Testing a physical interface, keyboard or loopback cable requires a separate run.

The [workload runner](../../../tests/bench/sweep/workload.mjs) used adaptive lead. It played a 154.839-second arrangement for five minutes after settling, looping once. Separate runs checked an immediate start and three forced requests for more lead. Each series has three pairs per host. The five-minute runs sampled CPU for the full duration and again from 15 seconds onward. The shorter runs used the harness defaults. The forced requests exercise capture-buffer accounting. They do not measure an automatic response to real CPU pressure.

All paired columns read **original / port**. After each run the [export check](../../../tests/bench/sweep/workload.mjs#L433-L457) stops playback, disables live input, selects scene index 1 and sets the master to −18 dB. It exports that scene twice. Timings include WAV readback, hashing and sample checks. The matching digests cover those 17.48-second scenes. The separate timing and capture counters cover the playback interval.

| Start | Host | From start | Steady | CPU % | RSS MiB | Reply p99 ms | Margin p5 ms | Editor p95 ms | Export ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Settled | Web | 3/3 / 3/3 | 3/3 / 3/3 | 96.89 / 99.74 | 1,709 / 1,744 | 10.90 / 10.90 | 37.33 / 37.33 | 32.20 / 32.30 | 4,222 / 3,511 |
| Settled | Desktop | 3/3 / 3/3 | 3/3 / 3/3 | — / — | 1,355 / 1,426 | 14.50 / 13.00 | 42.67 / 42.67 | 16.30 / 16.30 | 4,474 / 3,589 |
| Immediate | Web | 0/3 / 0/3 | 3/3 / 3/3 | 106.86 / 113.91 | 1,620 / 1,663 | 13.30 / 13.70 | 42.67 / 42.67 | 32.50 / 32.10 | 4,287 / 3,714 |
| Immediate | Desktop | 0/3 / 0/3 | 3/3 / 3/3 | — / — | 1,268 / 1,322 | 15.40 / 15.60 | 42.67 / 42.67 | 16.30 / 16.00 | 4,509 / 3,834 |
| Forced steps | Web | 3/3 / 3/3 | 3/3 / 3/3 | 107.91 / 115.99 | 1,612 / 1,673 | 12.40 / 15.10 | 37.33 / 37.33 | 32.40 / 32.00 | 4,198 / 3,538 |
| Forced steps | Desktop | 3/3 / 3/3 | 3/3 / 3/3 | — / — | 1,286 / 1,356 | 16.10 / 16.00 | 42.67 / 42.67 | 16.80 / 16.50 | 4,400 / 3,663 |

## Reading the comparison

At five minutes the paired median 99th percentile reply time was unchanged to 0.1 ms in the browser and 1.5 ms lower on desktop. The fifth percentile margin did not change at the paired median. The browser reference reached a 30 ms horizon in its first run. The other 11 runs held 40 ms. No capture window lost a block. All 12 trials passed the startup, steady playback and drain checks.

A pair compares the port with the reference from the same trial. For the first export alone, the median decrease was 726 ms on Web and 847 ms on desktop. The second fell by 701 and 912 ms. The summary table takes the midpoint of the two exports in each trial and then the median of those midpoints. Subtracting separate arm medians can give a different result from the median of the three paired differences.

### Two CPU measurements

A renderer exited during all six desktop runs. The first CPU window spans the full playback interval. It omits the desktop values because that process change leaves a partial total. The browser retained its process set. Its paired CPU change was +2.08 percentage points of one core across the full five minutes.

The [runner](../../../tests/bench/sweep/lib.mjs) also sampled at a preset offset of 15 seconds on each host. Each of the 12 shorter windows had matching process IDs at both ends, with ten processes on Web and six on desktop. These measurements cover the last 285 seconds. Each cell gives the original / port. Other CPU is system activity outside the application, also expressed as a percentage of one core.

| Host | Trial | Start, s | Duration, s | Process CPU, % | Change, points | Renderer CPU, % | Other CPU, % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | 1 | 15.115 / 15.117 | 285.080 / 285.057 | 96.50 / 99.67 | 3.17 | 90.11 / 93.13 | 481.9 / 451.5 |
| Web | 2 | 15.121 / 15.114 | 285.092 / 285.058 | 96.84 / 98.86 | 2.02 | 90.53 / 92.32 | 398.6 / 412.0 |
| Web | 3 | 15.113 / 15.121 | 285.091 / 285.089 | 101.37 / 101.79 | 0.42 | 94.59 / 95.03 | 501.7 / 466.8 |
| Desktop | 1 | 15.081 / 15.086 | 284.979 / 284.969 | 121.42 / 125.27 | 3.85 | 98.36 / 101.43 | 411.7 / 375.1 |
| Desktop | 2 | 15.077 / 15.076 | 284.986 / 284.980 | 123.20 / 126.06 | 2.86 | 99.75 / 101.92 | 444.8 / 414.4 |
| Desktop | 3 | 15.080 / 15.087 | 285.008 / 284.994 | 124.89 / 135.15 | 10.26 | 100.99 / 110.17 | 457.9 / 520.5 |

CPU increased in all six pairs. The largest desktop change coincided with more background activity. The results describe these sessions and do not isolate the cost of one component.

### Immediate playback

The immediate series passed all 12 steady windows. The startup counters are masked during the normal loading grace period. Eleven runs lacked complete startup evidence. The port's second desktop run reported two late submissions without a missing mixer quantum.

[Direct startup captures and six extra desktop pairs](startup-audio.md) found an exact match for 1,042,944 stereo frames in the 12 separate captures. The port’s two late submissions on one immediate start did not repeat. Over nine desktop pairs, each build exceeded its steady callback budget once in 81,744 callbacks.

Follow [the runner setup](../../../tests/bench/sweep/README.md#set-up). For each host and build set `TARGET`, `DIST`, `ARM`, `TRIAL` and `OUT`. Use `CHANNEL=chromium` for the browser. Pass the corresponding package as `WUBL_BENCH_DIR` on desktop.

```sh
export WUBL_TEST_CLOCK=1 WUBL_BENCH_HARDWARE=0 WUBL_TEST_HIDDEN=1
export WORKLOAD_MODULES=64 MODE=adaptive CAPTURE_FLOW=1
WORKLOAD_START=settled DURATION_SEC=300 WORKLOAD_CPU_AFTER=15 pnpm bench:workload
WORKLOAD_START=immediate DURATION_SEC=24 pnpm bench:workload
WORKLOAD_START=settled DURATION_SEC=11 CAPTURE_STEPS=1 pnpm bench:workload
```

See [immediate playback and the three forced increases](workload-starts.md) for all 24 shorter runs.

## Five minutes of capture, playback and editing

| Trials in run order | 1 | 2 | 3 |
| --- | --- | --- | --- |
| browser | [Original](runs/port-workload-browser-baseline-1.jsonl.gz) · [Port](runs/port-workload-browser-feature-1.jsonl.gz) | [Port](runs/port-workload-browser-feature-2.jsonl.gz) · [Original](runs/port-workload-browser-baseline-2.jsonl.gz) | [Original](runs/port-workload-browser-baseline-3.jsonl.gz) · [Port](runs/port-workload-browser-feature-3.jsonl.gz) |
| desktop | [Original](runs/port-workload-desktop-baseline-1.jsonl.gz) · [Port](runs/port-workload-desktop-feature-1.jsonl.gz) | [Port](runs/port-workload-desktop-feature-2.jsonl.gz) · [Original](runs/port-workload-desktop-baseline-2.jsonl.gz) | [Original](runs/port-workload-desktop-baseline-3.jsonl.gz) · [Port](runs/port-workload-desktop-feature-3.jsonl.gz) |

Each column reads **original / port**. The first two columns count runs passing the checks from startup or during steady playback, respectively. Both require two matching exports, complete checks, intact capture and a verified exit from the workload. Masked starts count as unverified. Times and process measurements are medians of three trials per arm. Each trial includes two offline exports. The export column takes the median of those two times within each trial first.

| Host | From start | Steady | CPU % | RSS MiB | Reply p99 ms | Margin p5 ms | Editor p95 ms | Export ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | 3/3 / 3/3 | 3/3 / 3/3 | 96.89 / 99.74 | 1,709 / 1,744 | 10.90 / 10.90 | 37.33 / 37.33 | 32.20 / 32.30 | 4,222 / 3,511 |
| Desktop | 3/3 / 3/3 | 3/3 / 3/3 | — / — | 1,355 / 1,426 | 14.50 / 13.00 | 42.67 / 42.67 | 16.30 / 16.30 | 4,474 / 3,589 |

### Paired changes

The port ran second, first and second. Changes subtract the original within each pair. The median appears in parentheses. A dash means the measurement was unavailable or a process joined or left during CPU accounting.

| Host | Metric | Trial 1 / 2 / 3 (median) |
| --- | ---: | ---: |
| Web | CPU points | 3.20 / 2.08 / 0.32 (2.08) |
| Web | MiB | 48.94 / 21.75 / 64.25 (48.94) |
| Web | Reply p99 ms | 0.40 / -0.00 / -0.70 (-0.00) |
| Web | Margin p5 ms | 5.33 / 0.00 / 0.00 (0.00) |
| Web | Editor p95 ms | 0.00 / 0.10 / 0.00 (0.00) |
| Web | Export ms | -703.80 / -764.95 / -705.45 (-705.45) |
| Desktop | CPU points | — / — / — (incomplete) |
| Desktop | MiB | 87.12 / 52.33 / 60.39 (60.39) |
| Desktop | Reply p99 ms | -1.80 / -1.50 / -1.50 (-1.50) |
| Desktop | Margin p5 ms | 0.00 / 0.00 / 0.00 (0.00) |
| Desktop | Editor p95 ms | -0.10 / 0.00 / 0.20 (0.00) |
| Desktop | Export ms | -899.80 / -894.25 / -738.75 (-894.25) |

### Signal delivery

| Host | Build | Trial | From start | Steady | Seconds | Requests | Replies | Late replies | Missing | Duplicates | Late PCM | Skipped |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | Yes | Yes | 300.20 | 1,801,280 | 1,801,280 | 0 | 0 | 0 | 0 | 0 |
| Web | Port | 1 | Yes | Yes | 300.15 | 1,801,216 | 1,801,216 | 0 | 0 | 0 | 0 | 0 |
| Web | Port | 2 | Yes | Yes | 300.17 | 1,801,216 | 1,801,216 | 0 | 0 | 0 | 0 | 0 |
| Web | Original | 2 | Yes | Yes | 300.20 | 1,801,472 | 1,801,472 | 0 | 0 | 0 | 0 | 0 |
| Web | Original | 3 | Yes | Yes | 300.20 | 1,801,408 | 1,801,408 | 0 | 0 | 0 | 0 | 0 |
| Web | Port | 3 | Yes | Yes | 300.20 | 1,801,472 | 1,801,472 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Original | 1 | Yes | Yes | 300.06 | 1,800,512 | 1,800,512 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Port | 1 | Yes | Yes | 300.05 | 1,800,448 | 1,800,448 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Port | 2 | Yes | Yes | 300.05 | 1,800,512 | 1,800,512 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Original | 2 | Yes | Yes | 300.06 | 1,800,576 | 1,800,576 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Original | 3 | Yes | Yes | 300.15 | 1,800,640 | 1,800,640 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Port | 3 | Yes | Yes | 300.08 | 1,800,704 | 1,800,704 | 0 | 0 | 0 | 0 | 0 |

### Clocks and failures

| Host | Build | Trial | Start XRUNs | Play XRUNs | Drain XRUNs | Lost | Missed callbacks | Min lead ms | Max lead ms | First plan ms | Reply p99 ms | Margin p5 ms | Gap p99 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | 0 | 0 | 0 | 0 | — | 30 | 40 | 2.20 | 10.50 | 32.00 | 14.60 |
| Web | Port | 1 | 0 | 0 | 0 | 0 | — | 40 | 40 | 8.90 | 10.90 | 37.33 | 14.30 |
| Web | Port | 2 | 0 | 0 | 0 | 0 | — | 40 | 40 | 4.80 | 10.90 | 37.33 | 14.40 |
| Web | Original | 2 | 0 | 0 | 0 | 0 | — | 40 | 40 | 11.00 | 10.90 | 37.33 | 14.50 |
| Web | Original | 3 | 0 | 0 | 0 | 0 | — | 40 | 40 | 6.00 | 12.20 | 42.67 | 14.70 |
| Web | Port | 3 | 0 | 0 | 0 | 0 | — | 40 | 40 | 9.90 | 11.50 | 42.67 | 14.20 |
| Desktop | Original | 1 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 5.60 | 13.90 | 42.67 | 15.30 |
| Desktop | Port | 1 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 11.00 | 12.10 | 42.67 | 14.30 |
| Desktop | Port | 2 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 2.80 | 13.00 | 42.67 | 14.10 |
| Desktop | Original | 2 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 1.60 | 14.50 | 42.67 | 15.40 |
| Desktop | Original | 3 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 8.90 | 15.90 | 42.67 | 15.00 |
| Desktop | Port | 3 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 7.90 | 14.40 | 42.67 | 14.50 |

### Capture integrity

| Host | Build | Trial | Input blocks | Reads | Bad reads or gaps | Underflows | Overflows | Queue p95 ms | Restarts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | 28,172 | 28,170 | 0 | 0 | 0 | 48.60 | 1 |
| Web | Port | 1 | 28,169 | 28,169 | 0 | 0 | 0 | 32.90 | 1 |
| Web | Port | 2 | 28,169 | 28,169 | 0 | 0 | 0 | 38.20 | 1 |
| Web | Original | 2 | 28,173 | 28,173 | 0 | 0 | 0 | 43.60 | 1 |
| Web | Original | 3 | 28,172 | 28,172 | 0 | 0 | 0 | 33.20 | 1 |
| Web | Port | 3 | 28,172 | 28,173 | 0 | 0 | 0 | 38.20 | 1 |
| Desktop | Original | 1 | 28,160 | 28,160 | 0 | 0 | 0 | 35.30 | 1 |
| Desktop | Port | 1 | 28,159 | 28,159 | 0 | 0 | 0 | 38.80 | 1 |
| Desktop | Port | 2 | 28,158 | 28,159 | 0 | 0 | 0 | 42.40 | 1 |
| Desktop | Original | 2 | 28,160 | 28,160 | 0 | 0 | 0 | 35.00 | 1 |
| Desktop | Original | 3 | 28,163 | 28,163 | 0 | 0 | 0 | 35.20 | 1 |
| Desktop | Port | 3 | 28,162 | 28,162 | 0 | 0 | 0 | 40.90 | 1 |

### Editing and process cost

| Host | Build | Trial | CPU % | Other CPU % | RSS MiB | Final Hz | UI p95 ms | Editor p95 ms | Editor p99 ms | Max editor ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | 96.54 | 489.90 | 1,695 | 60 | 34.30 | 32.20 | 33.10 | 33.90 |
| Web | Port | 1 | 99.74 | 450.80 | 1,744 | 60 | 34.23 | 32.20 | 33.10 | 34.00 |
| Web | Port | 2 | 98.97 | 412.80 | 1,742 | 60 | 34.25 | 32.30 | 33.20 | 33.90 |
| Web | Original | 2 | 96.89 | 398.90 | 1,721 | 60 | 34.32 | 32.20 | 33.20 | 34.70 |
| Web | Original | 3 | 101.35 | 498.30 | 1,709 | 60 | 34.54 | 32.40 | 33.30 | 36.80 |
| Web | Port | 3 | 101.67 | 464.20 | 1,773 | 60 | 34.40 | 32.40 | 33.20 | 35.70 |
| Desktop | Original | 1 | — | — | 1,339 | 60 | 18.21 | 16.40 | 17.40 | 20.50 |
| Desktop | Port | 1 | — | — | 1,426 | 60 | 18.06 | 16.30 | 17.10 | 22.40 |
| Desktop | Port | 2 | — | — | 1,428 | 60 | 18.01 | 16.30 | 17.10 | 21.90 |
| Desktop | Original | 2 | — | — | 1,376 | 60 | 18.22 | 16.30 | 17.10 | 20.80 |
| Desktop | Original | 3 | — | — | 1,355 | 60 | 18.14 | 16.30 | 17.00 | 20.80 |
| Desktop | Port | 3 | — | — | 1,415 | 60 | 18.20 | 16.50 | 17.80 | 22.40 |

### Offline exports

| Host | Build | Trial | First ms | Second ms | Bytes | SHA-256 if both exports match |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | 4,249.00 | 4,180.40 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Web | Port | 1 | 3,542.10 | 3,479.70 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Web | Port | 2 | 3,545.40 | 3,369.50 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Web | Original | 2 | 4,271.20 | 4,173.60 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Web | Original | 3 | 4,271.90 | 4,183.20 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Web | Port | 3 | 3,515.30 | 3,528.90 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Original | 1 | 4,479.40 | 4,433.50 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Port | 1 | 3,632.00 | 3,481.30 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Port | 2 | 3,641.90 | 3,537.00 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Original | 2 | 4,518.70 | 4,448.70 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Original | 3 | 4,495.70 | 4,453.30 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Port | 3 | 3,818.00 | 3,653.50 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |

### Completion and export parity

Snapshot shows the harness flag, which can survive an export failure. The two clean columns above also require an intact final report.

| Host | Build | Trial | Snapshot | Matching WAVs | Reduced quality | Observed problems |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | Yes | Yes | 0 | — |
| Web | Port | 1 | Yes | Yes | 0 | — |
| Web | Port | 2 | Yes | Yes | 0 | — |
| Web | Original | 2 | Yes | Yes | 0 | — |
| Web | Original | 3 | Yes | Yes | 0 | — |
| Web | Port | 3 | Yes | Yes | 0 | — |
| Desktop | Original | 1 | Yes | Yes | 0 | — |
| Desktop | Port | 1 | Yes | Yes | 0 | — |
| Desktop | Port | 2 | Yes | Yes | 0 | — |
| Desktop | Original | 2 | Yes | Yes | 0 | — |
| Desktop | Original | 3 | Yes | Yes | 0 | — |
| Desktop | Port | 3 | Yes | Yes | 0 | — |

All 24 valid exports have the same digest.

### Matching builds

| Host | Arm | Version | Assets | Layout | Native audio |
| --- | ---: | ---: | ---: | ---: | ---: |
| browser | baseline | 159.0.8154.6 | 47efaee617bebc | 98d89fedeca5ab | b67ce88b3baf0d |
| browser | feature | 159.0.8154.6 | f253cb76922bb1 | 98d89fedeca5ab | 11491e72b9da18 |
| desktop | baseline | 45.7.0 / 156.0.8078.129 | 47efaee617bebc | 88dee27a60ffd3 | b67ce88b3baf0d |
| desktop | feature | 45.7.0 / 156.0.8078.129 | f253cb76922bb1 | 88dee27a60ffd3 | 11491e72b9da18 |
