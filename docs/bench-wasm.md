# ACID in wubl Studio

The [Web implementation](../devices/acid/) and [Rust port](../devices/acid-wasm/) receive the same notes through Kehto INC in the same production build. For this browser benchmark, Studio runs the Web guest in a frame and the WASM guest in a dedicated worker. The WASM projection is platform-neutral. The timings cover both complete integrations in Studio. They include scheduling, routing, serialization and synthesis, so a difference cannot be attributed to WebAssembly alone.

## Results

**At 32 tracks, rendering four seconds took 879.10 ms with Web and 383.60 ms with WASM.** Within those pairs, Web took a median of 2.30 times as long. WASM finished sooner in 24 of 24 pairs at 4–32 tracks.

With one instrument the same render took 61.10 ms on Web and 60.25 ms on WASM. A single block took an average of 0.075 ms to request and receive on Web and 0.078 ms on WASM. Opening and configuring all 32 instruments took 91.60 ms for Web and 202.50 ms for WASM.

All 384,000 preflight samples matched exactly. At every track count, the 12 four-second mixes had identical PCM digests. Across 240.6 seconds of live measurement the mixer reported 0 underruns for Web and 0 for WASM. Each window lasted about four seconds. The shared machine was 67.4% busy just before launch.

We repeated all 60 trials after two INC fixes, so the [first run](bench-wasm-initial.json) with Kehto `53efdf07` and toolkit `561cc3f7` is archived separately and excluded from these tables.

[Raw trial records](bench-wasm.json) include checksums, timing distributions, host details and CPU load. Each row summarizes six trials. Times are medians, including the median of each trial's mean and nearest-rank percentiles. The two event counts are sums.

| Tracks | Guest | Ready (ms) | Mean round (ms) | p95 / p99 (ms) | Rounds > 10.67 ms | Live XRUNs | Render (ms) | × real time |
|---:|:---|---:|---:|---:|---:|---:|---:|---:|
| 1 | Web | 18.90 | 0.075 | 0.20 / 0.30 | 0 | 0 | 61.10 | 65.5 |
| 1 | WASM | 15.60 | 0.078 | 0.20 / 0.35 | 0 | 0 | 60.25 | 66.4 |
| 4 | Web | 20.95 | 0.290 | 0.55 / 0.80 | 0 | 0 | 136.80 | 29.2 |
| 4 | WASM | 34.25 | 0.126 | 0.20 / 0.35 | 0 | 0 | 61.65 | 64.9 |
| 8 | Web | 40.25 | 0.564 | 0.80 / 1.60 | 0 | 0 | 210.25 | 19.0 |
| 8 | WASM | 57.80 | 0.206 | 0.30 / 0.70 | 0 | 0 | 92.55 | 43.2 |
| 16 | Web | 62.45 | 1.175 | 1.60 / 3.45 | 0 | 0 | 425.50 | 9.4 |
| 16 | WASM | 108.60 | 0.422 | 0.70 / 1.50 | 0 | 0 | 183.30 | 21.8 |
| 32 | Web | 91.60 | 2.367 | 2.95 / 6.30 | 0 | 0 | 879.10 | 4.6 |
| 32 | WASM | 202.50 | 0.807 | 1.30 / 2.65 | 0 | 0 | 383.60 | 10.4 |

The paired ratios below divide each Web time by the adjacent WASM time for the same workload. Values above 1 mean the WASM trial finished sooner. Each ratio gives the median and the observed minimum and maximum. The ranges show variability over six pairs.

| Tracks | Ready | Mean round | Render | Faster WASM renders |
|---:|---:|---:|---:|---:|
| 1 | 1.19× (1.10–1.28) | 0.96× (0.87–1.08) | 1.02× (0.98–1.07) | 5 / 6 |
| 4 | 0.61× (0.58–0.64) | 2.30× (2.28–2.47) | 2.16× (2.08–2.41) | 6 / 6 |
| 8 | 0.71× (0.45–0.77) | 2.74× (2.65–2.87) | 2.29× (2.19–2.33) | 6 / 6 |
| 16 | 0.58× (0.55–0.68) | 2.80× (2.62–2.83) | 2.33× (2.24–2.40) | 6 / 6 |
| 32 | 0.46× (0.42–0.51) | 2.93× (2.81–3.03) | 2.30× (2.22–2.41) | 6 / 6 |

## Artifact sizes

| Local artifact | Web bytes | WASM bytes |
|---|---:|---:|
| Guest HTML or binary | 16,662 | 171,011 |
| Guest, gzip | 7,382 | 64,810 |
| Registry entry as JSON | 17,286 | 228,640 |
| Registry entry, gzip | 7,548 | 90,204 |

The WASM binary is 8.8 times as large after gzip. The registry also stores a manifest and uses base64 for binary data. The JSON rows serialize each local record separately, including HTML escaping for Web. All gzip figures use level 9 and exclude shared host code. Studio bundles many modules together, so its network transfer size will differ.

## Environment

The sample used an Apple M4 Max with 16 logical CPUs, Darwin 24.6.0 arm64, Node 26.14.0, Rust 1.99.1 and Playwright 1.65.1 with Chromium 159.0.8154.6. Studio loaded `index-B8HV0RA5.js` with Kehto snapshot `03ce142c` and the WASM toolkit at `26a703ed`. The smallest observed browser timer step was 0.1 ms. Averaging many rounds can produce smaller values. Differences near the timer step warrant caution.

The machine was shared. System CPU utilization was 67.4% over the two seconds before launch and 40.9–76.3% per trial, including other processes. The one-minute load averages were 8.1–17.7. Each pair ran back to back to limit the effect of changes in background activity.

## Reproduce

Use the [experimental build prerequisites](wasm.md#try-it) and run these commands from the repository root.

```sh
pnpm exec playwright install chromium
pnpm build:wasm
pnpm test:wasm
pnpm bench:wasm
```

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
