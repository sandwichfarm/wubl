# How to read and repeat the playback measurements

Use the [matched build guide](../../../tests/bench/sweep/README.md) to create the two builds. Run the new harness on both. The baseline uses [9442e80](https://github.com/sandwichfarm/wubl/commit/9442e803b1b7b071d1c3c1cadf700a9481d9b35e) and a [telemetry-only patch](../../../tests/bench/sweep/native-counters-9442e80.patch) for the packaged helper. The patch counts callback overruns between coalesced reports. Web uses the unchanged baseline build. The candidate uses the released Kehto packages. See [the results](README.md) for the exact builds and measurements.

The application in [44bc751](https://github.com/sandwichfarm/wubl/commit/44bc751bca969c8eca4ae02ee7df3df18cdaba26) has the same source as the measured playback build. These identifiers use the harness's SHA-256 over the served distribution tree or the packaged helper file. Later reporting and documentation commits leave the application code unchanged.

| Artifact | SHA-256 |
|---|---|
| Main studio | `bb13c1eaf86a44bff36d6b59a45b0c0582ca394613b8aa36f76fbf71fd074617` |
| Candidate studio | `9c10ee9fcf97ccb2fe6b98d30df3cb402daa69b4553cd4d99326f3662de32ff4` |
| Separate #572 studio | `717c8ae4dfcb2e84a625bc32151ca2d732b1cd20415783eec3b091a617985ba1` |
| Main helper with counters | `dfa59beb0f21a81ac92b24ec66c14c912269f879dd1aac016b4c168ddb329d91` |
| Candidate helper | `b67ce88b3baf0dae42b11f03820c18b27eef9ee807da9034408af20a96429e76` |

## Test host

One Apple M4 Max with 16 logical cores and 48 GiB of RAM, macOS 15.6 arm64, Node 26.14.0, pnpm 10.24.0, Rust 1.99.1 in release mode, Playwright 1.65.1 and packaged Electron 45.7.0. All runs used stereo 48 kHz, 512-frame DSP blocks and a single serial queue. The desktop trials used the packaged Rust helper and a simulated 128-frame stereo callback paced in real time. Web used a muted AudioWorklet. Live input came from a synthetic source. No microphone, hardware MIDI or physical loopback was required.

The workstation was in use. The harness samples ambient CPU separately. It alternates which build runs first and uses a fresh browser or packaged process for each observation. The Chromium headless shell and the full Chromium binary both run without a visible window. The 2× and 4× settings use CDP throttling on the page target. Other renderers, workers and the native helper can run at different speeds.

## Song and counters

The dense sweep starts at LIFT 2 in “late tram home”, with eight tracks and sixteen modules. Copy the original tracks in order as long as a whole track fits. Then add inserts up to the requested module count. The older 32-track limit starts adding inserts above 64 modules. The current 64-track limit can accommodate more instruments, so the two layouts have separate results. The reference workload uses Poly and Saturate throughout. A third workload switches MIX and ARRANGE every 250 ms and exercises live input, two sidechains, sends, a reverb return, the master chain and two WAV exports.

- **From play** includes the first two seconds. **Steady** starts after them and includes a 250 ms drain check. Trial durations in the sweep describe the requested steady window. Exact elapsed time, sample counts and clock observations are in each row.
- A clean result requires all devices streaming, the requested clock mode, expected render and reply counts, non-silent note tracks, no skipped, missing or late PCM and no XRUN, lost-block or drain increments. Native also needs complete callback timing and zero late, dropped, lost or over-budget callbacks. Web counts output underruns when the browser exposes them. A separate trace checks web callback budgets. A trace can change timing and cannot qualify a capacity result.
- One XRUN is one starved track quantum. Multiple tracks can starve at the same time. Affected seconds count one-second buckets in which the counter rose. Late PCM replies, completely missing module replies, work skipped by the scheduler and native late block arrivals have separate counts.
- The horizon is the requested lead above one DSP block. The manual setting is 40 ms. Adaptive playback starts there and can change. Check the observed horizon before comparing XRUNs. All throughput trials leave adaptive quality off. The onset probe estimates the delay from the studio note call to the first non-silent frame at a track tap. This excludes the physical audio path.
- Main thread time is CDP thread time per elapsed second. Process CPU uses complete process-tree samples only, with one full core equal to 100%. The memory figure is summed resident memory and can include shared pages more than once. Allocation estimates come from a separate sampled heap profile of the page target. Instrumented thread CPU, worker time and GC pauses come from bounded traces. An absent worker timestamp means the measurement is unavailable.
- The capacity report requires three matched clean trials at one duration without a contrary observation at that point. It also shows failed, incomplete, mixed and non-monotone outcomes. A higher point needs three matched dirty trials for a confirmed upper bracket. A missing comparison, silent track or launch error cannot establish a capacity gain. A clean sampled count cannot guarantee glitch-free playback for another song or a longer session.

## Commands

After [building both checkouts](../../../tests/bench/sweep/README.md#set-up), run these from the candidate. Keep every command serial and use fresh output names. A run that loses a track can deliberately return a nonzero exit status. Preserve the affected rows in the report.

```sh
export WUBL_TEST_CLOCK=1 WUBL_BENCH_HARDWARE=0
dir=test-results/sweep
TARGETS=shell,chromium,desktop THROTTLES=1,2,4 MODES=lock,adaptive \
  COUNTS=16,32,48,64,80,96,112,128 TRIALS=3 SECS=10 \
  node tests/bench/sweep/compare.mjs "$a" "$b" "$dir/dense.jsonl"
node tests/bench/sweep/capacity.mjs "$dir/dense.jsonl"
node tests/bench/sweep/capacity.mjs --from-start "$dir/dense.jsonl"
node tests/bench/sweep/report.mjs "$dir/dense.jsonl" > "$dir/dense.md"

TRACK_LIMIT=32 TARGETS=shell THROTTLES=1 MODES=lock \
  COUNTS=64,68,72,76,80,84,88,96 TRIALS=3 SECS=15 \
  node tests/bench/sweep/compare.mjs "$a" "$b" "$dir/original-layout.jsonl"

TARGETS=shell,chromium,desktop THROTTLES=1 MODES=lock \
  COUNTS=16,64 TRIALS=3 SECS=1.15 PROFILE=1 \
  node tests/bench/sweep/compare.mjs "$a" "$b" "$dir/profile.jsonl"
TARGETS=shell,chromium THROTTLES=1 MODES=lock \
  COUNTS=16,64,96 TRIALS=3 SECS=7 WEB_TIMING=1 \
  node tests/bench/sweep/compare.mjs "$a" "$b" "$dir/callbacks.jsonl"
```

For finer steps around a threshold, set `TRIAL_START=4` and choose the desired counts, duration, target, slowdown and horizon. Include all the corresponding files in the same `capacity.mjs` invocation. Use the same song layout within each comparison.

### Routing experiments

Compare the same artifact with the host sink worker off and on. Use the [isolated build instructions](../../../tests/bench/sweep/repro-572.md) for the separate runtime worker study. The runtime study compares main, worker and worker with an attached media handler on the same pinned build. It requires the reported placement and a nonzero count of routed blocks for a sink trial. On desktop, package that exact web build with the same Electron and helper versions, re-sign the test bundle and use the same path for both package variables. The [placement guide](../../kehto-placement.md#routing-experiments-on-the-current-host) lists the switches.

```sh
for layout in dense reference
do
  counts=16,64,80,96
  if [ "$layout" = reference ]; then counts=16,64,128; fi
  LAYOUT="$layout" COUNTS="$counts" TARGETS=shell,chromium,desktop THROTTLES=1 \
    TRIALS=3 SECS=10 MODES=lock BASELINE_PACKAGE="$FEATURE_PACKAGE" \
    BASELINE_LABEL=frame FEATURE_LABEL=sink \
    FEATURE_QUERY='?sink=worker' FEATURE_WUBL_SINK_WORKER=1 \
    node tests/bench/sweep/compare.mjs "$b" "$b" "$dir/sink-$layout.jsonl"
  node tests/bench/sweep/capacity.mjs --allow-routing-difference "$dir/sink-$layout.jsonl"
done
```

The [remaining commands](../../../tests/bench/sweep/README.md#exercise-routing-live-input-and-exports) cover the editor workload, live notes, worker interruption, DSP, piano roll, scheduler, mixer and FIFO comparisons. The [desktop measurements](../../native/benchmarks.md) explain the packaged onset and export test.
