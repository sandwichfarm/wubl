# Where the playback work went

These comparisons use the [same host and checkouts](method.md) as the song measurements. They isolate one operation at a time. Improvements overlap, so adding them together would overstate the change to a whole project.

## Instrument and effect CPU

Each row shows median process CPU time in milliseconds for 480 stereo blocks at 48 kHz. Five trials alternate which build runs first. Before timing, the [device fixture](../../../tests/bench/sweep/envelope.mjs) compares the hashes of every stereo sample. All 42 comparisons, including 44.1 kHz and 96 kHz, produced equal hashes. The [individual times and hashes](runs/dsp.jsonl) cover the default patches, expressive changes, the bass and drum insert settings, overlapping drum voices and idle tails.

| Module and patch | Main (ms) | Candidate (ms) | CPU saved |
|---|---:|---:|---:|
| Poly | 89.26 | 54.78 | 38.6% |
| Poly with changing controls | 119.21 | 75.77 | 36.4% |
| Poly bass | 106.26 | 56.20 | 47.1% |
| Keys | 51.53 | 48.26 | 6.3% |
| Keys with changing controls | 79.66 | 75.76 | 4.9% |
| Drums | 30.27 | 19.39 | 35.9% |
| Drums with overlapping hits | 70.79 | 58.79 | 17.0% |
| Drums idle | 7.02 | 0.50 | 92.9% |
| Dust | 17.35 | 12.32 | 29.0% |
| Saturate | 226.94 | 118.88 | 47.6% |
| Reverb | 11.64 | 8.57 | 26.4% |
| Delay | 5.90 | 4.58 | 22.4% |
| Tape | 24.43 | 10.97 | 55.1% |
| Tape with wow and flutter at zero | 21.07 | 5.41 | 74.3% |

Poly caches tuning and envelope coefficients and computes only the filter output it uses. A silent sub oscillator still advances its phase. Keys keeps local voice state during rendering. Drums skips inactive voices while keeping the order of the active voices and seeded noise draws. Noise uses signed 32-bit operations. Saturate uses polyphase interpolation at the same oversampling factor. Reverb keeps its delay lines in one allocation. Delay advances its circular indices with a conditional wrap. Tape keeps its modulation phase even when the depth is zero.

## Planning and live input

Each scheduler row is the median elapsed time of five trials for 1,000 blocks across 64 tracks. The [planner fixture](../../../tests/bench/sweep/planner.mjs) hashes the note, lock, automation and transport event stream before timing. Each pair matched. Binary searches locate the active regions and note ranges. The scheduler reuses sorted event data and merges automation without walking every point in the song on every block.

| Workload per track | Main (ms) | Candidate (ms) |
|---|---:|---:|
| 16 notes, 1 region | 13.02 | 8.72 |
| 16 notes, 512 regions, 2,048 automation points | 546.99 | 38.91 |
| 2,048 notes, 1 region | 374.26 | 8.26 |

The [live input FIFO](../../../tests/bench/sweep/fifo.mjs) took **36.93 → 2.63 ms** for 20,000 push and take operations, measured as the median of five trials. A separate 1,200-step sequence checked variable-length input, output samples, retained reads at the same frame and overrun and underrun counts. The candidate copies stereo spans into the caller's output buffer. This test excludes microphone and operating system latency.

## Native mixing

The [Rust fixture](../../../tests/bench/sweep/native-mixer.rs) feeds both release mixers the same stereo data. It measures the mix loop in isolation. The 48 kHz trial uses 128 frames per callback. The other rates vary callback lengths. All [105 paired observations](runs/mixer.jsonl) match on sample counts, callback counts and the checksum of the stereo sample bits.

| Rate | Active rings | Main p50 → candidate p50, µs | Main p99 → candidate p99, µs | Elapsed time saved |
|---|---:|---:|---:|---:|
| 44.1 kHz | 64 | 9.625 → 3.750 | 42.750 → 16.333 | 63.3% |
| 48 kHz | 0 | 5.583 → 0.584 | 6.917 → 0.792 | 89.4% |
| 48 kHz | 8 | 5.916 → 0.959 | 7.583 → 1.292 | 84.3% |
| 48 kHz | 32 | 7.125 → 1.750 | 9.167 → 2.583 | 75.5% |
| 48 kHz | 64 | 8.541 → 2.917 | 11.083 → 4.458 | **65.0%** |
| 48 kHz | 73 | 9.083 → 3.167 | 12.041 → 4.875 | 64.2% |
| 96 kHz | 64 | 4.541 → 1.917 | 20.584 → 8.500 | 60.6% |

Each percentile is the median of seven per-run values. Time saved is the median of the seven paired changes in total elapsed time. The 73 rings include the returns and master. End-to-end callback timing, process CPU and onset time are in the [packaged comparison](../../native/benchmarks.md).

See [reproduction commands](../../../tests/bench/sweep/README.md#isolated-dsp-and-scheduling-costs) and [full song results](README.md).
