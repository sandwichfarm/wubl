# Immediate playback and forced changes to the render horizon

The [five-minute comparison](workload.md) gives the build versions, shared settings, reproduction steps and full results. These runs begin as soon as the last device is ready, or force three increases in the render horizon. [Startup sample checks](startup-audio.md) examine the loading window separately.

## Playback as soon as the last device is ready

[Six browser trials](runs/port-immediate-browser.jsonl.gz) · [Six desktop trials](runs/port-immediate-desktop.jsonl.gz)

Each column reads **original / port**. The first two columns count runs passing the checks from startup or during steady playback, respectively. Both require two matching exports, complete checks, intact capture and a verified exit from the workload. Masked starts count as unverified. Times and process measurements are medians of three trials per arm. Each trial includes two offline exports. The export column takes the median of those two times within each trial first.

| Host | From start | Steady | CPU % | RSS MiB | Reply p99 ms | Margin p5 ms | Editor p95 ms | Export ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | 0/3 / 0/3 | 3/3 / 3/3 | 106.86 / 113.91 | 1,620 / 1,663 | 13.30 / 13.70 | 42.67 / 42.67 | 32.50 / 32.10 | 4,287 / 3,714 |
| Desktop | 0/3 / 0/3 | 3/3 / 3/3 | — / — | 1,268 / 1,322 | 15.40 / 15.60 | 42.67 / 42.67 | 16.30 / 16.00 | 4,509 / 3,834 |

### Paired changes

The port ran second, first and second. Changes subtract the original within each pair. The median appears in parentheses. A dash means the measurement was unavailable or a process joined or left during CPU accounting.

| Host | Metric | Trial 1 / 2 / 3 (median) |
| --- | ---: | ---: |
| Web | CPU points | 7.58 / 7.05 / 7.13 (7.13) |
| Web | MiB | 59.91 / 40.75 / 52.20 (52.20) |
| Web | Reply p99 ms | 0.30 / 0.70 / 1.10 (0.70) |
| Web | Margin p5 ms | 0.00 / 0.00 / 0.00 (0.00) |
| Web | Editor p95 ms | -0.30 / -0.10 / -0.70 (-0.30) |
| Web | Export ms | -583.85 / -561.70 / -582.50 (-582.50) |
| Desktop | CPU points | — / — / — (incomplete) |
| Desktop | MiB | 72.44 / 50.77 / 94.47 (72.44) |
| Desktop | Reply p99 ms | -1.00 / 0.00 / 0.50 (0.00) |
| Desktop | Margin p5 ms | 0.00 / 0.00 / 0.00 (0.00) |
| Desktop | Editor p95 ms | 0.60 / -0.40 / -0.40 (-0.40) |
| Desktop | Export ms | -687.50 / -650.60 / -674.70 (-674.70) |

### Signal delivery

| Host | Build | Trial | From start | Steady | Seconds | Requests | Replies | Late replies | Missing | Duplicates | Late PCM | Skipped |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | Unverified | Yes | 24.19 | 145,408 | 145,408 | 0 | 0 | 0 | 0 | 0 |
| Web | Port | 1 | Unverified | Yes | 24.20 | 145,472 | 145,472 | 0 | 0 | 0 | 0 | 0 |
| Web | Port | 2 | Unverified | Yes | 24.19 | 145,344 | 145,344 | 0 | 0 | 0 | 0 | 0 |
| Web | Original | 2 | Unverified | Yes | 24.20 | 145,472 | 145,472 | 0 | 0 | 0 | 0 | 0 |
| Web | Original | 3 | Unverified | Yes | 24.18 | 145,344 | 145,344 | 0 | 0 | 0 | 0 | 0 |
| Web | Port | 3 | Unverified | Yes | 24.20 | 145,408 | 145,408 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Original | 1 | Unverified | Yes | 24.15 | 145,152 | 145,152 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Port | 1 | Unverified | Yes | 24.15 | 145,152 | 145,152 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Port | 2 | No | Yes | 24.16 | 145,152 | 145,152 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Original | 2 | Unverified | Yes | 24.16 | 145,152 | 145,152 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Original | 3 | Unverified | Yes | 24.15 | 145,152 | 145,152 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Port | 3 | Unverified | Yes | 24.14 | 145,152 | 145,152 | 0 | 0 | 0 | 0 | 0 |

### Clocks and failures

| Host | Build | Trial | Start XRUNs | Play XRUNs | Drain XRUNs | Lost | Missed callbacks | Min lead ms | Max lead ms | First plan ms | Reply p99 ms | Margin p5 ms | Gap p99 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | 0 | 0 | 0 | 0 | — | 40 | 40 | 1.40 | 13.30 | 42.67 | 14.60 |
| Web | Port | 1 | 0 | 0 | 0 | 0 | — | 40 | 40 | 1.40 | 13.60 | 42.67 | 15.20 |
| Web | Port | 2 | 0 | 0 | 0 | 0 | — | 40 | 40 | 6.40 | 13.70 | 42.67 | 15.00 |
| Web | Original | 2 | 0 | 0 | 0 | 0 | — | 40 | 40 | 1.30 | 13.00 | 42.67 | 15.20 |
| Web | Original | 3 | 0 | 0 | 0 | 0 | — | 40 | 40 | 1.10 | 13.70 | 42.67 | 14.20 |
| Web | Port | 3 | 0 | 0 | 0 | 0 | — | 40 | 40 | 1.50 | 14.80 | 42.67 | 14.30 |
| Desktop | Original | 1 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 6.10 | 16.60 | 42.67 | 15.60 |
| Desktop | Port | 1 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 6.70 | 15.60 | 42.67 | 15.00 |
| Desktop | Port | 2 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 7.00 | 15.00 | 42.67 | 15.30 |
| Desktop | Original | 2 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 5.50 | 15.00 | 42.67 | 14.90 |
| Desktop | Original | 3 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 0.90 | 15.40 | 42.67 | 15.50 |
| Desktop | Port | 3 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 6.30 | 15.90 | 42.67 | 15.10 |

### Capture integrity

| Host | Build | Trial | Input blocks | Reads | Bad reads or gaps | Underflows | Overflows | Queue p95 ms | Restarts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | 2,296 | 2,296 | 0 | 0 | 0 | 38.50 | 0 |
| Web | Port | 1 | 2,297 | 2,297 | 0 | 0 | 0 | 43.40 | 0 |
| Web | Port | 2 | 2,295 | 2,295 | 0 | 0 | 0 | 43.50 | 0 |
| Web | Original | 2 | 2,298 | 2,298 | 0 | 0 | 0 | 33.10 | 0 |
| Web | Original | 3 | 2,295 | 2,295 | 0 | 0 | 0 | 33.40 | 0 |
| Web | Port | 3 | 2,296 | 2,296 | 0 | 0 | 0 | 38.60 | 0 |
| Desktop | Original | 1 | 2,293 | 2,294 | 0 | 0 | 0 | 37.00 | 0 |
| Desktop | Port | 1 | 2,293 | 2,294 | 0 | 0 | 0 | 41.70 | 0 |
| Desktop | Port | 2 | 2,295 | 2,294 | 0 | 0 | 0 | 46.70 | 0 |
| Desktop | Original | 2 | 2,294 | 2,293 | 0 | 0 | 0 | 40.50 | 0 |
| Desktop | Original | 3 | 2,295 | 2,294 | 0 | 0 | 0 | 38.70 | 0 |
| Desktop | Port | 3 | 2,293 | 2,293 | 0 | 0 | 0 | 43.50 | 0 |

### Editing and process cost

| Host | Build | Trial | CPU % | Other CPU % | RSS MiB | Final Hz | UI p95 ms | Editor p95 ms | Editor p99 ms | Max editor ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | 107.41 | 348.40 | 1,635 | 60 | 34.93 | 32.40 | 34.10 | 34.10 |
| Web | Port | 1 | 114.99 | 422.50 | 1,695 | 60 | 34.47 | 32.10 | 34.80 | 34.80 |
| Web | Port | 2 | 113.91 | 382.80 | 1,661 | 60 | 34.89 | 32.60 | 33.50 | 33.50 |
| Web | Original | 2 | 106.86 | 389.80 | 1,620 | 60 | 34.47 | 32.70 | 33.00 | 33.00 |
| Web | Original | 3 | 106.20 | 336.10 | 1,611 | 60 | 34.66 | 32.50 | 33.00 | 33.00 |
| Web | Port | 3 | 113.33 | 331.00 | 1,663 | 60 | 34.02 | 31.80 | 33.10 | 33.10 |
| Desktop | Original | 1 | — | — | 1,249 | 60 | 18.03 | 16.10 | 23.00 | 23.00 |
| Desktop | Port | 1 | — | — | 1,322 | 60 | 18.70 | 16.70 | 25.70 | 25.70 |
| Desktop | Port | 2 | — | — | 1,321 | 60 | 17.98 | 15.90 | 25.00 | 25.00 |
| Desktop | Original | 2 | — | — | 1,271 | 60 | 18.08 | 16.30 | 22.50 | 22.50 |
| Desktop | Original | 3 | — | — | 1,268 | 60 | 18.10 | 16.40 | 22.00 | 22.00 |
| Desktop | Port | 3 | — | — | 1,362 | 30 | 18.05 | 16.00 | 25.40 | 25.40 |

### Offline exports

| Host | Build | Trial | First ms | Second ms | Bytes | SHA-256 if both exports match |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | 4,357.50 | 4,244.00 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Web | Port | 1 | 3,824.90 | 3,608.90 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Web | Port | 2 | 3,755.60 | 3,673.40 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Web | Original | 2 | 4,304.70 | 4,247.70 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Web | Original | 3 | 4,313.20 | 4,261.50 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Web | Port | 3 | 3,712.90 | 3,696.80 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Original | 1 | 4,535.30 | 4,427.10 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Port | 1 | 3,834.30 | 3,753.10 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Port | 2 | 3,882.70 | 3,850.90 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Original | 2 | 4,521.20 | 4,513.60 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Original | 3 | 4,513.20 | 4,505.10 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Port | 3 | 3,907.30 | 3,761.60 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |

### Completion and export parity

Snapshot shows the harness flag, which can survive an export failure. The two clean columns above also require an intact final report.

| Host | Build | Trial | Snapshot | Matching WAVs | Reduced quality | Observed problems |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | — | Yes | 0 | — |
| Web | Port | 1 | — | Yes | 0 | — |
| Web | Port | 2 | — | Yes | 0 | — |
| Web | Original | 2 | — | Yes | 0 | — |
| Web | Original | 3 | — | Yes | 0 | — |
| Web | Port | 3 | — | Yes | 0 | — |
| Desktop | Original | 1 | — | Yes | 0 | — |
| Desktop | Port | 1 | — | Yes | 0 | — |
| Desktop | Port | 2 | No | Yes | 0 | startup checks |
| Desktop | Original | 2 | — | Yes | 0 | — |
| Desktop | Original | 3 | — | Yes | 0 | — |
| Desktop | Port | 3 | — | Yes | 0 | — |

All 24 valid exports have the same digest.

### Matching builds

| Host | Arm | Version | Assets | Layout | Native audio |
| --- | ---: | ---: | ---: | ---: | ---: |
| browser | baseline | 159.0.8154.6 | 47efaee617bebc | 98d89fedeca5ab | b67ce88b3baf0d |
| browser | feature | 159.0.8154.6 | f253cb76922bb1 | 98d89fedeca5ab | 11491e72b9da18 |
| desktop | baseline | 45.7.0 / 156.0.8078.129 | 47efaee617bebc | 88dee27a60ffd3 | b67ce88b3baf0d |
| desktop | feature | 45.7.0 / 156.0.8078.129 | f253cb76922bb1 | 88dee27a60ffd3 | 11491e72b9da18 |

## Three forced requests for more lead

[Six browser trials](runs/port-steps-browser.jsonl.gz) · [Six desktop trials](runs/port-steps-desktop.jsonl.gz)

Each column reads **original / port**. The first two columns count runs passing the checks from startup or during steady playback, respectively. Both require two matching exports, complete checks, intact capture and a verified exit from the workload. Masked starts count as unverified. Times and process measurements are medians of three trials per arm. Each trial includes two offline exports. The export column takes the median of those two times within each trial first.

| Host | From start | Steady | CPU % | RSS MiB | Reply p99 ms | Margin p5 ms | Editor p95 ms | Export ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | 3/3 / 3/3 | 3/3 / 3/3 | 107.91 / 115.99 | 1,612 / 1,673 | 12.40 / 15.10 | 37.33 / 37.33 | 32.40 / 32.00 | 4,198 / 3,538 |
| Desktop | 3/3 / 3/3 | 3/3 / 3/3 | — / — | 1,286 / 1,356 | 16.10 / 16.00 | 42.67 / 42.67 | 16.80 / 16.50 | 4,400 / 3,663 |

### Paired changes

The port ran second, first and second. Changes subtract the original within each pair. The median appears in parentheses. A dash means the measurement was unavailable or a process joined or left during CPU accounting.

| Host | Metric | Trial 1 / 2 / 3 (median) |
| --- | ---: | ---: |
| Web | CPU points | 9.75 / 5.05 / 9.19 (9.19) |
| Web | MiB | 57.86 / 96.72 / 47.89 (57.86) |
| Web | Reply p99 ms | 3.50 / 0.00 / 2.80 (2.80) |
| Web | Margin p5 ms | 0.00 / 5.33 / 0.00 (0.00) |
| Web | Editor p95 ms | -0.40 / -0.40 / -0.80 (-0.40) |
| Web | Export ms | -555.50 / -667.70 / -642.55 (-642.55) |
| Desktop | CPU points | — / — / — (incomplete) |
| Desktop | MiB | 55.50 / 61.36 / 70.34 (61.36) |
| Desktop | Reply p99 ms | 0.40 / -2.50 / -2.00 (-2.00) |
| Desktop | Margin p5 ms | 0.00 / 0.00 / 0.00 (0.00) |
| Desktop | Editor p95 ms | -0.00 / 0.60 / -0.30 (-0.00) |
| Desktop | Export ms | -761.40 / -707.15 / -731.70 (-731.70) |

### Signal delivery

| Host | Build | Trial | From start | Steady | Seconds | Requests | Replies | Late replies | Missing | Duplicates | Late PCM | Skipped |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | Yes | Yes | 11.08 | 66,752 | 66,752 | 0 | 0 | 0 | 0 | 0 |
| Web | Port | 1 | Yes | Yes | 11.07 | 66,688 | 66,688 | 0 | 0 | 0 | 0 | 0 |
| Web | Port | 2 | Yes | Yes | 11.08 | 66,688 | 66,688 | 0 | 0 | 0 | 0 | 0 |
| Web | Original | 2 | Yes | Yes | 11.08 | 66,688 | 66,688 | 0 | 0 | 0 | 0 | 0 |
| Web | Original | 3 | Yes | Yes | 11.11 | 66,880 | 66,880 | 0 | 0 | 0 | 0 | 0 |
| Web | Port | 3 | Yes | Yes | 11.11 | 66,816 | 66,816 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Original | 1 | Yes | Yes | 11.07 | 66,624 | 66,624 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Port | 1 | Yes | Yes | 11.06 | 66,624 | 66,624 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Port | 2 | Yes | Yes | 11.06 | 66,624 | 66,624 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Original | 2 | Yes | Yes | 11.09 | 66,816 | 66,816 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Original | 3 | Yes | Yes | 11.09 | 66,816 | 66,816 | 0 | 0 | 0 | 0 | 0 |
| Desktop | Port | 3 | Yes | Yes | 11.10 | 66,816 | 66,816 | 0 | 0 | 0 | 0 | 0 |

### Clocks and failures

| Host | Build | Trial | Start XRUNs | Play XRUNs | Drain XRUNs | Lost | Missed callbacks | Min lead ms | Max lead ms | First plan ms | Reply p99 ms | Margin p5 ms | Gap p99 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | 0 | 0 | 0 | 0 | — | 40 | 40 | 3.50 | 12.40 | 37.33 | 14.90 |
| Web | Port | 1 | 0 | 0 | 0 | 0 | — | 40 | 40 | 6.90 | 15.90 | 37.33 | 15.50 |
| Web | Port | 2 | 0 | 0 | 0 | 0 | — | 40 | 40 | 8.50 | 14.30 | 42.67 | 14.50 |
| Web | Original | 2 | 0 | 0 | 0 | 0 | — | 40 | 40 | 5.40 | 14.30 | 37.33 | 14.40 |
| Web | Original | 3 | 0 | 0 | 0 | 0 | — | 40 | 40 | 9.00 | 12.30 | 37.33 | 14.30 |
| Web | Port | 3 | 0 | 0 | 0 | 0 | — | 40 | 40 | 6.40 | 15.10 | 37.33 | 14.70 |
| Desktop | Original | 1 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 7.60 | 16.10 | 42.67 | 15.90 |
| Desktop | Port | 1 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 8.10 | 16.50 | 42.67 | 14.50 |
| Desktop | Port | 2 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 9.60 | 13.10 | 42.67 | 14.60 |
| Desktop | Original | 2 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 9.30 | 15.60 | 42.67 | 15.90 |
| Desktop | Original | 3 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 2.20 | 18.00 | 42.67 | 14.60 |
| Desktop | Port | 3 | 0 | 0 | 0 | 0 | 0 | 40 | 40 | 8.10 | 16.00 | 42.67 | 15.60 |

### Capture integrity

| Host | Build | Trial | Input blocks | Reads | Bad reads or gaps | Underflows | Overflows | Queue p95 ms | Restarts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | 1,068 | 1,067 | 0 | 0 | 0 | 38.70 | 0 |
| Web | Port | 1 | 1,067 | 1,067 | 0 | 0 | 0 | 38.70 | 0 |
| Web | Port | 2 | 1,067 | 1,067 | 0 | 0 | 0 | 38.30 | 0 |
| Web | Original | 2 | 1,067 | 1,066 | 0 | 0 | 0 | 38.40 | 0 |
| Web | Original | 3 | 1,069 | 1,070 | 0 | 0 | 0 | 38.60 | 0 |
| Web | Port | 3 | 1,069 | 1,069 | 0 | 0 | 0 | 38.80 | 0 |
| Desktop | Original | 1 | 1,066 | 1,066 | 0 | 0 | 0 | 42.50 | 0 |
| Desktop | Port | 1 | 1,067 | 1,067 | 0 | 0 | 0 | 36.40 | 0 |
| Desktop | Port | 2 | 1,066 | 1,066 | 0 | 0 | 0 | 43.70 | 0 |
| Desktop | Original | 2 | 1,068 | 1,068 | 0 | 0 | 0 | 45.20 | 0 |
| Desktop | Original | 3 | 1,069 | 1,069 | 0 | 0 | 0 | 35.80 | 0 |
| Desktop | Port | 3 | 1,071 | 1,070 | 0 | 0 | 0 | 38.40 | 0 |

### Editing and process cost

| Host | Build | Trial | CPU % | Other CPU % | RSS MiB | Final Hz | UI p95 ms | Editor p95 ms | Editor p99 ms | Max editor ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | 107.91 | 387.40 | 1,610 | 60 | 34.15 | 32.40 | 32.70 | 32.70 |
| Web | Port | 1 | 117.66 | 435.00 | 1,668 | 60 | 34.13 | 32.00 | 32.80 | 32.80 |
| Web | Port | 2 | 114.00 | 339.30 | 1,709 | 60 | 34.27 | 32.00 | 32.40 | 32.40 |
| Web | Original | 2 | 108.94 | 350.70 | 1,612 | 60 | 34.43 | 32.40 | 32.80 | 32.80 |
| Web | Original | 3 | 106.80 | 312.40 | 1,626 | 60 | 34.06 | 32.50 | 32.70 | 32.70 |
| Web | Port | 3 | 115.99 | 360.70 | 1,673 | 60 | 34.30 | 31.70 | 33.80 | 33.80 |
| Desktop | Original | 1 | — | — | 1,311 | 60 | 18.82 | 16.80 | 23.80 | 23.80 |
| Desktop | Port | 1 | — | — | 1,367 | 60 | 18.89 | 16.80 | 22.30 | 22.30 |
| Desktop | Port | 2 | — | — | 1,318 | 60 | 18.15 | 16.40 | 24.80 | 24.80 |
| Desktop | Original | 2 | — | — | 1,257 | 60 | 17.69 | 15.80 | 22.70 | 22.70 |
| Desktop | Original | 3 | — | — | 1,286 | 60 | 19.32 | 16.80 | 23.20 | 23.20 |
| Desktop | Port | 3 | — | — | 1,356 | 60 | 18.23 | 16.50 | 23.50 | 23.50 |

### Offline exports

| Host | Build | Trial | First ms | Second ms | Bytes | SHA-256 if both exports match |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | 4,230.00 | 4,166.50 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Web | Port | 1 | 3,667.20 | 3,618.30 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Web | Port | 2 | 3,605.20 | 3,471.10 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Web | Original | 2 | 4,250.00 | 4,161.70 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Web | Original | 3 | 4,196.00 | 4,115.40 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Web | Port | 3 | 3,523.80 | 3,502.50 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Original | 1 | 4,437.10 | 4,375.70 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Port | 1 | 3,709.10 | 3,580.90 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Port | 2 | 3,730.70 | 3,655.50 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Original | 2 | 4,454.60 | 4,345.90 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Original | 3 | 4,404.00 | 4,386.20 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |
| Desktop | Port | 3 | 3,737.00 | 3,589.80 | 3,356,944 | 28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772 |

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

### Requested lead changes

| Host | Build | Trial | Three requests | Requested ms at elapsed ms | Last observed ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Web | Original | 1 | Yes | 40.0 → 50.0 at 2,224 / 40.0 → 50.0 at 4,528 / 40.0 → 50.0 at 7,110 | 40.0 |
| Web | Port | 1 | Yes | 40.0 → 50.0 at 2,198 / 40.0 → 50.0 at 4,502 / 40.0 → 50.0 at 7,062 | 40.0 |
| Web | Port | 2 | Yes | 40.0 → 50.0 at 2,219 / 40.0 → 50.0 at 4,523 / 40.0 → 50.0 at 7,083 | 40.0 |
| Web | Original | 2 | Yes | 40.0 → 50.0 at 2,185 / 40.0 → 50.0 at 4,745 / 40.0 → 50.0 at 7,049 | 40.0 |
| Web | Original | 3 | Yes | 40.0 → 50.0 at 2,220 / 40.0 → 50.0 at 4,524 / 40.0 → 50.0 at 7,084 | 40.0 |
| Web | Port | 3 | Yes | 40.0 → 50.0 at 2,165 / 40.0 → 50.0 at 4,725 / 40.0 → 50.0 at 7,029 | 40.0 |
| Desktop | Original | 1 | Yes | 40.0 → 50.0 at 2,229 / 40.0 → 50.0 at 4,534 / 40.0 → 50.0 at 7,093 | 40.0 |
| Desktop | Port | 1 | Yes | 40.0 → 50.0 at 2,242 / 40.0 → 50.0 at 4,546 / 40.0 → 50.0 at 7,105 | 40.0 |
| Desktop | Port | 2 | Yes | 40.0 → 50.0 at 2,211 / 40.0 → 50.0 at 4,514 / 40.0 → 50.0 at 7,096 | 40.0 |
| Desktop | Original | 2 | Yes | 40.0 → 50.0 at 2,211 / 40.0 → 50.0 at 4,514 / 40.0 → 50.0 at 7,075 | 40.0 |
| Desktop | Original | 3 | Yes | 40.0 → 50.0 at 2,204 / 40.0 → 50.0 at 4,506 / 40.0 → 50.0 at 7,066 | 40.0 |
| Desktop | Port | 3 | Yes | 40.0 → 50.0 at 2,251 / 40.0 → 50.0 at 4,554 / 40.0 → 50.0 at 7,114 | 40.0 |

All 24 valid exports have the same digest.

### Matching builds

| Host | Arm | Version | Assets | Layout | Native audio |
| --- | ---: | ---: | ---: | ---: | ---: |
| browser | baseline | 159.0.8154.6 | 47efaee617bebc | 98d89fedeca5ab | b67ce88b3baf0d |
| browser | feature | 159.0.8154.6 | f253cb76922bb1 | 98d89fedeca5ab | 11491e72b9da18 |
| desktop | baseline | 45.7.0 / 156.0.8078.129 | 47efaee617bebc | 88dee27a60ffd3 | b67ce88b3baf0d |
| desktop | feature | 45.7.0 / 156.0.8078.129 | f253cb76922bb1 | 88dee27a60ffd3 | 11491e72b9da18 |
