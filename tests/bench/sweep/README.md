# Matched playback measurements

Use one checkout's harness for both builds. Run commands serially, keep the same machine and power mode, and give each experiment its own JSONL file. The comparison runner alternates order and starts a fresh browser or app for each point and horizon. Build desktop packages on the same host as the test. The releases compared in [the placement study](../../../docs/kehto-placement.md) used 32 tracks. Today's default is 64 tracks plus eight returns and the master. At a given module count the mix of instruments and effects can differ. Keep `TRACK_LIMIT=32` in a separate experiment.

## Corrective standalone comparison

Use the [standalone operator](../standalone/README.md) for the frozen application matrix. The [capacity recorder](../standalone/capacity-recorder.md) observes graph progress and the actual consumer in separately staged copies. The commands below also support ordinary, uninstrumented sweeps. Keep those data sets separate.

The matched editing sessions use 64 processors, adaptive scheduling, synthetic live capture and one MIX or ARRANGE request every 250 ms. Immediate waits for admission and arms the recorder. Settled also waits for loading counters to open. After startup, immediate runs 24 s and settled runs 300 s. `setup.setupMs.throughReady` includes the paced edits that precede `deviceWait`. Each switch records its planned and actual dispatch, the command through the next microtask, two animation frames, the active and hidden pane check and the automation round trip. Missed slots remain in the denominator.

`sustained.editor.jsOverBudget` counts every command over 8 ms, including the first MIX switch. Report these violations independently of whether every pane appeared in order. Frame opportunities cannot certify actual display presentation.

Each editing session requests two complete 839,225-frame stereo WAVs. `productMs` ends when Studio returns the drained WAV. The previous `elapsedMs` also includes copying, hashing and scanning. The independent PCM digest follows both timers. Require identical source layouts, exact frame and byte counts, both reference digests and non-silent unclipped data. Use the second export for warm frames per second. The [Acid comparison](../acid-flow/README.md) times a separate in-memory product.

The input sessions compare the same 12 synthetic Poly→Saturate notes after 14 s in both scheduling policies. Preserve the first 2,048 track sample values and the indices of negative zeros for repeatable Float32 hashing. All 24 [archived controls](../../../docs/performance/rust/runs/port-onset.jsonl.gz) agree on the reference hash and both complete WAV exports. For each press and release, compare the effective scheduling target with all clock reports. A second check reads every post-master stereo frame in the 300 ms window. It reverses only this fixture's fixed −36 dB gain before applying the existing attack, hold and release thresholds. Missing quanta, a changed generation or an onset mismatch invalidate the note.

`engineMs` uses the track tap. `outputMs` uses that independently observed master attack with either advancing Web Audio output timestamps or the calibrated native callback start, within-buffer offset and reported delay. Missing or stale clocks, unbounded skew and estimates within their uncertainty stay unavailable. Report all exclusions. These are software results without physical keyboard or speaker measurements.

The staged runs use `process.json` for resource comparisons. For settled editing, compare the full 300 s window and seconds 15–300 separately. The historical process snapshots and their CPU fields described below apply only outside the matrix.

## Set up

For the Rust port use [the frozen reference](../../parity/engine.md) at
`7023da45137667b2fc06129a4b33eb51a95f6f21`. It already includes the callback
counters. Omit the historical telemetry patch below. Build each checkout from
its own lockfile with `pnpm desktop:build` or `pnpm build` for browser only.
Use the harness from the candidate tree for both arms.

On macOS arm64, from a checkout containing these changes, choose a baseline revision and a new worktree. The commands below use the revision for the source measurements in this series. The patch to the baseline instruments the native callback. It leaves Web Audio, device DSP, scheduling and mixer routing unchanged.

```sh
export WUBL_TEST_CLOCK=1 WUBL_BENCH_HARDWARE=0
base="$(mktemp -d)/main"
git worktree add --detach "$base" 9442e803b1b7b071d1c3c1cadf700a9481d9b35e
git -C "$base" apply "$PWD/tests/bench/sweep/native-counters-9442e80.patch"
(cd "$base" && pnpm install --frozen-lockfile && pnpm desktop:build)
pnpm install --frozen-lockfile
pnpm desktop:build
export BASELINE_PACKAGE="$base/apps/desktop/dist/bundles.noindex/wubl-darwin-arm64"
export FEATURE_PACKAGE="$PWD/apps/desktop/dist/bundles.noindex/wubl-darwin-arm64"
a="$base/apps/studio/dist"
b="$PWD/apps/studio/dist"
mkdir -p test-results/sweep
```

For browser-only tests use `pnpm build` in each tree. Chromium is muted. The packaged benchmark uses the paced, simulated Rust callback and a disposable profile with a mock keychain. No speaker, microphone, system MIDI or hardware latency measurement is needed. Capture each build's commit, browser and OS versions and helper hash. Never mix driver types in an A/B pair. The executable must come from the package whose assets are hashed. Leave `WUBL_BENCH_EXECUTABLE` unset. The harness hashes all studio assets, desktop host code, helper and executable. It compares a bounded fingerprint of the framework binary (size, beginning, middle and end). A matching sample does not prove that the entire framework is identical.

Native meter reports can be coalesced. The unmodified baseline exposes the largest callback time within each delivered window. A short overrun between deliveries can therefore go unnoticed. The [telemetry patch](native-counters-9442e80.patch) counts every callback that takes longer than its own frame count divided by the actual device rate. The harness compares that cumulative count at startup, steady playback and drain. After the 250 ms drain it saves the last mixer frame and waits up to one second for a meter from a later callback. The result includes both frames in `nativeTiming.drain.boundary`. A timeout makes the evidence incomplete. A positive overrun disqualifies the corresponding phase even if the simulator catches up and every PCM block arrived. Reports from older helpers without the counter can demonstrate misses, but they cannot establish glitch-free playback. Use the same patch only on the indicated baseline. The new helper already includes it.

## Playing and queued clips

Run `node --expose-gc tests/bench/sweep/track-status.mjs /path/to/reference .` after building both worktrees. It compares all status fields across active and stopped tracks and checks one Wasm read per request in an untimed run. Each JSON line records the microseconds to poll all tracks once, averaged over `FRAMES` refreshes (default 16,000). Nine trials per track count alternate which arm runs first. This measures the scheduler API in Node. Browser rendering and hardware feedback are outside the timed loop.

## Cold browser startup

The [startup probe](cold-studio.mjs) launches a fresh browser for each arm, serves a single static directory under `/app/` and rejects other traffic. It records the distribution digest, browser version, request counts and Wasm request order. Each trial waits for the studio's audio context, then sends one key press and waits for 16 streaming modules and an advancing frame counter on muted Web Audio.

```sh
TRIALS=5 node tests/bench/sweep/cold-studio.mjs "$a" "$b" test-results/sweep/cold.jsonl
```

Both elapsed times use the page's navigation start. `uiMs` ends at the first successful check of the studio context. `readyMs` includes the scripted key press and device startup. Browser launch time, audio hardware latency and warm cache performance are outside this measurement.

To compare two Rust builds, append `--workers` to the command with a fresh output file. The runner opens a separate empty context per packaged worker, sends two messages immediately, checks both replies and sends a third. The worker rows record the first reply and all three replies in milliseconds from worker construction. The [same fixture](../../e2e/fixtures/worker-exchange.mjs) tests message delivery with a 150 ms delay in the release checks. The benchmark defaults to no added delay.

Use `--shared-workers` to measure an existing page handing its compiled engine to a new worker in the second arm. The first arm fetches Wasm on demand. Page compilation happens before the timer, which includes the module request, structured clone and worker instantiation. The probe checks the number of Wasm downloads at the file host.

To isolate the scheduling of Wasm requests, build another copy from the **same Rust checkout** with the custom chunk groups removed. Run after the ordinary production build. The two distributions should have identical Wasm binaries.

```sh
export SERIAL_DIST="$(mktemp -d)/studio"
node --input-type=module - <<'NODE'
import { build } from 'vite';
import { resolve } from 'node:path';
import config from './apps/studio/vite.config.ts';
const buildOptions = { ...config.build, outDir: resolve(process.env.SERIAL_DIST) };
delete buildOptions.rolldownOptions.output.codeSplitting;
await build({ ...config, root: resolve('apps/studio'), configFile: false, build: buildOptions });
NODE
TRIALS=5 WASM_DELAY_MS=100 node tests/bench/sweep/cold-studio.mjs \
  "$SERIAL_DIST" "$b" test-results/sweep/wasm-start.jsonl
```

The delay applies independently to each Wasm request. This is a controlled test of dependency ordering. All other assets use the unthrottled loopback connection. [The static suite](../../e2e/static-studio.mjs) checks the ordering without a timing threshold by holding the first request until all the startup bindings have asked for their files.

Use `--link` to measure a complete compressed visit in Chromium. The fixture
prepares gzip at level 9 for HTML, scripts, styles, SVG and Wasm before starting
the clock. Fonts and raster images use their existing bytes. The browser applies
[one download rule](https://chromedevtools.github.io/devtools-protocol/tot/Network/#method-emulateNetworkConditionsByRule)
to the whole page. The default profile sets a 40 ms minimum time to response
headers and 20 Mbit/s of aggregate download capacity. Upload is unrestricted.
Use a separate run for `WASM_DELAY_MS`.

```sh
TRIALS=7 COLD_DOWN_MBPS=20 COLD_LATENCY_MS=40 WUBL_ENGINES=chromium \
  node tests/bench/sweep/cold-studio.mjs "$a" "$b" test-results/sweep/visit.jsonl --link
```

The `link` field records the applied settings, the number of page requests
matched by Chromium and the number of those with a gzip response. The run fails
if no compressed response carries the rule. The file host can see additional
worker requests. Each visit uses a fresh browser without a service worker.

## Find the limit

```sh
TARGETS=shell,chromium,desktop THROTTLES=1,2,4 SECS=10 TRIALS=3 MODES=lock,adaptive \
  node tests/bench/sweep/compare.mjs "$a" "$b" test-results/sweep/scan.jsonl
TARGETS=shell THROTTLES=1 COUNTS=64,68,72,76,80 MODES=lock TRIAL_START=4 TRIALS=3 SECS=15 \
  node tests/bench/sweep/compare.mjs "$a" "$b" test-results/sweep/threshold.jsonl
node tests/bench/sweep/report.mjs test-results/sweep/threshold.jsonl
node tests/bench/sweep/report.mjs --metrics test-results/sweep/scan.jsonl > test-results/sweep/metrics.json
node tests/bench/sweep/trial-table.mjs test-results/sweep/scan.jsonl > test-results/sweep/trials.csv
node tests/bench/sweep/chart.mjs test-results/sweep/scan.jsonl > test-results/sweep/scan.svg
node tests/bench/sweep/capacity.mjs test-results/sweep/scan.jsonl test-results/sweep/threshold.jsonl
node tests/bench/sweep/capacity.mjs --from-start test-results/sweep/scan.jsonl test-results/sweep/threshold.jsonl
```

The `--metrics` JSON groups by artifact, driver, runtime, experiment, song, count, duration and playback settings. Each metric includes its finite sample count, median across trials and observed range. Read the steady and from-Play verdicts alongside them. The descriptive metrics include dirty trials and exclude failed runs. They do not qualify a capacity point. A field with no measurements has a null median, including worker CPU without trace timestamps. CPU and resident memory require complete process samples. Use separate files for the profile runs when examining allocation, thread time and garbage collection.

The CSV has one row per trial, including failures and larger XRUN counts from overloaded builds. Empty cells mean the measurement was unavailable. Check both status columns and the layout, build and driver before comparing a pair. The `within40` flag checks the horizon at all phases. Use the capacity report to enforce matched repetitions.

The SVG chart displays individual trials from the 10-second, 64-track dense scan in the fixed 16-module increments. The left, middle and right symbols in a cell are trials 1, 2 and 3. Missing observations appear as gray squares. Keep the finer comparisons separate from that chart.

The scan uses 16 through 128 modules in steps of 16. Repeat near each observed knee with at least three paired trials at the lower and upper counts. Use `TRIAL_START` to append distinct trials. A steady clean result requires every device streaming, full receipts, no late PCM, skipped or missing work, lost or starved audio, quality reduction or counter changes during the drain. The two-second startup window is reported separately. Pass `--from-start` to the capacity command to include it in both bounds. Both reports accept multiple `.jsonl` or `.jsonl.gz` files. Check the actual locked or adaptive horizon and estimated live latency before interpreting capacity. A clean run at a higher horizon pays for that buffering. A stopped device, failed launch, timeout or mismatched layout is retained as a failure. For errors after launch, check `session` for the renderer crash flag and any observed process exit status or signal before teardown. The comparison process returns a nonzero exit status for invalid trials. Report the highest **tested** fully clean count and the next tested failure alongside exceptional runs. Do not extrapolate a ceiling from one sample or from missing telemetry.

Use `--from-start --within-40` for capacity at the original 40 ms budget. This requires every measured phase to stay within the 40 ms render horizon, including the native alignment allowance. It also checks the largest sampled horizon, so a change between block observations can disqualify a trial. The default adaptive report includes any extra buffering. The stricter report retains each miss and lists any row above the budget or missing evidence. Add `--min-seconds=30` to require three pairs at one duration of at least 30 seconds. Shorter contrary results still disqualify the count. The report checks both elapsed audio frames and scheduled blocks against the sweep’s 96% minimum duration, the per-track note counts, and nonzero metered audio from every track. A held part can sound without another note-on during the observation.

After loading, the sweep waits for the mixer's normal startup grace period to expire. It never resets an XRUN counter. Each phase records the first observed frame, the loading deadline and the number of clocks and commands subject to suppression. A zero from an unobserved or masked window cannot qualify as a clean trial. Evidence of a miss still disqualifies it.

The clock probe checks every observed scheduling target against the requested lock or the current adaptive horizon, including native block alignment. It requires observations during startup, playback and drain. A gap between successive scheduled frames remains visible across those boundaries, even during a suppression window in the mixer. Available browser output counters add evidence of dropouts. Missing counters or a muted test cannot establish physical output quality.

The probe compares each scheduled block against the complete device set, including returns and master inserts, then drains for 250 ms. Inspect `missingModuleReplies`, `overdueMissingModuleReplies`, `duplicateModuleReplies` and `latePcmReplies`. Duplicate detection retains completed blocks for a bounded window (`duplicateWindowBlocks`). It cannot establish that no older duplicate was received. XRUN units are starved track quanta and a single stall can affect many tracks. `badSeconds` groups observations by wall time. Check peaks, note activity, horizon, track count, layout hash and module send counts along with the counters.

`TARGETS=chromium` uses the full Chromium binary in headless mode. By default CDP throttling applies to the main page target. Other renderers, workers and the Rust helper can run at different speeds. Renderer task time comes from CDP, process CPU and RSS from macOS process samples. One busy core is 100%. The busiest renderer process can contain more than one thread. Use only complete process samples, and check ambient CPU during both arms.

### Verify which renderers slow down

By default, the sweep sends the CDP rate to the top page as in #109. An out-of-process applet can run at normal speed. Use a separate `THROTTLE_SCOPE=frames` series to attach to every available child target as well. A frame sharing a parent session inherits that rate. The sweep records the scope and number of sessions and rejects a frame change during this measurement. Reports keep the two scopes separate. Rows from older harnesses use the page scope. The summary chart accepts only page-scope trials.

Run this stopped-transport check separately from playback. It repeats identical integer arithmetic on the Studio page, a streaming instrument and an insert in a rotated rate order. Compare elapsed times with the 1× run for that same target and trial. Neither scope simulates a slower sound device or sets a CPU rate for the native helper.

```sh
for scope in page frames
do
  for channel in shell chromium desktop
  do
    (
      unset CHANNEL TARGET WUBL_BENCH_DIR
      case "$channel" in
        chromium) export CHANNEL=chromium ;;
        desktop) export TARGET=desktop WUBL_BENCH_DIR="$FEATURE_PACKAGE" ;;
      esac
      DIST="$b" THROTTLE_SCOPE="$scope" OUT=test-results/sweep/rates.jsonl \
        node tests/bench/sweep/throttle.mjs
    )
  done
done
THROTTLE_SCOPE=frames TARGETS=chromium,desktop THROTTLES=1,2,4 COUNTS=16,32,48 \
  MODES=lock,adaptive TRIALS=3 SECS=15 \
  node tests/bench/sweep/compare.mjs "$a" "$b" test-results/sweep/frames.jsonl
```

## Trace and isolate

```sh
DIST="$b" PROFILE=1 OUT=test-results/sweep/profile.jsonl pnpm bench:sweep 16,64 1 1.15 lock
DIST="$b" STARTUP=1 OUT=test-results/sweep/start.jsonl pnpm bench:sweep 64 1 5 lock
node tests/bench/sweep/planner.mjs "$base"
node tests/bench/sweep/envelope.mjs "$base"
DEVICE=fx-saturate node tests/bench/sweep/envelope.mjs "$base"
node tests/bench/sweep/fifo.mjs "$base"
```

Profiling adds overhead. Run it separately. The trace records instrumented CPU time by thread and category, including style, layout, paint and GC. Allocation samples cover the page target only. The bounded trace can truncate under load. Shorten it and repeat if this happens. A missing worker or missing thread timestamp means that CPU measurement is unavailable. The startup probe times the first two seconds of scheduler, message and DSP activity. The planner and envelope comparisons require both checkouts' dependencies and compare output while timing.

The normal sweep also records two different startup intervals. `ready16Ms`
measures wall time from launching a fresh process with a disposable profile
to all 16 initial devices streaming and the audio clock advancing. The OS
file cache may be warm. `playToPlanMs` measures Play to the first playing
block after the requested workload has settled. Neither measures sound at a
physical output. The JSONL field `wasmResources` lists the main page's Wasm
resource timings at readiness. Use the parity checks to establish execution.
Desktop host hashes cover the packaged relay and verification programs when
present. The audio helper retains its own hash.

## Exercise routing, live input and exports

```sh
DIST="$a" ARM=baseline MODE=lock WORKLOAD_MODULES=32 DURATION_SEC=300 \
  OUT=test-results/sweep/editors.jsonl pnpm bench:workload
DIST="$b" ARM=feature MODE=lock WORKLOAD_MODULES=32 DURATION_SEC=300 \
  OUT=test-results/sweep/editors.jsonl pnpm bench:workload
DIST="$b" WUBL_BENCH_DIR="$FEATURE_PACKAGE" TARGET=desktop MODE=sink TRIALS=3 PROBES=12 \
  OUT=test-results/sweep/sink.jsonl pnpm bench:sink
WUBL_BENCH_BASELINE_DIR="$BASELINE_PACKAGE" WUBL_BENCH_FEATURE_DIR="$FEATURE_PACKAGE" \
  DIST="$b" TRIALS=3 pnpm desktop:bench "$a" test-results/sweep/desktop
```

Set `WORKLOAD_START=settled` on both arms to start with the mixer's counters active. The default `immediate` stress test presses Play as soon as the last device is ready after placing the scenes. With immediate playback, a load grace period can hide starvation. The harness returns `cleanFromStart: null` for a seemingly clean but masked start and keeps any observed failures.

`bench:workload` plays a dense looping song while switching MIX and ARRANGE, with a pre-fader and post-fader send, bus inserts, one track-sidechained vocoder and a second driven by a 440 Hz signal through the live FIFO. The browser receives a synthetic MediaStream through the capture worklet. Packaged Electron uses the Rust test input after verifying the simulated session. It measures two animation frames after each change and records transport health and signal peaks. It disconnects live input before rendering two offline WAVs. Compare the hashes across both builds as well as within each build. Set `CHANNEL=chromium` or `TARGET=desktop WUBL_BENCH_DIR=...` for other hosts. Match `DIST` to each package.

Use `CAPTURE_FLOW=1` for a separate, instrumented live input run. The probe compares both channels of every complete captured chunk that enters and leaves the FIFO during the observation. It balances arrivals and unique reads against the initial and final queue sizes, checks successive frame numbers and reports the largest burst of reads between pushes. It records wall time from input arrival in the renderer to FIFO read and the lead from that arrival to the requested mixer frame. Web uses the AudioContext clock. Desktop uses the latest reported mixer clock, which can lag by a block or more under load. This excludes capture buffering before the renderer, output buffering and physical I/O. The probe keeps at most 65,536 readings, sufficient for the five-minute workload. Overflow, underflow, missing or different samples invalidate the input check.

For a separate stress test on builds with the governor, request three 10 ms render-ahead increases at the first decisions after 2, 4.5 and 7 seconds. This overrides only the advice coming out of the policy. The playback code still decides whether to apply it. The test records the proposed and observed horizons, queued frames and lost input separately from the mixer counters. A missing step fails the check. Keep these synthetic decisions out of capacity comparisons.

```sh
WORKLOAD_MODULES=32 WORKLOAD_START=settled MODE=adaptive DURATION_SEC=11 \
  CAPTURE_FLOW=1 CAPTURE_STEPS=1 OUT=/tmp/input-steps.jsonl node tests/bench/sweep/workload.mjs
```

Set `WORKLOAD_CPU_AFTER=15` on both arms of a 22-second or longer workload to sample process CPU a second time after the song switch. The extra snapshot runs between editor updates. `sustained.cpu` always describes the full observation. `sustained.endingCpu` records the actual offset and duration of the shorter window. Use it only when `complete` is true on both arms. A process exit or launch across that window invalidates its CPU comparison. A window shorter than five seconds returns `null`. Keep every startup and audio counter in either case.

### Separate elapsed time from mixer thread CPU

On macOS, use the two [packaged builds](#set-up) and a fresh directory on the same APFS volume. This diagnostic clones each app and replaces the helper inside the clone. The replacement accepts only the simulated driver, measures the calling thread with `CLOCK_THREAD_CPUTIME_ID`, and uses a separate writer thread. Its extra clock reads and queue traffic change timing. Keep these observations separate from the normal sweep. The script uses the cached Rust dependencies from `desktop:build`.

```sh
(
set -e
samples="$(mktemp -d "$PWD/test-results/sweep/clock.XXXXXX")"
node tests/bench/sweep/callback-cpu.mjs "$base/apps/desktop/audio" "$BASELINE_PACKAGE" "$samples/baseline"
node tests/bench/sweep/callback-cpu.mjs apps/desktop/audio "$FEATURE_PACKAGE" "$samples/feature"
for run in baseline-1 feature-1 feature-2 baseline-2 baseline-3 feature-3; do
  arm="${run%-*}"
  trial="${run#*-}"
  studio="$a"
  if [ "$arm" = feature ]; then studio="$b"; fi
  log="$samples/$arm-$trial"
  WUBL_TEST_CLOCK=1 WUBL_BENCH_HARDWARE=0 TARGET=desktop \
    DIST="$studio" WUBL_BENCH_DIR="$samples/$arm" ARM="$arm" TRIAL="$trial" \
    WORKLOAD_MODULES=64 MODE=adaptive DURATION_SEC=120 CAPTURE_FLOW=1 \
    WORKLOAD_START=settled WORKLOAD_CPU_AFTER=15 WUBL_CALLBACK_SAMPLE_FILE="$log.csv" \
    OUT="$log.jsonl" node tests/bench/sweep/workload.mjs || echo "Review failed run in $log.jsonl"
  test -s "$log.csv" && test -s "$log.jsonl" || exit 1
done
)
```

The first CSV record contains a sleep check and its wall and thread times in nanoseconds. Later records contain the ending frame, cumulative callback count, elapsed nanoseconds, thread CPU nanoseconds and cumulative over-budget count. They cover every callback taking at least 500 µs and every 256th callback, including periods outside the playback test. The queue is bounded. An overflow fails the helper. Keep the actual meter counts as the authority for deadline misses. A long elapsed interval with little CPU time can indicate a delay in scheduling the thread. These samples alone cannot identify its cause.

### Separate renderer stalls from normal playback

Use the matched packages from [set up](#set-up). Each run deliberately blocks the shell 24 times. Within each of three rounds it tries 50 and 100 ms interruptions at 0, 3, 6 and 9 ms after a clock message. The order rotates by trial. Every interruption has 500 ms of recovery. The table of individual events records the actual clock age at the start of each interruption. The mixer stays at a 40 ms lock. Production recovery after a skipped block can issue a quiet command. The probe records these commands, scheduler skips, starved quanta and late arrivals. Keep all of these stress runs outside capacity estimates.

```sh
export WUBL_TEST_CLOCK=1 WUBL_BENCH_HARDWARE=0
for trial in 1 2 3 4 5 6
do
  set -- baseline feature
  if [ "$((trial % 2))" = 0 ]; then set -- feature baseline; fi
  for arm in "$@"
  do
    case "$arm" in
      baseline) studio="$a"; bundle="$BASELINE_PACKAGE" ;;
      feature) studio="$b"; bundle="$FEATURE_PACKAGE" ;;
    esac
    ARM="$arm" TRIAL="$trial" DIST="$studio" WUBL_BENCH_DIR="$bundle" \
      OUT=test-results/sweep/stalls.jsonl node tests/bench/sweep/stalls.mjs
  done
done
```

### Swap tracks before either block returns

The [swap probe](swap.mjs) swaps the first two tracks in the playing demo in a microtask immediately after both instruments receive render requests for one frame. It observes the actual applet replies and the host's next-stage decisions. A valid run requires both replies, continued processing on each channel and all 16 devices streaming after each edit. Both jobs must finish on their original mixer rings without any increase in dropped blocks, XRUNs, skipped plans or cancellations. The comparison build at `9442e80` exits with status 1 when it misroutes the replies. Keep these deliberate interruptions separate from the capacity sweep.

```sh
export OUT=test-results/sweep/swap.jsonl ARM=feature DIST="$b"
node tests/bench/sweep/swap.mjs
CHANNEL=chromium node tests/bench/sweep/swap.mjs
TARGET=desktop WUBL_BENCH_DIR="$FEATURE_PACKAGE" node tests/bench/sweep/swap.mjs
unset OUT ARM DIST
```

For the older build, set `ARM=baseline`, `DIST="$a"` and use `WUBL_BENCH_DIR="$BASELINE_PACKAGE"` for desktop.

### Change projects with a block outstanding

Run the live onset probe against two builds with the load governor. Replace the stopped starter song in the same task as the next live audition dispatch, allow 14 seconds of adaptive playback and check the new song's mixer tap. A structural edit retires cancelled chains individually. A stopped project replacement can also clear remaining measurements when the last original processor closes. Retired counts are cumulative in `routing.retiredMeasurements`. The probe records the difference, the number of governor updates that reported a stall and the longest resulting cooldown. Playback, delivery, native callback and export checks remain active.

```sh
REPLACE_PENDING=1 MODE=control HORIZON=adaptive WARMUP_MS=14000 TRIALS=3 PROBES=12 \
  DIST="$b" OUT=test-results/sweep/replacement.jsonl pnpm bench:sink
```

### Check a load estimate before editing

Start from the dense song. Each trial first plays eight tracks, then grows the same session to 16 and 32 tracks. At each size it adds one Saturate to KIT and duplicates that entire track. Each edit stays in the project for the next measurement. Playback starts at bar 57 with a 40 ms lock. Each stage allows two seconds to settle, then polls the real performance report every 250 ms for five seconds. The pre-edit estimate predicts **total load** after the change. Compare it with the post-edit load in percentage points. The report can vary with other activity even if the song stays the same.

```sh
for trial in 1 2 3
do
  DIST="$b" TRIAL="$trial" OUT="test-results/sweep/projection.jsonl" node tests/bench/sweep/projection.mjs
  DIST="$b" CHANNEL=chromium TRIAL="$trial" OUT="test-results/sweep/projection.jsonl" node tests/bench/sweep/projection.mjs
  DIST="$b" TARGET=desktop WUBL_BENCH_DIR="$FEATURE_PACKAGE" TRIAL="$trial" \
    OUT="test-results/sweep/projection.jsonl" node tests/bench/sweep/projection.mjs
done
```

Compare the median of `before.samples[].effectLoad` with that of `effect.samples[].load`. Compare `effect.samples[].chainLoad` with `copy.samples[].load`. A `poly-reference` estimate uses the calibrated patch because this session has no unreduced measurement for that kind yet. The experiment requires active streaming devices and signal on every track. Use the paired sweep for capacity measurements.

### Check playback meter cadence and recovery

This probe keeps the transport stopped, disables input acquisition and injects a reproducible sequence of levels. It checks the input indicators in RECORD and the inspector at a requested 60, 15 and 60 fps. Each interval spans 120 animation frames. It also collects thread CPU, style and layout costs and the centre row of pixels at five fixed levels. Capture integrity uses the separate `CAPTURE_FLOW` test.

```sh
(
for channel in headless chromium; do
  for trial in 1 2 3; do
    set -- baseline feature
    if [ "$trial" = 2 ]; then set -- feature baseline; fi
    for arm in "$@"; do
      d="$a"
      if [ "$arm" = feature ]; then d="$b"; fi
      (
        unset CHANNEL
        if [ "$channel" = chromium ]; then export CHANNEL=chromium; fi
        DIST="$d" ARM="$arm" TRIAL="$trial" OUT=test-results/sweep/input-levels.jsonl \
          node tests/bench/sweep/input-levels.mjs
      )
    done
  done
done
)
```

### Inspect retained editors

To check builds that retain MIX and ARRANGE, run `EDITOR_AUDIT=check` with `bench:workload`. Each sample records `js`, the time through the next microtask after the preset change, and `valid`, whether the requested editor is visible and the hidden one is inert with zero size. The two-frame delay includes an opportunity to display the new view. Neither timing measures actual GPU presentation.

To isolate the changes, build [e4dc224](https://github.com/sandwichfarm/wubl/commit/e4dc2241ed51cace1ab29a9feb90987359aa524a) with and without `apps/studio/src/ui/retained-reads.ts` from [bf06092](https://github.com/sandwichfarm/wubl/commit/bf06092e906d5cbfbf60b39a5a00d4518f13df9c). Run each build with `EDITOR_AUDIT=check` for its own styles, then `EDITOR_AUDIT=contain` to apply the hidden-pane style during that trial. Rotate all four conditions for each browser repetition. The CSS-only comparison on desktop uses the earlier packaged build.

```sh
WORKLOAD_MODULES=64 MODE=lock DURATION_SEC=18 EDITOR_AUDIT=check \
  DIST="$b" OUT=test-results/sweep/panes.jsonl pnpm bench:workload
```

### Check a freeze recommendation

Use the starter song with an eight-bar GROOVE scene and three extra Saturate inserts on PAD. Each run asks for the costliest eligible track, freezes it, plays the result, unfreezes and plays again. The active processor count changes from 10 to 5 to 10 on purpose. Keep this experiment outside the capacity sweep.

The three playback windows use a 40 ms lock and full quality. Each window waits 1.5 seconds and then samples 24 times at 250 ms intervals. Check CPU only where the process set stayed complete. The last step compares the stored stereo samples against a fresh post-effect tap after removing the declared insert latency. The discarded tail must stay at or below the freeze silence threshold.

```sh
for trial in 1 2 3
do
  (
    export TRIAL="$trial" OUT=test-results/sweep/freeze.jsonl DIST="$b"
    node tests/bench/sweep/freeze.mjs
    CHANNEL=chromium node tests/bench/sweep/freeze.mjs
    TARGET=desktop WUBL_BENCH_DIR="$FEATURE_PACKAGE" node tests/bench/sweep/freeze.mjs
  )
done
```

### Verify reversible quality

Run this functional check separately. It supplies simulated pressure to the real governor while a Piano plays at a 40 ms lock. It checks opt-in, recovery, a user edit while reduced, opting out, and equality of the exported audio during a live reduction.

```sh
DIST="$b" node tests/bench/sweep/quality.mjs
DIST="$b" CHANNEL=chromium node tests/bench/sweep/quality.mjs
DIST="$b" TARGET=desktop WUBL_BENCH_DIR="$FEATURE_PACKAGE" node tests/bench/sweep/quality.mjs
```

For a separate fault test, set `QUALITY_FAULT=before` or `QUALITY_FAULT=after`. The harness interrupts the first automatic tier change in transit, then restores the requested patch on the indicated side of the disconnect notification. Use `QUALITY_FAULT=withdrawn` to simulate a quality decision between audio blocks and opt out before the next render. Use `QUALITY_FAULT=patch` to lose a whole patch restore after changing TOUCH on the processor alone. The replacement channel must restore the project's TOUCH setting even if no pending render mentions it. All four checks query the same Piano processor with `state.get` after the authorized replacement channel opens. Expect lost audio during this test. Verify that the processor and project agree after recovery.

```sh
for when in before after withdrawn patch
do
  QUALITY_FAULT="$when" DIST="$b" node tests/bench/sweep/quality.mjs
  QUALITY_FAULT="$when" DIST="$b" CHANNEL=chromium node tests/bench/sweep/quality.mjs
  QUALITY_FAULT="$when" DIST="$b" TARGET=desktop WUBL_BENCH_DIR="$FEATURE_PACKAGE" node tests/bench/sweep/quality.mjs
done
```

### Isolated DSP and scheduling costs

The following commands compare a deterministic stereo render or scheduled event stream before timing. Use the same machine and run them one at a time outside the playback sweep.

```sh
for kind in poly acid keys drums dust fx-saturate fx-reverb fx-delay fx-tape
do
  DEVICE="$kind" node tests/bench/sweep/envelope.mjs "$base"
done
DEVICE=drums PATCH=pile node tests/bench/sweep/envelope.mjs "$base"
DEVICE=drums PATCH=idle node tests/bench/sweep/envelope.mjs "$base"
DEVICE=fx-tape PATCH=static node tests/bench/sweep/envelope.mjs "$base"
for patch in default static
do
  DEVICE=fx-saturate PATCH="$patch" TRIALS=9 node tests/bench/sweep/envelope.mjs "$base"
done
for patch in default bass expressive strikes unison
do
  DEVICE=poly PATCH="$patch" TRIALS=9 node tests/bench/sweep/envelope.mjs "$base"
done
for patch in default steady expressive filter glide
do
  DEVICE=acid PATCH="$patch" TRIALS=9 node tests/bench/sweep/envelope.mjs "$base"
done
DEVICE=keys PATCH=expressive node tests/bench/sweep/envelope.mjs "$base"
TRIALS=7 node tests/bench/sweep/native-mixer.mjs "$base" . > test-results/sweep/mixer.jsonl
for view in roll timeline groove tracker record
do
  EDITOR_VIEW="$view" TRIALS=3 pnpm bench:editors "$a" "$b"
  EDITOR_VIEW="$view" CHANNEL=chromium TRIALS=3 pnpm bench:editors "$a" "$b"
done
TRIALS=6 node tests/bench/sweep/pcm.mjs "$base"
CHANNEL=chromium TRIALS=6 node tests/bench/sweep/pcm.mjs "$base"
node tests/bench/sweep/planner.mjs "$base"
node tests/bench/sweep/fifo.mjs "$base"
```

The mixer fixture compiles disposable copies of both Rust mixers in release mode. It calls the mixer directly with identical inputs across 0, 8, 32, 64 and 73 active rings. The 48 kHz case uses 128 frames per callback. The 44.1 kHz and 96 kHz cases vary callback lengths to check phase continuity. Every pair must agree on frame counts, callbacks and exact stereo sample hashes. The fixture never opens an audio device. The separate piano-roll benchmark measures selection through forced layout with playback stopped. It checks matching visible note counts on each page.

Planner and FIFO comparisons use the same production entry points as
`pnpm test:parity`. The unmeasured pass verifies one Wasm plan per block
or one Wasm FIFO read per distinct block, including re-reads served from
the cache. The release-era JavaScript checkout still works as either arm.
The planner reports construction and Play in `setupMs` separately from
the 1,000-block loop. Include both when comparing the cost of a new song.

The timeline variant mounts 1,024 regions. With playback stopped, it times 32 synthetic tick changes per sample, letting reactive updates flush between ticks. It measures 32 samples after four warmups and checks the final tick, playhead position and region count. The geometry check runs outside the timed interval. The playback workload measures actual editor changes under audio load.

The Groove test checks playing and queued cells and clip progress across 64 tracks. Tracker tests virtualized, multi-lane playback highlights, scrolling, stop and the bottom editor. Record supplies a synthetic clip with microphone access disabled. It compares pixels across cursor, trim, gain, source and geometry changes. Default pixel density is 1. Repeat with `EDITOR_DPR=1.25`, `1.5`, `1.75` and `2` to cover fractional and high densities. A separate resize probe checks whether a fractional edge accumulates color as the playhead moves. Interior pixels have to match at every size. `OUT=path.jsonl` saves the raw batches, artifact digests and evidence from both builds.

Use `LAYOUT=groove` for the dense song with the clip launcher open. In addition to audio timing, the sweep measures style and layout counts and time on the page. It reads meter targets after the timed window. A missing bar, no active level, an incorrect dB mapping or a mismatch with the accessible value invalidates the run. The two master channels are checked separately.

```sh
LAYOUT=groove COUNTS=64 TRIALS=3 THROTTLES=1 SECS=10 MODES=lock \
  TARGETS=shell,chromium node tests/bench/sweep/compare.mjs "$a" "$b" test-results/sweep/groove.jsonl
```

The PCM test uses a local MessageChannel to isolate sending and validation. It rotates trial order and checks sequence numbers, encoding, block length, signal and the identity of the outgoing buffer. Each checkout uses its own block validator. For baselines predating the validator, the intermediate `scratch` case uses the new sender with the old validation loop. The real INC route still clones guest messages. Run the song sweep to include that cost.

### Sink worker and control

`bench:sink` exercises Poly → fx-saturate with `MODE=control|sink` and `TARGET=web|desktop`. It captures a stereo reference, live timing, routing, recovery and two offline renders. The fault probe holds one live note, terminates the worker, then measures mixer output in 256-frame bins. It records both the longest and total quiet time. A nonzero gap always counts as an interruption, even within the configurable recovery limit. The later attack is a separate test.

A timing probe records the scheduler frontier at key down and key up. It finds the first sample above 0.0001 inside the pressed interval. The pre-roll must be quiet, the final held block must still have signal and the last 512-frame block must be quiet after release. The first valid onset supplies the 2,048 stereo values used for a paired comparison. Missing data, overlap and nonfinite audio invalidate the probe.

Recovery measurements start immediately before worker termination. The page polls every 100 ms. The last negative observation and first confirmed recovery bound the elapsed time. If the first poll succeeds, the lower bound is zero. A timeout has no upper bound. These observations can include delays on the page. Use the mixer capture to measure audible interruptions.

For a zero-latency Filter slot on Poly, supply `SLOT=stereo`, `mid`, `side` or `dry`. The first three use a 60% insert blend. Dry uses 0% and still requires the effect to process every block. Each run measures routing, and the worker run also checks fault recovery. Compare the `sample` array and offline hashes for each pair.

```sh
for slot in stereo mid side dry; do
  for route in control sink; do
    DIST="$b" MODE="$route" SLOT="$slot" WARMUP_MS=2000 PROBES=4 TRIALS=1 \
      OUT=test-results/sweep/slots.jsonl pnpm bench:sink
  done
done
```

For a denser load, set `LAYOUT=blend` on the routing sweep. This alternates stereo, mid and side slots on the same four-note pattern and requires a signal from every track. A worker run reports a failure if it forwards a stage to Studio instead of advancing the chain on the worker.

To measure steady live latency, run both builds with `MODE=control HORIZON=adaptive WARMUP_MS=14000`. Repeat with `HORIZON=lock` at the same warmup. The reported horizon is recorded per note. The onset is the first non-silent stereo frame at the track tap. That is an estimate on the engine clock, before the physical output path.

To interrupt a key transition itself, use a fresh candidate session for each event. The harness terminates the worker immediately before it can forward that event. A pass requires the same device instances to resume, a counted lost block, the expected held or silent signal, and a working subsequent release and retrigger.

```sh
for event in on off
do
  DIST="$b" MODE=sink FAULT="$event" TRIALS=3 PROBES=6 \
    OUT=test-results/sweep/key-fault.jsonl pnpm bench:sink
done
```

For many chains set `LAYOUT=reference`, use even module counts and compare the same artifact with `FEATURE_QUERY='?sink=worker'` and `FEATURE_WUBL_SINK_WORKER=1`. Every scheduled stage must use the requested sink in the dense, Groove and reference fixtures. The live editing workload checks the exact stage count after excluding both vocoder tracks, returns and master effects. Runtime worker sweeps require actual worker placement and traffic. The placement experiment has its own [reproduction guide](repro-572.md).

Capacity reports normally require identical experiment flags. For a deliberate routing comparison, pass `--allow-routing-difference` to capacity.mjs. The report labels the experiment and still requires all other flags to match.

For an independent Chromium callback diagnostic, set `WEB_TIMING=1` on a web sweep without `PROFILE`. A CDP trace reports wall-clock durations per graph quantum and per output callback against their respective frame budgets. Several quanta can share one output callback. The browser's cumulative output underruns, when available, are separate from trace budget crossings and track XRUNs. Tracing affects timing and those rows do not qualify for the unprofiled capacity report. Ordinary web clean results cover module and mixer evidence; they do not prove that the browser output callback had no underruns. Collect this separate muted diagnostic when output-callback evidence is needed.
