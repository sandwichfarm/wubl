# Where the playback work went

These comparisons use the [same host and checkouts](method.md) as the song measurements. They isolate one operation at a time. Improvements overlap, so adding them together would overstate the change to a whole project.

## Integrated device comparison

The [integrated build](https://github.com/sandwichfarm/wubl/commit/d757f355ec3651b5fc895b8c4651c9a24146c951) produced the same stereo sample bytes as [main](https://github.com/sandwichfarm/wubl/commit/9442e803b1b7b071d1c3c1cadf700a9481d9b35e) in **all 66 comparisons**. The [fixture](../../../tests/bench/sweep/envelope.mjs) hashes 480 stereo blocks of 512 frames for each patch and rate, then alternates the order of nine timed trials per build. The table gives median Node process CPU time in milliseconds at 48 kHz and the reduction at all three sample rates. See the [complete timings and hashes](runs/dsp-integrated.jsonl.gz).

| Patch | Main ms | Integrated ms | Saved at 44.1 kHz | At 48 kHz | At 96 kHz |
| --- | ---: | ---: | ---: | ---: | ---: |
| Poly | 88.60 | 44.00 | 50.2% | 50.3% | 49.9% |
| Poly expressive | 117.20 | 70.28 | 39.5% | 40.0% | 38.8% |
| Poly bass | 103.04 | 53.36 | 47.8% | 48.2% | 48.1% |
| Poly strikes | 92.83 | 50.00 | 45.9% | 46.1% | 44.4% |
| Poly unison | 111.63 | 53.55 | 51.3% | 52.0% | 51.5% |
| Acid | 11.51 | 11.07 | 1.3% | 3.8% | 0.8% |
| Acid expressive | 11.79 | 11.40 | 0.3% | 3.3% | 4.1% |
| Acid steady | 17.51 | 15.47 | 11.5% | 11.7% | 9.9% |
| Acid filter | 9.43 | 9.22 | 4.0% | 2.2% | 4.1% |
| Acid glide | 18.22 | 18.22 | 0.8% | 0.0% | 1.0% |
| Drums | 29.97 | 19.18 | 36.2% | 36.0% | 34.9% |
| Drums pile | 70.82 | 58.65 | 16.7% | 17.2% | 14.2% |
| Drums idle | 7.32 | 0.31 | 95.5% | 95.8% | 93.9% |
| Keys | 51.25 | 47.61 | 6.6% | 7.1% | 9.5% |
| Keys expressive | 80.28 | 75.89 | 4.1% | 5.5% | 6.8% |
| Dust | 16.98 | 11.62 | 31.2% | 31.6% | 34.6% |
| Saturate | 226.84 | 96.51 | 57.2% | 57.5% | 56.9% |
| Saturate static | 223.34 | 91.28 | 59.0% | 59.1% | 59.0% |
| Tape | 24.32 | 11.03 | 55.7% | 54.6% | 51.2% |
| Tape static | 20.97 | 5.46 | 73.5% | 74.0% | 73.8% |
| Reverb | 11.40 | 8.51 | 24.4% | 25.4% | 25.9% |
| Delay | 5.92 | 4.53 | 25.3% | 23.5% | 26.4% |

Acid glide at 48 kHz took 18.22 ms on both builds. Small changes of a few percent can vary between runs. The idle drum test isolates the silence after all voices have finished. The song tests count each expected drum reply whether or not a voice is sounding.

To reproduce, set `main` and `candidate` to the checkout roots containing the device sources and installed dependencies. Use the same harness for both.

```sh
for test in poly:default poly:expressive poly:bass poly:strikes poly:unison \
  acid:default acid:expressive acid:steady acid:filter acid:glide \
  drums:default drums:pile drums:idle keys:default keys:expressive dust:default \
  fx-saturate:default fx-saturate:static fx-tape:default fx-tape:static \
  fx-reverb:default fx-delay:default; do
  DEVICE="${test%:*}" PATCH="${test#*:}" TRIALS=9 \
    node tests/bench/sweep/envelope.mjs "$main" "$candidate"
done
```

## Instrument and effect CPU

The first playback build provides the earlier comparison below. Each row shows median process CPU time in milliseconds for 480 stereo blocks at 48 kHz. Five trials alternate which build runs first. Before timing, the [device fixture](../../../tests/bench/sweep/envelope.mjs) compares the hashes of every stereo sample. All 42 comparisons, including 44.1 kHz and 96 kHz, produced equal hashes. The [individual times and hashes](runs/dsp.jsonl) cover the default patches, expressive changes, the bass and drum insert settings, overlapping drum voices and idle tails.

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

## Oscillator retuning

A second [Poly and Acid change](https://github.com/sandwichfarm/wubl/commit/75225abcdfbace2c9a22322cc54ef4a044b9d88e) computes each Poly oscillator’s phase increment once per control tick. Acid uses a fixed increment when pitch is steady and continues the per-sample calculation during a glide. The calibration version changes with the Poly cost. The [30 comparisons](runs/oscillators.jsonl.gz) use the [preceding DSP](https://github.com/sandwichfarm/wubl/commit/e4dc2241ed51cace1ab29a9feb90987359aa524a) as the control. These gains are incremental to the first table.

Each row covers 480 stereo blocks at 48 kHz. Times are medians of nine runs. The last column is the median of the nine paired percentage changes in CPU time. Lower is better.

| Module and patch | Previous (ms) | Revised (ms) | CPU change |
|---|---:|---:|---:|
| Poly | 55.66 | 45.24 | −18.3% |
| Poly with changing controls | 78.48 | 73.94 | −4.9% |
| Poly bass | 56.50 | 54.25 | −4.3% |
| Poly unison | 75.71 | 54.53 | −27.4% |
| Poly repeated attacks | 60.54 | 50.37 | −17.4% |
| Acid | 11.77 | 11.40 | −2.1% |
| Acid with changing controls | 11.99 | 11.88 | −0.3% |
| Acid with steady pitch | 18.50 | 16.08 | −13.6% |
| Acid with filter changes | 10.24 | 9.46 | −7.6% |
| Acid with glide | 18.74 | 18.89 | +1.7% |

The improvement is clearest on Poly unison and steady Acid notes. The glide result was slightly slower. Caching pitch on every sample made glides more expensive in earlier experiments, so only a pitch already at its target on entry takes the fast path. Before timing, the fixture required identical stereo hashes for all ten patches at each of 44.1, 48 and 96 kHz. Separate tests check the first changed sample during retuning, including release, legato, unison detune and a muted sub oscillator returning mid-note.

## Saturate interpolation

A [second change](https://github.com/sandwichfarm/wubl/commit/8cb8890cf7da859abfdef8eec2231f16e2b75405) reads the input history once for all four interpolation phases. It keeps the oversampling factor, filter coefficients, accumulation order, curve calls and output delay. The [stateful curve test](../../../packages/device/test/dsp-more.test.ts) checks the sequence against explicit zero insertion through repeated ring wraps.

The [six comparisons](runs/saturate.jsonl.gz) use the [first polyphase implementation](https://github.com/sandwichfarm/wubl/commit/bf06092e906d5cbfbf60b39a5a00d4518f13df9c) as the control. At 48 kHz, median CPU time per 480 stereo blocks fell from **117.39 to 97.10 ms** with automation and from **110.63 to 91.42 ms** with fixed controls. Across 44.1, 48 and 96 kHz, median paired savings ranged from 16.7% to 17.7%. All 54 pairs used less CPU. Each setting produced a distinct stereo hash and both versions agreed on every hash.

The first development fixture applied automation in both runs. The [corrected fixture](../../../tests/bench/sweep/envelope.mjs) rejects unknown patches. Use `DEVICE=fx-saturate` with `PATCH=default` for changing curve type, drive, mix and tone or `PATCH=static` for unchanged controls. These incremental figures use only the rerun after that correction.

## Planning and live input

Each scheduler row is the median elapsed time of five trials for 1,000 blocks across 64 tracks. The [planner fixture](../../../tests/bench/sweep/planner.mjs) hashes the note, lock, automation and transport event stream before timing. Each pair matched. Binary searches locate the active regions and note ranges. The scheduler reuses sorted event data and merges automation without walking every point in the song on every block.

| Workload per track | Main (ms) | Candidate (ms) |
|---|---:|---:|
| 16 notes, 1 region | 13.02 | 8.72 |
| 16 notes, 512 regions, 2,048 automation points | 546.99 | 38.91 |
| 2,048 notes, 1 region | 374.26 | 8.26 |

The [live input FIFO](../../../tests/bench/sweep/fifo.mjs) took **36.93 → 2.63 ms** for 20,000 push and take operations, measured as the median of five trials. A separate 1,200-step sequence checked variable-length input, output samples, retained reads at the same frame and overrun and underrun counts. The candidate copies stereo spans into the caller's output buffer. This test excludes microphone and operating system latency.

## PCM transfer and validation

The [PCM fixture](../../../tests/bench/sweep/pcm.mjs) renders to a local MessageChannel with a queue of up to 32 stereo blocks. Each block contains 512 frames. Each number is the median renderer thread time in milliseconds over [six trials per configuration](runs/pcm.jsonl). The middle column isolates the sender by keeping the old validation loop.

| Binary and encoding | Main | Reuse scratch | Reuse scratch and validate in place |
|---|---:|---:|---:|
| Headless shell, 12,000 f32 | 116.17 | 106.96 | 51.47 |
| Full Chromium, 12,000 f32 | 118.38 | 106.02 | 53.90 |
| Headless shell, 1,500 i16b64 | 63.42 | — | 57.27 |
| Full Chromium, 1,500 i16b64 | 63.57 | — | 57.37 |

Each f32 trial avoided 12,000 allocations and 49,152,000 bytes of explicit copying before the structured clone. The browser still snapshots each message. Both paths delivered every block in order with the expected stereo markers. The encoded fallback stayed within one 16-bit step. Retaining consumers still get their own PCM arrays. This fixture excludes the shell and sandbox hops.

### 16-bit fallback

Some devices negotiate `i16b64`. Both ends now use typed-array base64 methods where available, avoiding intermediate binary strings and a byte loop. Older browsers retain the string conversion. Studio uses the same encoder for effect input and sidechain blocks as the devices use for output. Clipping, rounding, wire format and the default f32 route are unchanged.

In a [second comparison](runs/codec.jsonl.gz), both builds used the same block validator and the same device core. Each of the 18 pairs delivered 1,500 blocks per build in order, within the same sample tolerance. The byte-array path took less renderer CPU time in all 18 pairs. These are isolated codec and message costs. They do not predict the total speedup for a song.

| Median thread time, nine trials per browser | Binary string | Byte array | Change |
|---|---:|---:|---:|
| Headless shell | 57.02 ms | 11.50 ms | −79.8% |
| Full Chromium | 58.59 ms | 11.33 ms | −80.7% |

To repeat, use a checkout at [8cb8890](https://github.com/sandwichfarm/wubl/commit/8cb8890cf7da859abfdef8eec2231f16e2b75405) with dependencies installed as `$previous`. Run each command separately in the updated checkout.

```sh
PCM_CODEC=1 TRIALS=9 node tests/bench/sweep/pcm.mjs "$previous"
PCM_CODEC=1 TRIALS=9 CHANNEL=chromium node tests/bench/sweep/pcm.mjs "$previous"
```

### Preparing render requests

When a block has no automation or live parameter changes, all its effect chains can share an empty event list. The host also constructs the render request once and fills only the fields needed for recording, export, effect input or sidechain audio.

The [27 observations](runs/render-requests.jsonl.gz) compare three variants on top of [e4dc224](https://github.com/sandwichfarm/wubl/commit/e4dc2241ed51cace1ab29a9feb90987359aa524a). `prod12` is the control. `routeFast16` constructs one message. `routeEco16` also skips empty per-chain arrays. These experiments used the original PCM encoder. All 827,328 requested replies arrived. Every trial started cleanly with a 40 ms lock, full quality and 64 active devices on 32 tracks.

| Seven-second trials, three per build | Control | One message | Also share empty lists |
|---|---:|---:|---:|
| Headless main thread, ms/s | 520.3 | 519.7 | 515.5 |
| Chromium main thread, ms/s | 248.6 | 257.4 | 248.9 |
| Headless process CPU | 71.3% | 71.3% | 69.6% |
| Chromium process CPU | 95.5% | 97.3% | 96.2% |

The table shows medians by variant. Within each trial, the combined change used less renderer time and process CPU than the control in five of six pairs. The median paired difference in main-thread time was −12.8 ms/s in the headless shell and −2.4 ms/s in Chromium. Three additional 1.15-second allocation profiles per variant in Chromium measured 20.26, 19.49 and 19.23 MB/s of sampled allocation respectively. The short profiles had incomplete process snapshots, so their CPU figures are excluded. The differences are small. The results support avoiding redundant allocations and give no evidence of a higher module ceiling on their own.

## Piano roll

The [piano-roll fixture](../../../tests/bench/sweep/roll.mjs) measures the time from page selection through forced layout with playback stopped. Each run cycles through four pages of a 2,048-note clip and records 32 changes after four warmups. The [12 observations](runs/roll.jsonl) match on note and page counts and the number of visible notes at each change.

| Chromium binary | Median p50, main → candidate | Median p95, main → candidate |
|---|---:|---:|
| Headless shell | 22.7 → 10.8 ms | 38.2 → 13.7 ms |
| Full Chromium | 22.7 → 11.0 ms | 39.9 → 13.6 ms |

The roll now reuses the visible buttons on page changes. Clip edits no longer invalidate unchanged note grids, meter values, gain tables or device mounts. The p95s improved on both binaries, although selecting a page and forcing layout can still take more than the studio's eight-millisecond main-thread target.

## Timeline playhead

The [timeline test](../../../tests/bench/sweep/timeline.mjs) measures the Svelte update cost with 1,024 regions mounted. It advances the playhead 32 times per batch and lets the reactive work flush between changes. After four warmup batches, each run records 32 batches. Three matched trials on each browser used the same regions and tick values. The test checks the final tick and position within 0.51 device pixels after each batch, outside the timer.

| Time per batch | Median p50, main → candidate | Median p95, main → candidate |
|---|---:|---:|
| Headless shell | 14.6 → 0.2 ms | 15.6 → 0.3 ms |
| Full Chromium | 12.9 → 0.2 ms | 13.6 → 0.4 ms |

The playhead can now move without reading every region to recalculate the song bounds. The [individual times](runs/timeline.jsonl) cover only the updates. Playback is stopped, and the timer excludes the geometry check and the next paint. These are batch costs. The live editor study measures the time to switch views while rendering audio.

## Clip launcher

The Groove grid used 64 tracks, 16 scenes and two populated slots per track. Each sample updates fractional progress 32 times while all 1,024 cells are mounted. Between samples the fixture changes the active and queued slots on every track and checks for stale highlights on stop. The new grid compares integer slots once per track and reads progress only from the active cell. Compared with the [project replacement build](https://github.com/sandwichfarm/wubl/commit/e4dc2241ed51cace1ab29a9feb90987359aa524a), the only code change in this comparison was in Groove.

| Chromium | Median batch ms | p95 batch ms |
|---|---:|---:|
| Headless shell | 11.8 → 2.2 | 12.9 → 3.1 |
| Full binary | 11.5 → 2.2 | 12.6 → 3.2 |

These are medians across three paired trials per browser. The [raw samples](runs/groove.jsonl.gz) include all 32 measured batches per trial after four warmups. The fixture checks that all 64 progress values and both sets of highlights agree with the display state. The audio transport stays stopped during these measurements.

## Tracker

The [paired Tracker trials](runs/tracker.jsonl.gz) update 64 tracks with three simultaneous notes per track. Each of the 32 measured batches changes playback progress 32 times with 528 visible cells. The fixture checks the play row on every mounted lane, switches scenes, stops playback, scrolls, changes the selected track and opens a unique region in the bottom editor. It uses the same [starting build](https://github.com/sandwichfarm/wubl/commit/e4dc2241ed51cace1ab29a9feb90987359aa524a) as Groove with only the Tracker component changed.

| Chromium | Median batch ms | p95 batch ms |
|---|---:|---:|
| Headless shell | 2.9 → 0.3 | 3.1 → 0.4 |
| Full binary | 2.9 → 0.3 | 3.0 → 0.4 |

Each result is the median of three trials. Recalculating only the integer row per track brought the median to 1.4 ms in both browsers. Updating just the outgoing and incoming highlighted cells brought it to 0.3 ms. The retained markers belong to the visible rows, so long clips can scroll without accumulating an entry for every row visited.

## Track and master meters

During playback in Groove, changing meter height triggered layout work about 60 times a second. Moving a full-height fill behind the meter's clipping edge lets the browser reuse the layout. The fill now follows each measured level directly, including when pressure lowers the visual refresh target.

Each row compares the [height version](https://github.com/sandwichfarm/wubl/commit/e4dc2241ed51cace1ab29a9feb90987359aa524a) with only the meter changed. The [24 runs](runs/meters.jsonl.gz) also include main and a variant with a 60 ms transform transition. Each used the same 64-module song, a 40 ms lock and ten measured seconds. Values are medians of three trials per browser and variant.

| Chromium | Layouts/s | Layout ms/s | Style ms/s | Main thread ms/s | Reply p99 ms |
|---|---:|---:|---:|---:|---:|
| Headless shell | 60.0 → 9.1 | 11.77 → 1.27 | 12.69 → 4.48 | 661 → 610 | 12.9 → 12.3 |
| Full binary | 60.0 → 7.9 | 11.65 → 1.17 | 13.47 → 5.07 | 388 → 347 | 10.6 → 9.7 |

All 24 runs played cleanly from Play, with zero missing or late module replies. The transition variant had a similar layout cost, but style work rose to 18.88 and 17.48 ms/s. Its main-thread cost was similar in the shell and lower in full Chromium. Direct updates avoid extra animation frames at a reduced refresh target.

The [probe](../../../tests/bench/sweep/groove.mjs) checked the commanded levels and accessible values on all 34 bars after each run. A [browser test](../../../tests/e2e/performance.mjs) also checks the actual visible height and clipping color at silence, intermediate levels and full scale on the track and master meters.

## Recorded waveform

During playback, the recording editor saves just the columns under the cursor. Moving the cursor restores those pixels before painting the new line. An edit, a new take, a resize or a restored drawing context invalidates the saved pixels. The growing waveform for a recording still updates from the incoming samples.

The [Record fixture](../../../tests/bench/sweep/record.mjs) measures 32 batches of 32 drawing calls on a synthetic clip with microphone access disabled. At device scale 1, three paired trials per browser gave these median times per batch. These timings cover work submitted by the page. GPU completion and the audio callback are outside that measurement.

| Browser | Stationary cursor, ms | Moving cursor, ms |
|---|---:|---:|
| Headless Chromium | 3.6 → <0.1 | 18.5 → 0.4 |
| Full Chromium | 3.6 → <0.1 | 3.6 → 0.2 |

The [28 recordings of the test](runs/record.jsonl.gz) include a further pair per browser at scales 1.25, 1.5, 1.75 and 2. All 140 paired bitmap hashes matched across cursor movement, stop, gain, trim, resize, source replacement, live mode and reopening. In a separate odd-size test, the old drawing left color changes on a partially covered outer edge at the three fractional scales. The full-pixel background clears the residue. Neither version changed interior pixels after the playhead passed. Clipping a redraw to the cursor failed at 1.25×. A full-size backing canvas also passed but stored the entire waveform to update a two-pixel line.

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
