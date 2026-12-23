# What the INC router timings include

These experiments explain the [original router comparison](README.md) using the same NAP-INC workloads and [pre-port checkout](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21). Current devices use FLOW. The timing hooks ship only in disposable benchmark builds.

## Results

The first Rust/Wasm router spent an extra **36.12 ms/s on dispatch in Chromium** and **38.72 ms/s in Electron** during actual playback. The paired CPU increases were 5.90 and 7.50 percentage points. The single-delivery revision reduced the extra dispatch time to 34.36 and 36.52 ms/s. Both Rust variants used more CPU in every pair. All 36 trials played cleanly, with 4,344,725 requests and replies passing through the measured dispatcher.

Three pieces of evidence help explain the outcome.

- A fixed reply measured 0.065 µs in JavaScript and 0.456 µs through a Wasm callback with one link. This part requires no endpoint search.
- Even with cached size data, the first router needed 1.477 µs on a request to the last of 30 links. Full checks brought it to 1.899 µs. Size and envelope preparation accounted for roughly 11 ms/s during playback.
- The revised route saved 0.472 µs per request to the last of 30 links and only 0.016 µs per block reply. A workload with two messages per interval pays the return cost on every interval.

A shell endpoint could change the work needed to find a destination. It would leave the callback and payload checks in place. These measurements identify costs in the former adapter. They do not predict the performance of a different protocol, an engine that keeps a whole block in Rust or the current FLOW binding.

## Isolated dispatch

Each value is the median number of microseconds per message. A round runs 60,000 dispatches after warming up each arm with 12,000. Twelve rounds rotate and reverse the order. The last two columns take the median of within-round differences.

| Engine / version / message / links | Rounds | web | return-js | return-wasm | sized | full | alternate | Δ full vs web | Δ alternate vs full |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| chromium / 159.0.8154.6 / render / 1 | 12 | 0.042 | 0.065 | 0.456 | 0.983 | 1.396 | 1.357 | 1.356 | -0.038 |
| chromium / 159.0.8154.6 / render / 30 | 12 | 0.043 | 0.068 | 0.503 | 1.477 | 1.899 | 1.425 | 1.853 | -0.472 |
| chromium / 159.0.8154.6 / insert / 30 | 12 | 0.041 | 0.071 | 0.474 | 1.475 | 1.896 | 1.472 | 1.854 | -0.429 |
| chromium / 159.0.8154.6 / block / 30 | 12 | 0.042 | 0.067 | 0.494 | 0.990 | 1.350 | 1.337 | 1.308 | -0.016 |

The [driver](dispatch.mjs) cycles through 64 already cloned envelopes. A render request carries the start frame and length. An insert request also contains stereo input. A block reply contains stereo output. Each Float32 block is 512 frames and 4,096 bytes. The destination is the last registered link for a request. Each delivery must identify the expected recipient, channel, sender and original payload object. Timing ends at a checked hook. This excludes postMessage, queueing, DSP and other frames.

| Arm | Work measured |
| --- | --- |
| web | Original JavaScript INC router |
| return-js | Fixed recipient and cached control fields, calling the delivery hook from JavaScript |
| return-wasm | Same fixed reply via a [wasm-bindgen callback](fixture/examples/handoff.rs) |
| sized | Cached length and control fields through the first Rust router |
| full | Per-message validation and size accounting with [the first Rust implementation](https://github.com/kehto/rust/commit/557b2cba4b7070f7dfce0dce4c9f0d1a61a12b7e) |
| alternate | Same inputs and validation with [the revised single-delivery path](https://github.com/kehto/rust/commit/9ed4aef9e6fb481ed85c289d659e305f02bebc54) |

The two return controls hold the selected endpoint fixed. The difference between sized and full also includes allocating the prepared envelope. Optimizers treat these loops differently, so the deltas are estimates and need not sum to the total.

## Profiled playback

Six rotation-balanced trials per arm and host use 64 modules, a 40 ms lock and a ten-second measured interval. `wasm` uses the full implementation, and `direct` uses the revised one. Each run gets a new profile and process. Audio output uses a simulated clock on desktop. Messages sum both directions across runs. Clean counts include startup. All timings and CPU figures are medians, with paired differences relative to the web router.

| Host / version / modules / seconds | Router | Clean | Messages | Request µs | Reply µs | Dispatch ms/s | Prepare ms/s | Send ms/s | Δ dispatch ms/s | CPU % | Δ CPU pp |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| chromium / 159.0.8154.6 / 64 / 10 | web | 6/6 | 724230 | 0.44 | 0.48 | 5.56 | 0.00 | 46.70 | — | 95.08 | — |
| chromium / 159.0.8154.6 / 64 / 10 | wasm | 6/6 | 724290 | 3.54 | 3.40 | 41.63 | 10.67 | 49.86 | 36.12 | 100.58 | 5.90 |
| chromium / 159.0.8154.6 / 64 / 10 | direct | 6/6 | 724290 | 3.26 | 3.40 | 39.90 | 10.93 | 49.75 | 34.36 | 100.49 | 5.44 |
| electron-native / 45.7.0 / 156.0.8078.129 / 64 / 10 | web | 6/6 | 723839 | 0.46 | 0.47 | 5.56 | 0.00 | 48.25 | — | 123.48 | — |
| electron-native / 45.7.0 / 156.0.8078.129 / 64 / 10 | wasm | 6/6 | 724143 | 3.82 | 3.59 | 44.36 | 11.74 | 51.00 | 38.72 | 131.02 | 7.50 |
| electron-native / 45.7.0 / 156.0.8078.129 / 64 / 10 | direct | 6/6 | 723933 | 3.43 | 3.63 | 42.19 | 11.38 | 50.45 | 36.52 | 129.64 | 5.99 |

<details>
<summary>Changes against the Web router in each trial</summary>

Changes are in trial order. Subtract the Web result in the same round. Prepare is included in dispatch. Other CPU is simultaneous activity outside the sampled processes.

| Host | Arm | Dispatch ms/s | Send ms/s | Prepare ms/s | CPU pp | Other CPU pp | Reply p99 ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Chromium | wasm | +36.00 / +36.57 / +36.04 / +35.57 / +37.78 / +36.20 | +3.16 / +3.96 / +1.71 / +3.03 / +1.50 / +4.45 | +10.62 / +10.83 / +10.53 / +10.70 / +10.88 / +10.64 | +5.20 / +6.60 / +4.57 / +6.10 / +5.69 / +6.18 | -8.20 / +16.10 / -44.00 / +13.10 / +0.70 / +29.90 | +0.00 / +0.30 / +0.30 / +0.50 / -0.00 / +0.10 |
| Chromium | direct | +34.64 / +34.17 / +34.58 / +33.94 / +34.08 / +34.55 | +4.13 / +4.43 / +1.93 / +2.94 / +1.83 / +2.79 | +11.08 / +10.78 / +11.56 / +11.23 / +10.11 / +10.64 | +5.57 / +6.24 / +4.69 / +5.32 / +5.16 / +6.05 | +10.80 / +24.10 / -40.80 / -12.50 / +1.60 / +29.80 | +0.00 / +0.20 / +0.10 / +0.20 / +0.10 / +0.20 |
| Desktop | wasm | +38.14 / +39.81 / +39.32 / +37.37 / +38.51 / +38.93 | +4.07 / +2.00 / +2.17 / -0.10 / +1.58 / +4.28 | +11.70 / +12.04 / +11.64 / +11.78 / +11.94 / +11.29 | +6.57 / +8.83 / +6.92 / +4.47 / +8.73 / +8.08 | +180.10 / +12.40 / +15.50 / -47.00 / -11.10 / -19.90 | -0.10 / -0.40 / -0.90 / -0.70 / -0.60 / +0.00 |
| Desktop | direct | +36.53 / +36.39 / +37.25 / +37.07 / +36.16 / +36.50 | +4.12 / +0.01 / +4.05 / +1.90 / +3.27 / +0.27 | +11.37 / +11.40 / +11.99 / +11.72 / +11.06 / +11.36 | +7.80 / +1.23 / +6.16 / +8.38 / +5.82 / +4.14 | +43.40 / -14.40 / +2.10 / -26.40 / +13.10 / -30.30 | +0.00 / -0.70 / -0.60 / -0.40 / -0.80 / -0.00 |

</details>

The [meter](meter.mjs) counts render requests and block replies inside the parent dispatcher. Dispatch subtracts the synchronous send hook from elapsed handle time. Prepare is part of dispatch. Send includes synchronous work in the delivery hook. Delivery in the receiving frame happens later. The same payload stays on the JavaScript side throughout routing. No PCM samples are individually converted to JSON.

These durations measure elapsed time inside instrumented calls. Timer overhead, garbage collection and scheduling all influence them. CPU covers the sampled processes, with 100% equal to one logical core. A difference of ten milliseconds per second would be one point of CPU if that time were spent entirely running on a core. The two measurements have different boundaries. Use [the uninstrumented trials](README.md#measurements) for capacity and deadline comparisons.

## Reproduce

Follow the [reference preparation](README.md#reproduce) for macOS arm64, then run this from the port checkout in Bash. Set `base` to the absolute path of the built reference first. The fixture keeps both Git revisions in separate directories. The build reuses the pinned artifact inputs and marks the instrumented trials so the main performance report refuses them.

```bash
set -eu
bench=tests/bench/router
mkdir -p test-results
trial="$(mktemp -d "$PWD"/test-results/dispatch.XXXXXXXX)"
export CARGO_TARGET_DIR="$trial/target"
export WUBL_TEST_CLOCK=1 WUBL_BENCH_HARDWARE=0 WUBL_TEST_HIDDEN=1
package="$base/apps/desktop/dist/bundles.noindex/wubl-darwin-arm64"
cp -R "$bench/fixture" "$trial/alternate"
node --input-type=module - "$trial/alternate" <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs';
const from = '557b2cba4b7070f7dfce0dce4c9f0d1a61a12b7e';
const to = '9ed4aef9e6fb481ed85c289d659e305f02bebc54';
for (const name of ['Cargo.toml', 'Cargo.lock']) {
  const file = process.argv[2] + '/' + name;
  writeFileSync(file, readFileSync(file, 'utf8').replaceAll(from, to));
}
NODE
target=wasm32-unknown-unknown
wasm="$CARGO_TARGET_DIR/$target/release"
cargo build --locked --release --target "$target" --manifest-path "$trial/alternate/Cargo.toml" --lib
wasm-bindgen --target web --out-dir "$trial/alternate" --out-name alternate "$wasm/router_trial.wasm"
cargo build --locked --release --target "$target" --manifest-path "$bench/fixture/Cargo.toml" --example handoff
wasm-bindgen --target web --out-dir "$trial" --out-name handoff "$wasm/examples/handoff.wasm"
ROUTER_TIMING=1 ROUTER_ALTERNATE="$trial/alternate" node "$bench/build.mjs" "$base" "$trial/arms" "$package"
node "$bench/contract.mjs" "$trial/arms"
node "$bench/cost.mjs" "$trial/arms/generated" "$trial" "$trial/isolated.json" "$trial/alternate"
export THROTTLE=1 MODE=lock LAYOUT=dense
unset TARGET CHANNEL QUERY WUBL_SINK_WORKER WUBL_RUNTIME_WORKER WEB_TIMING PROFILE
unset WUBL_BENCH_DIR WUBL_BENCH_EXECUTABLE STARTUP
export OUT="$trial/profile.jsonl"
n=0
for order in 'web wasm direct' 'direct wasm web' 'wasm direct web' \
             'wasm web direct' 'direct web wasm' 'web direct wasm'; do
  n=$((n+1))
  export TRIAL="$n"
  for platform in chromium desktop; do
    for ARM in $order; do
      export ARM DIST="$trial/arms/$ARM/studio"
      if [ "$platform" = desktop ]; then
        unset CHANNEL
        export TARGET=desktop WUBL_BENCH_DIR="$trial/arms/$ARM/bundle"
      else
        unset TARGET WUBL_BENCH_DIR
        export CHANNEL=chromium
      fi
      node tests/bench/sweep/sweep.mjs 64 1 10 lock
    done
  done
done
node "$bench/diagnostics.mjs" "$trial/isolated.json" "$trial/profile.jsonl"
```

[Input hashes](runs/profile-builds.json) and the raw [isolated samples](runs/isolated.json.gz) and [playback samples](runs/profile.jsonl.gz) are included. Recalculate both tables offline with

```sh
bench=tests/bench/router
node "$bench/diagnostics.mjs" "$bench/runs/isolated.json.gz" "$bench/runs/profile.jsonl.gz"
```
