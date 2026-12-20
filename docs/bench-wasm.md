# ACID in wubl Studio

The [Web implementation](../devices/acid/) and [Rust port](../devices/acid-wasm/) receive the same notes through Kehto INC in the same production build. For this browser benchmark, Studio runs the Web guest in a frame and the WASM guest in a dedicated worker. The WASM projection is platform-neutral. The timings cover both complete integrations in Studio. They include scheduling, routing, serialization and synthesis, so a difference cannot be attributed to WebAssembly alone.

## Results

**At 32 tracks, rendering four seconds took 878.50 ms with Web and 393.90 ms with WASM.** Within those pairs, Web took a median of 2.21 times as long. WASM finished sooner in 24 of 24 pairs at 4–32 tracks.

With one instrument, the same render took 61.65 ms on Web and 60.25 ms on WASM. WASM finished sooner in 4 of 6 single-track pairs. A single block took an average of 0.073 ms to request and receive on Web and 0.085 ms on WASM. Opening and configuring all 32 instruments took 93.50 ms for Web and 232.75 ms for WASM.

All 384,000 preflight samples matched exactly. At every track count, the 12 four-second mixes had identical PCM digests. Across 240.6 seconds of live measurement the mixer reported 0 underruns for Web and 0 for WASM. Each window lasted about four seconds. The shared machine was 55.7% busy just before launch.

The tables use only the 60 trials run after merging upstream wubl changes, updating the projection bindings and pinning the shared WASM toolkit at `f68a2889`. The [initial run](bench-wasm-initial.json) and the [second run after two INC fixes](https://github.com/sandwichfarm/wubl/blob/c97384b5a2419a548da4f4a7b220cc1fd72267cd/docs/bench-wasm.json) are available separately with their build revisions.

[Raw trial records](bench-wasm.json) include checksums, timing distributions, host details and CPU load. Each row summarizes six trials. Times are medians, including the median of each trial's mean and nearest-rank percentiles. The two event counts are sums.

| Tracks | Guest | Ready (ms) | Mean round (ms) | p95 / p99 (ms) | Rounds > 10.67 ms | Live XRUNs | Render (ms) | × real time |
|---:|:---|---:|---:|---:|---:|---:|---:|---:|
| 1 | Web | 18.85 | 0.073 | 0.20 / 0.30 | 0 | 0 | 61.65 | 64.9 |
| 1 | WASM | 16.55 | 0.085 | 0.20 / 0.30 | 0 | 0 | 60.25 | 66.4 |
| 4 | Web | 21.55 | 0.287 | 0.50 / 0.85 | 0 | 0 | 136.00 | 29.4 |
| 4 | WASM | 34.35 | 0.136 | 0.20 / 0.40 | 0 | 0 | 62.55 | 64.0 |
| 8 | Web | 33.10 | 0.575 | 0.85 / 1.60 | 0 | 0 | 217.05 | 18.4 |
| 8 | WASM | 60.20 | 0.210 | 0.30 / 0.80 | 0 | 0 | 97.45 | 41.1 |
| 16 | Web | 62.15 | 1.188 | 1.65 / 3.45 | 0 | 0 | 432.80 | 9.2 |
| 16 | WASM | 119.70 | 0.453 | 0.75 / 1.80 | 0 | 0 | 202.25 | 19.8 |
| 32 | Web | 93.50 | 2.424 | 3.10 / 6.45 | 0 | 0 | 878.50 | 4.6 |
| 32 | WASM | 232.75 | 0.891 | 1.50 / 3.20 | 1 | 0 | 393.90 | 10.2 |

The paired ratios below divide each Web time by the adjacent WASM time for the same workload. Values above 1 mean the WASM trial finished sooner. Each ratio gives the median and the observed minimum and maximum. The ranges show variability over six pairs.

| Tracks | Ready | Mean round | Render | Faster WASM renders |
|---:|---:|---:|---:|---:|
| 1 | 1.15× (1.04–1.22) | 0.88× (0.78–1.05) | 1.02× (0.97–1.07) | 4 / 6 |
| 4 | 0.61× (0.55–0.70) | 2.31× (2.02–2.94) | 2.23× (2.11–2.39) | 6 / 6 |
| 8 | 0.57× (0.38–0.78) | 2.71× (2.39–2.92) | 2.15× (2.12–2.31) | 6 / 6 |
| 16 | 0.49× (0.48–0.68) | 2.65× (2.08–3.04) | 2.15× (1.08–2.42) | 6 / 6 |
| 32 | 0.40× (0.20–0.47) | 2.75× (1.32–3.01) | 2.21× (2.17–5.28) | 6 / 6 |

All trials are included. The renders of 413.0 ms on WASM at 16 tracks and 1,898.8 ms on Web at 32 tracks each took more than twice their group median. One workbench round exceeded the block duration. It took 11.4 ms on WASM at 32 tracks.

## Artifact sizes

| Local artifact | Web bytes | WASM bytes |
|---|---:|---:|
| Guest HTML or binary | 16,662 | 170,931 |
| Guest, gzip | 7,382 | 64,700 |
| Registry entry as JSON | 17,286 | 228,532 |
| Registry entry, gzip | 7,548 | 90,248 |

The WASM binary is 8.8 times as large after gzip. The registry also stores a manifest and uses base64 for binary data. The JSON rows serialize each local record separately, including HTML escaping for Web. All gzip figures use level 9 and exclude shared host code. Studio bundles many modules together, so its network transfer size will differ.

## Environment

The sample used an Apple M4 Max with 16 logical CPUs, Darwin 24.6.0 arm64, Node 26.14.0, Rust 1.99.1 and Playwright 1.65.1 with Chromium 159.0.8154.6. Studio at `5a889b44` loaded `index-BQ45vKtp.js` with Kehto snapshot `3024579d` and the WASM toolkit at `f68a2889`. The smallest observed browser timer step was 0.1 ms. Averaging many rounds can produce smaller values. Differences near the timer step warrant caution.

The machine was shared. System CPU utilization was 55.7% over the two seconds before launch and 37.3–94.9% per trial, including other processes. The one-minute load averages were 10.4–22.0. Each pair ran back to back to limit the effect of changes in background activity.

## Reproduce

Use the [experimental build prerequisites](wasm.md#try-it) with the measured revision, its lockfiles and the toolchain versions above. Run these commands from the repository root.

```sh
pnpm exec playwright install chromium
SOURCE_DATE_EPOCH=1797761887 pnpm build:wasm
shasum -a 256 devices/acid-wasm/dist/app.wasm devices/acid-wasm/dist/manifest.json
pnpm test:wasm
pnpm bench:wasm
```

The timestamp comes from `git show -s --format=%ct 5a889b44`. It fixes `created_at` in the unsigned manifest template. The host site can include other build metadata, so compare the two guest files independently of the Studio bundle name.

| Guest file | SHA-256 |
|---|---|
| `app.wasm` | `33dab57494fc60bb748a27154159145cf1e43afba36f78e8678e72ae1a84bf45` |
| `manifest.json` | `1dfea2aaedfd57e6d27e01a976da393a5b2779ae569386a3f0b9fb2c915a2b82` |

The [benchmark](../tests/bench/wasm.mjs) writes `bench-results/wasm.json`. Use `pnpm bench:wasm --quick` for one pair at 1 and 4 tracks with shorter live windows. Quick results go to `bench-results/wasm-quick.json`. Set `WUBL_PORT` to an unused loopback port if 4317 is busy. Keep the production build unchanged during a run.

The [browser harness](../tests/bench/wasm-studio.mjs) runs muted headless Chromium and requires a silent Web Audio sink for every live context. The mixer advances in real time. There is no hardware playback, audio recording or microphone input. Hardware output latency and audible glitches are outside this test.

## Method

The [Studio test](../tests/e2e/wasm.mjs) rejects a forged pin, verifies the bundled one and places both instruments using the module browser. It compares isolated post-FX streams, drags the WASM filter and verifies the other track stays unchanged. It also checks resize, removal and project restoration with a repeatable WAV export.

Before timing, the benchmark compares 375 stereo Float32 blocks from both guests at 48 kHz. The fixture varies waveform and filter poles, adds accents and offsets notes by 27 samples within a block. It requires a non-silent signal and peak absolute error at most `1e-6`. Each production render must include all modules and produce the expected number of finite samples. The mix must have a peak magnitude between 0.001 and 1. Its PCM must match the warm-up sample for sample, and the SHA-256 digest must match the other projection and all repeats at the same track count.

The full run visits 1, 4, 8, 16 and 32 active tracks in each of six rounds. It rotates the first count and alternates which guest runs first, giving three pairs in each order per count. All 60 trials have fresh browser profiles and share one browser launch. Each profile opens and clears Starter groove before adding ACID. This gives the Web infrastructure an initial warm-up and excludes launching Studio itself. Each trial has three phases.

1. **Workbench.** After Studio starts and the local sources are available, mount all instances concurrently, configure them and wait for every ready reply. Discard 64 warm-up blocks and reset. In each of 375 timed rounds, request a 512-frame block per guest in parallel and wait for every reply to decode. This measures a full trip to the slowest guest with one outstanding request per instance. Count rounds longer than one block of audio (10.67 ms) out of 2,250 per row.
2. **Live mix.** Close the workbench, create regular Studio tracks, and loop a 120 BPM pattern with slides, overlaps, accents and a cutoff lock. Transpose each successive track by one semitone and set each fader to −30 dB to preserve headroom at 32 voices. Lock the horizon at 40 ms, with a further 512-frame block of lead. Wait two seconds and let all loading grace periods expire. Observe at least four seconds between complete [mixer](../packages/worklet/src/mixer.ts) meter reports. Require a signal and advancing block counters on every track. Count each expected mixer ring missing any part of a 128-frame quantum as one XRUN. The live scheduler renders ahead, so a long workbench round does not imply a live XRUN.
3. **Offline render.** Render two bars of the same scene twice using Studio’s production `renderBuffers` path. Time the second render, including reset, scheduling, mixing and delivery of four seconds of stereo Float32 PCM. Exclude WAV encoding and checksum work. Divide four seconds by each render duration for the real-time multiple.

The benchmark uses the mixer layout. Surface interaction is tested separately. The observations describe this instrument, browser and machine under the recorded load. The live windows are short and the run does not establish a safe maximum track count.
