# How to read and repeat the playback measurements

Use the [matched build guide](../../../tests/bench/sweep/README.md) to create the two builds. Run the new harness on both. The baseline uses [9442e80](https://github.com/sandwichfarm/wubl/commit/9442e803b1b7b071d1c3c1cadf700a9481d9b35e) and a [telemetry-only patch](../../../tests/bench/sweep/native-counters-9442e80.patch) for the packaged helper. The patch counts callback overruns between coalesced reports. Web uses the unchanged baseline build. The candidate uses the released Kehto packages. See [the results](README.md) for the exact builds and measurements.

The application in [4079d8d](https://github.com/sandwichfarm/wubl/commit/4079d8de872c28fd04eec972f9963274429536a6) has the same source as the measured playback build. These identifiers use the harness's SHA-256 over the served distribution tree or the packaged helper file. The primary sweep keeps those binaries fixed. A later [worker recovery fix](https://github.com/sandwichfarm/wubl/commit/931c6533c14c8ea1384d82e081ce78d1aae08fe9) changes parameter reconciliation only for the opt-in worker after a device state restore or a disconnection. The [next application build](https://github.com/sandwichfarm/wubl/commit/e4dc2241ed51cace1ab29a9feb90987359aa524a) handles a withdrawn quality change and retires outstanding timings when the last device in a stopped song closes. The tests below identify each build separately. Results from these updates are kept out of the primary sweep.

| Artifact | SHA-256 |
|---|---|
| Main studio | `bb13c1eaf86a44bff36d6b59a45b0c0582ca394613b8aa36f76fbf71fd074617` |
| Candidate studio | `aaba4e10ca1b34d452515123ec431569f1f8b491e096abe40651182a2295838f` |
| Worker recovery test studio | `54c2f222d9397399042d8f589a8c90de4a5827dae82f6c3fd0bc1d694b12e4cf` |
| Withdrawn quality and stopped project tests | `d950bb112cd0fc370121062580366fbe74d523cb3f6b511aa08b720a2c6d06d2` |
| [Patch recovery and oscillator tests](https://github.com/sandwichfarm/wubl/commit/75225abcdfbace2c9a22322cc54ef4a044b9d88e) | `c7c0c5fcc3848497bada1ea6a7b1e36714fbea48744bf95c45495bd340dcd228` |
| [Live moves and editor switching](https://github.com/sandwichfarm/wubl/commit/bf06092e906d5cbfbf60b39a5a00d4518f13df9c) | `3723fdd984921567ce4d36ac1fdcb88649f752f1148bdf28fdcd4dbe6f3f560a` |
| Separate #572 studio | `c9411efbb0beab6dda7e5ff63065473fdf3a70f1f8cefa68dbe1486e166d6f44` |
| Main helper with counters | `dfa59beb0f21a81ac92b24ec66c14c912269f879dd1aac016b4c168ddb329d91` |
| Candidate helper | `b67ce88b3baf0dae42b11f03820c18b27eef9ee807da9034408af20a96429e76` |

## Test host

One Apple M4 Max with 16 logical cores and 48 GiB of RAM, macOS 15.6 arm64, Node 26.14.0, pnpm 10.24.0, Rust 1.99.1 in release mode, Playwright 1.65.1 and packaged Electron 45.7.0. All runs used stereo 48 kHz, 512-frame DSP blocks and a single serial queue. The desktop trials used the packaged Rust helper and a simulated 128-frame stereo callback paced in real time. Web used a muted AudioWorklet. Live input came from a synthetic source. No microphone, hardware MIDI or physical loopback was required.

The workstation was in use. The harness samples ambient CPU separately. It alternates which build runs first and uses a fresh browser or packaged process for each observation. The Chromium headless shell and the full Chromium binary both run without a visible window. The default 2× and 4× settings use CDP throttling on the page target. Other renderers, workers and the native helper can run at different speeds.

### Which code ran slower

The [rate probe](../../../tests/bench/sweep/throttle.mjs) ran the same integer loop in the editor, the Drums iframe and its Tape insert with transport stopped. It verified the integer result. Each cell gives those three elapsed-time ratios in that order. Each ratio is the median of three trials relative to that trial’s unthrottled median of five measurements.

| Browser | CDP scope | Sessions | At 2× | At 4× |
| --- | --- | ---: | --- | --- |
| Headless shell | Page | 1 | 2.07 / 2.05 / 2.05 | 4.16 / 4.16 / 4.17 |
| Headless shell | All frames | 1 | 2.05 / 2.05 / 2.07 | 4.14 / 4.21 / 4.17 |
| Chromium | Page | 1 | 2.06 / 1.01 / 1.01 | 4.16 / 1.01 / 1.01 |
| Chromium | All frames | 17 | 2.12 / 2.08 / 2.10 | 4.29 / 4.21 / 4.23 |
| Electron | Page | 1 | 2.02 / 1.00 / 1.02 | 4.09 / 1.01 / 1.02 |
| Electron | All frames | 17 | 2.07 / 2.10 / 2.07 | 4.17 / 4.20 / 4.18 |

With page throttling, the two sampled applets stayed close to full speed in Chromium and Electron. The headless shell slowed all three together. Compare only like scopes. The separate `THROTTLE_SCOPE=frames` series uses CDP on every available frame target. Neither setting models a slow audio device or slows the Rust helper by a specified factor.

The [probe data](runs/slowdown.jsonl.gz) retain 54 records from complete series and 15 earlier observations from three interrupted headless series. The harness rejected each interruption when the set of mounted frames changed and restarted the series in a fresh browser. Filter on `completedSeries` for the table. Follow the [repeat instructions](../../../tests/bench/sweep/README.md) with a fresh output file for each attempt.

The [eight playback pilots](runs/frame-slowdown-pilot.jsonl.gz) verified 33 debugging sessions for 32 modules at 2× and 17 sessions for 16 modules at 4×. The frame set stayed unchanged in full Chromium and Electron. These eight-second runs used one pair each on main and the [Saturate build](https://github.com/sandwichfarm/wubl/commit/8cb8890cf7da859abfdef8eec2231f16e2b75405). All had clean steady playback. At 4×, the candidate still registered four desktop startup XRUNs. Use the repeated sweep for capacity.

## Song and counters

The dense sweep starts at LIFT 2 in “late tram home”, with eight tracks and sixteen modules. Copy the original tracks in order as long as a whole track fits. Then add inserts up to the requested module count. The historical layout fills all 32 tracks at 64 modules, then adds more effects. Today's layout can reach 128 modules on 64 tracks by duplicating the eight-track pattern. Compare these layouts separately. The reference workload uses Poly and Saturate throughout. A third workload switches MIX and ARRANGE every 250 ms and exercises live input, two sidechains, sends, a reverb return, the master chain and two WAV exports.

For the 32-module editing workload the live layout hash begins with `4327b640d7e1` on web and `6738755fed5a` on desktop. Comparing the complete normalized project before pressing Play found one difference. The browser starter omits `masterVolume`, while the desktop load path writes the default of 0 dB. The [mixer](../../../packages/engine/src/routing.ts) uses 0 dB for either representation. All fields match after resolving that default. The stored hashes remain unchanged and comparisons require equal hashes within each host. Both offline exports explicitly set the master to −18 dB to avoid clipping.

- **From Play** includes the first two seconds. The sweep waits for the mixer's loading grace period to expire naturally. Each measurement records the counter state at entry and counts masked clocks and quiet commands until exit. A window with an unobserved counter cannot be declared clean. **Steady** starts after the startup window and includes a 250 ms drain check. The initial sweeps observe the audio clock, output counters, scheduler gaps and losses from Play. Individual render requests and replies in those rows cover the steady window. A late startup reply that did not affect the output counters could escape that check. In the initial desktop series, the final sample was the last meter received during the drain. Records with `nativeTiming.drain.boundary` also cover the last observed mixer clock by waiting for a later meter. This adds up to one reporting interval in normal operation, outside the CPU measurement. A missing closing report disqualifies the run. Trial durations in the sweep describe the requested steady window. Exact elapsed time, sample counts and clock observations are in each row.
- A clean result requires all devices streaming, the requested clock mode, expected render and reply counts, non-silent note tracks, no skipped, missing or late PCM and no XRUN, lost-block or drain increments. Native also needs complete callback timing and zero late, dropped, lost or over-budget callbacks. Web results describe the internal mixer. A reported browser underrun also disqualifies a run. Browser counters may arrive late. Only an advancing, visible sample with zero events and duration counts as a reported zero. A missing or stale sample without a positive delta stays unavailable. Muted runs cannot establish physical output quality. A separate trace checks web callback budgets. A trace can change timing and cannot qualify a capacity result.
- One XRUN is one starved track quantum. Multiple tracks can starve at the same time. Affected seconds count one-second buckets in which the counter rose. Late PCM replies, completely missing module replies, work skipped by the scheduler and native late block arrivals have separate counts.
- The horizon is the requested lead above one DSP block. The manual setting is 40 ms. Adaptive playback starts there and can change. Check the observed horizon before comparing XRUNs. All throughput trials leave adaptive quality off. The onset probe estimates the delay from the studio note call to the first non-silent frame at a track tap. This excludes the physical audio path.
- Main thread time is CDP thread time per elapsed second. Process CPU uses complete process-tree samples only, with one full core equal to 100%. The host CPU estimate covers all processes. Subtracting the tested process tree gives an estimate of concurrent load. A separate copy of the app can compete for CPU while staying outside that process tree. Later records include both host counter deltas and elapsed time in `cpu.clock`. The memory figure is summed resident memory and can include shared pages more than once. Allocation estimates come from a separate sampled heap profile of the page target. Instrumented thread CPU, worker time and GC pauses come from bounded traces. An absent worker timestamp means the measurement is unavailable.
- The capacity report requires three matched clean trials at one duration without a contrary observation at that point. It also shows failed, incomplete, mixed and non-monotone outcomes. A higher point needs three matched dirty trials for a confirmed upper bracket. A missing comparison, silent track or launch error cannot establish a capacity gain. A clean sampled count cannot guarantee glitch-free playback for another song or a longer session.

### Interrupted trials

The host ran out of temporary storage while creating isolated profiles on December 20, from 21:31:25 to 21:32:50 UTC. The [interruption log](runs/interruptions.jsonl.gz) retains all 18 observations from the affected groups. Fifteen contain `ENOSPC` errors. Three desktop runs produced counters before the rest of their group failed. At 112 modules the candidate recorded 13 steady XRUNs with a 40 ms lock and zero with adaptation. The 32-module baseline with live editor changes recorded 5,026 with a 40 ms lock. Keep these unmatched observations separate from capacity estimates. Both builds in each interrupted comparison were queued again with the original settings. Other application exits, timeouts and audio failures count against the result.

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

TARGETS=shell,chromium,desktop THROTTLES=1 MODES=adaptive \
  COUNTS=16,32 TRIALS=3 SECS=22 \
  node tests/bench/sweep/compare.mjs "$a" "$b" "$dir/adaptive.jsonl"
node tests/bench/sweep/capacity.mjs --from-start --within-40 "$dir/adaptive.jsonl"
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

The first finer sweep uses three 15-second trials per point at the same 64-track limit. Include every file in the same capacity assessment. When the highest clean and the first higher repeatedly dirty count have different qualifying durations, report them separately.

```sh
for rate in 1 2 4
do
  case "$rate" in
    1) counts=72,88,104 ;;
    2) counts=24,40 ;;
    4) counts=20 ;;
  esac
  TARGETS=shell,chromium,desktop THROTTLES="$rate" MODES=lock,adaptive \
    COUNTS="$counts" TRIAL_START=4 TRIALS=3 SECS=15 \
    node tests/bench/sweep/compare.mjs "$a" "$b" "$dir/finer.jsonl"
done
node tests/bench/sweep/capacity.mjs --from-start "$dir/dense.jsonl" "$dir/finer.jsonl"
node tests/bench/sweep/capacity.mjs --from-start --within-40 "$dir/dense.jsonl" "$dir/finer.jsonl"
node tests/bench/sweep/report.mjs --metrics "$dir/dense.jsonl" "$dir/finer.jsonl" > "$dir/metrics.json"
```

The editor workload has two starts. The immediate test presses Play as soon as the last device is ready. Some startup starvation can be masked while the mixer loads, so an otherwise clean but unobserved start is unknown. The settled test waits for open counters. Both report the measured audio window and the drain separately from the startup interval. Editor timings span a switch and two animation frame callbacks. The timings describe responsiveness. Each sample checks that the full device count is streaming. After drain, the harness also matches the engine’s devices to their original IDs, kinds, tracks and slots. Earlier rows saved the final kind, track and status without IDs. These retain the per-block identity check and the original status samples. The live input check uses signal at the track, vocoders, return and master. The offline check disables live capture, then requires two equal exports of the same song.

### Matched editor and onset trials

For the live note tests, the tap starts at the first audible stereo frame. Each onset archive keeps one copy of each unique 2,048-value sample in `sample`. The `onsetSampleF32leSha256` field links every other recording to it. To verify the digest, serialize the interleaved floats as little-endian binary32. The two offline WAV hashes per trial cover a separate render.

Use the following loop for the 29-second edit stress test and the live note probe. These are separate workloads. The same script can be run for each of the three targets. Pick one value for `platform` at a time. Use a fresh directory per repeat of this study. A trial reporting a dropout can return nonzero. Retain the trial and check that every expected result was recorded.

```sh
platform=shell  # shell, chromium or desktop
wubl_live_trial() (
  export ARM="$1" TRIAL="$2" MODE="$3" WUBL_TEST_CLOCK=1 WUBL_BENCH_HARDWARE=0
  unset CHANNEL TARGET WUBL_BENCH_DIR QUERY WUBL_SINK_WORKER WUBL_RUNTIME_WORKER
  if [ "$ARM" = baseline ]; then
    export DIST="$a"
    bundle="$BASELINE_PACKAGE"
  else
    export DIST="$b"
    bundle="$FEATURE_PACKAGE"
  fi
  case "$platform" in
    shell) ;;
    chromium) export CHANNEL=chromium ;;
    desktop) export TARGET=desktop WUBL_BENCH_DIR="$bundle" ;;
    *) return 2 ;;
  esac
  for modules in 32 64
  do
    WORKLOAD_MODULES="$modules" WORKLOAD_START=immediate DURATION_SEC=29 \
      OUT="$dir/editors.jsonl" pnpm bench:workload
  done
  HORIZON="$MODE" MODE=control WARMUP_MS=14000 PROBES=12 TRIALS=1 TRIAL_START="$TRIAL" \
    OUT="$dir/notes.jsonl" pnpm bench:sink
)
for trial in 1 2 3
do
  for mode in lock adaptive
  do
    if [ "$trial" = 2 ]; then
      wubl_live_trial feature "$trial" "$mode"
      wubl_live_trial baseline "$trial" "$mode"
    else
      wubl_live_trial baseline "$trial" "$mode"
      wubl_live_trial feature "$trial" "$mode"
    fi
  done
done
```

For the five-minute workload, run only the `bench:workload` line on each build with `WORKLOAD_START=settled WORKLOAD_MODULES=32 MODE=adaptive DURATION_SEC=300`. For the settled routing comparison, use `WORKLOAD_START=settled WORKLOAD_MODULES=32 MODE=lock DURATION_SEC=22`, three trials and the switches below. Keep `?starter` on web and append the placement flags with `&`. Rotate the first arm across trials. Use the same signed bundle and served distribution for both placements of a given build.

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

## Bundled module conformance

The [first playback build](runs/conformance.jsonl.gz) and [integrated build](runs/conformance-integrated.jsonl.gz) each have reports for all 50 local device artifacts. Each archive uses the HTML digests from its own build. In each series all 27 instruments and 23 effects passed their wubl checks, 538 checks in total, including the warning-level checks. The upstream runner passed 400 and skipped 300. For each device it skipped five manifest checks because the input was a local HTML artifact with no resolved NIP-5D event. It also skipped one lifecycle check because it didn't measure teardown. There were no upstream failures or errors. Each archive retains the HTML digest, device name, role, protocol, encodings and individual check results. It omits the UI and parameter descriptions in the device greeting.

Use a fresh build of the candidate. Each command runs both conformance suites. The local run used muted headless Chromium and no hardware output.

```sh
set -e
export WUBL_TEST_CLOCK=1 WUBL_BENCH_HARDWARE=0
mkdir -p test-results/conformance
for f in devices/*/dist/device.html
do
  device=${f#devices/}
  device=${device%%/*}
  node packages/conformance/bin/wubl-conformance.mjs "$f" --json >"test-results/conformance/$device.json"
done
```
