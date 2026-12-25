# NAP-INC router comparison

The [dispatch breakdown](diagnostics.md) separates validation, a fixed Rust callback, routing and synchronous delivery. It also compares the revised single-recipient implementation.

> This is a historical transport experiment. The [current processor binding](../../../docs/rust.md#module-compatibility) uses FLOW. These numbers isolate the choice of INC dispatcher on the original release.

This experiment holds the Studio, UI, audio engine and device bytes at
[7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21).
It measures the cost of changing the routing authority in isolation. All three builds use NIP-5D's Web projection and the released device SDK.

## Decision

**Keep Kehto Web in the parent on both measured targets.** Both in-page routers delivered every scheduled reply in all primary playback and editing runs. At 64 modules, moving the router to Wasm increased CPU in all six pairs. The desktop p99 reply improved by 0.3 ms at that point, at a cost of 9.7 more percentage points of one core. Desktop IPC to a separate Rust process missed the 64-module deadline in all three trials. This last result applies to the measured synchronous bridge.

The browser Wasm build added 269,535 bytes to a 13,086,922-byte static distribution. Its Wasm asset was 267,171 bytes raw and 93,972 bytes at gzip level 9. Those raw bytes include 46,823 bytes of optional function names. The native executable added 621,488 bytes. These measurements isolate the router at the reference commit. They do not measure other Rust changes, Linux, Windows, physical output latency or Live.

## Compared builds

| Arm | Routing authority | Handoff |
|---|---|---|
| `web` | Kehto Web in the trusted parent | Released private ports |
| `wasm` | [Patched Kehto Rust](https://github.com/kehto/rust/commit/557b2cba4b7070f7dfce0dce4c9f0d1a61a12b7e) compiled to local Wasm | Same private ports with synchronous delivery callbacks |
| `native` | Same Rust crate in a separate process on desktop | Trusted renderer retains the value while the main process relays control fields and acknowledgments over pipes |

Only the benchmark build imports this fixture. The released Web runtime owns its INC factory privately. The Vite plugin checks the installed file's SHA-256 and replaces a single factory call in memory, after the existing source, ACL, domain and budget checks. The same renderer, sandbox and guest bootstrap run throughout. The two desktop arms with in-page routing have identical desktop host hashes. The native arm adds a main-frame-only, sender-checked IPC path to a disposable copy of the package, enabled only for hidden tests with the simulated clock.

Kehto Rust owns the live registrations, opaque endpoint and channel identifiers, recipient selection, fan-out order and terminal notices. Each registration binds a fresh token to a frozen Web session entry. The trusted adapter retains the browser's structured clone until Rust returns. Only authenticated control fields and measured lengths cross the boundary. The 256 MiB ceiling accommodates a ten-minute, 48 kHz stereo float sample plus metadata. A failed port or oversized value closes the affected channel with a reason. The desktop process waits for receipt or failure before completing a handoff. Its timings include that synchronous IPC cost.

## Measurement protocol

The timed run uses fresh processes, one at a time. Three rounds alternate the two in-page routers. The native arm rotates through all three desktop positions. Each arm gets a cold load with 16 devices, a starter export, dense 16- and 64-device playback with 10 measured seconds per point, and a 12-second 16-device editing workload with synthetic capture, sidechains and two more exports. Both playback probes use 48 kHz, 512-frame blocks, full quality and a 40 ms lock. Output is muted in Chromium and paced by the simulated Rust clock on desktop.

Use `TRIALS`, `COUNTS`, `SECS` and `DURATION_SEC` to repeat points for longer. The driver uses the reference checkout's session, sweep and editing probes for every build. The report retains individual trial values and checks matching layouts, driver versions, runtime fingerprints and rendered hashes. CPU covers the process tree and is omitted when processes churn. A repeated improvement in a material bottleneck with preserved isolation, compatibility and clean playback is required to switch routers. A tie keeps the incumbent.

## Measurements

The host was an Apple M4 Max with 16 cores and 48 GiB of RAM running macOS 15.6. Chromium 159.0.8154.6 used the muted Web Audio path. Electron 45.7.0 used Chromium 156.0.8078.129 and the simulated native output clock. Each row has three fresh processes. Values are medians, with ranges in parentheses. CPU is summed across the process tree, where 100% is one core. RSS is the sum at the end of the interval. Reply and margin are medians of the per-run percentiles in milliseconds. An XRUN is an audio underrun or overrun.

### Dense playback

Clean means the startup, steady and drain checks all passed. A 40 ms scheduler lock can have a larger observed margin because the render quantum adds lead. XRUN columns sum startup, steady and drain counts separately.

| Host | Modules | Router | Clean | CPU % (range) | RSS MiB | Reply p99 ms | Margin p5 ms | XRUNs |
|---|---:|---|---:|---:|---:|---:|---:|---:|
| Chromium | 16 | Web | 3/3 | 27.5 (27.2–27.6) | 1,225 | 1.8 | 42.67 | 0 / 0 / 0 |
| Chromium | 16 | Wasm | 3/3 | 28.8 (28.8–29.2) | 1,241 | 1.9 | 48.00 | 0 / 0 / 0 |
| Desktop | 16 | Web | 3/3 | 35.1 (35.0–37.6) | 881 | 2.0 | 42.67 | 0 / 0 / 0 |
| Desktop | 16 | Wasm | 3/3 | 36.9 (36.6–36.9) | 895 | 1.9 | 42.67 | 0 / 0 / 0 |
| Desktop | 16 | Native | 3/3 | 107.7 (107.6–112.7) | 904 | 7.5 | 42.67 | 0 / 0 / 0 |
| Chromium | 64 | Web | 3/3 | 88.8 (84.8–88.8) | 1,604 | 5.7 | 42.67 | 0 / 0 / 0 |
| Chromium | 64 | Wasm | 3/3 | 93.2 (89.9–95.6) | 1,637 | 6.0 | 48.00 | 0 / 0 / 0 |
| Desktop | 64 | Web | 3/3 | 112.1 (111.7–115.4) | 1,250 | 6.5 | 42.67 | 0 / 0 / 0 |
| Desktop | 64 | Wasm | 3/3 | 121.8 (117.8–124.6) | 1,244 | 6.2 | 42.67 | 0 / 0 / 0 |
| Desktop | 64 | Native | 0/3 | 201.8 (200.4–203.3) | 1,210 | 662.2 | −586.67 | 17,120 / 75,220 / 4,000 |

The 64-module native medians and counters use two partial runs. Both produced silent output and insufficient rendered time. One also lost streaming modules. The third timed out after 30 seconds waiting for readiness. All three are retained in the [raw sweep](runs/sweep.jsonl.gz). The 24 in-page runs received 905,200 replies from 905,200 module sends.

### Load and first export

Launch measures process start through 16 ready devices. It includes first-run outliers and does not reset OS caches. All 15 runs passed the sandbox and channel checks and produced the same starter WAV.

| Host | Router | Ready ms (range) | Starter export ms (range) |
|---|---|---:|---:|
| Chromium | Web | 619 (583–3,566) | 1,023 (1,010–1,066) |
| Chromium | Wasm | 611 (611–634) | 1,067 (1,065–1,068) |
| Desktop | Web | 466 (466–484) | 1,045 (1,027–1,085) |
| Desktop | Wasm | 479 (475–2,351) | 1,092 (1,091–1,096) |
| Desktop | Native | 486 (484–2,663) | 7,317 (6,992–7,464) |

### Editing and synthetic capture

All 15 runs passed from the start, with no XRUNs. All 272,880 scheduled module replies arrived. Export time averages both WAVs in a run before taking the median. A renderer exited during each desktop CPU sample, leaving the full-interval CPU unknown. The two exports per run were byte-identical across hosts and routers.

| Host | Router | CPU % (range) | RSS MiB | Reply p99 ms | Margin p5 ms | Editor p95 ms | Export ms |
|---|---|---:|---:|---:|---:|---:|---:|
| Chromium | Web | 42.3 (41.5–42.5) | 1,309 | 5.5 | 42.67 | 32.9 | 1,149 |
| Chromium | Wasm | 43.5 (43.5–44.1) | 1,314 | 5.4 | 48.00 | 32.2 | 1,154 |
| Desktop | Web | — | 952 | 4.2 | 42.67 | 16.6 | 1,159 |
| Desktop | Wasm | — | 975 | 4.7 | 42.67 | 16.7 | 1,160 |
| Desktop | Native | — | 981 | 17.2 | 42.67 | 17.1 | 8,289 |

### Paired changes

Values are Wasm minus Web, in trial order. Positive CPU means more time used per wall second. Aggregate medians above can differ from the median paired change.

| Workload | CPU points | RSS MiB | Reply p99 ms | Margin p5 ms |
|---|---|---|---|---|
| Chromium 16 | +1.27 / +1.21 / +1.99 | +19 / −2 / +25 | 0 / +0.2 / +0.1 | +5.33 / +5.33 / +5.33 |
| Desktop 16 | +1.50 / +1.86 / −0.66 | +5 / +17 / +15 | +0.1 / −0.1 / −0.2 | 0 / 0 / 0 |
| Chromium 64 | +6.80 / +5.16 / +4.37 | +41 / +44 / +11 | +0.8 / +0.2 / +0.3 | −5.33 / 0 / +5.33 |
| Desktop 64 | +6.11 / +9.69 / +9.16 | −5 / −14 / −2 | −0.4 / −0.2 / −0.3 | 0 / 0 / 0 |
| Chromium editing | +1.22 / +1.09 / +2.56 | +3 / +13 / +5 | −0.4 / −0.1 / +1.1 | 0 / +5.33 / +5.33 |
| Desktop editing | — | +30 / +20 / +31 | +0.2 / +1.3 / −1.4 | 0 / 0 / 0 |
| Chromium 128 follow-up | +6.76 / +5.92 / +8.02 | +201 / +109 / −31 | +3.1 / −0.1 / +0.1 | −2.67 / −5.33 / 0 |
| Desktop 128 follow-up | +8.85 / +6.56 / +11.46 | +19 / +22 / −24 | −1.6 / −0.5 / +6.9 | 0 / 0 / 0 |
| Desktop editing follow-up | +0.61 / +3.14 / −0.03 | +26 / +22 / +15 | +0.3 / +0.4 / +0.3 | 0 / 0 / 0 |

### Separate 128-module follow-up

A [second session](runs/dense128.jsonl.gz) compared only the two in-page routers. Three more alternating pairs per host used 128 modules on 64 tracks with the same 10-second duration and 40 ms lock. Every pair had startup XRUNs. All six Chromium runs recovered for the measured steady interval. All six desktop runs continued to miss deadlines. Both routers qualified at 64 modules and failed at 128. Counts between them remain untested.

| Host | Router | Clean from start | CPU % (range) | RSS MiB | Reply p99 ms | Margin p5 ms | XRUNs |
|---|---|---:|---:|---:|---:|---:|---:|
| Chromium | Web | 0/3 | 186.3 (184.8–186.6) | 2,036 | 36.6 | 21.33 | 1,840 / 0 / 0 |
| Chromium | Wasm | 0/3 | 192.8 (192.2–193.4) | 2,145 | 36.8 | 18.67 | 1,350 / 0 / 0 |
| Desktop | Web | 0/3 | 227.9 (226.8–229.0) | 1,635 | 59.0 | 0 | 4,650 / 5,336 / 0 |
| Desktop | Wasm | 0/3 | 236.7 (235.6–238.3) | 1,636 | 65.9 | 0 | 10,351 / 8,116 / 0 |

### Separate desktop CPU follow-up

The [six editing repeats](runs/editor.jsonl.gz) ran for 22 seconds with the same 16 modules, synthetic capture and editor switching. Before launching them, we chose a second process-tree sample starting after 15 seconds. The earlier full-interval CPU samples remain incomplete. Every later sample had a stable process tree for 7.017–7.028 seconds. Reply, margin and editor measurements still cover each whole workload.

| Router | Clean | Final CPU % (range) | RSS MiB | Reply p99 ms | Margin p5 ms | Editor p95 ms | Export ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Web | 3/3 | 50.8 (49.7–51.3) | 1,004 | 5.1 | 42.67 | 16.5 | 1,197 |
| Wasm | 3/3 | 51.4 (51.3–52.8) | 1,023 | 5.4 | 42.67 | 16.3 | 1,200 |

All 199,792 module replies arrived. There were no XRUNs and the 12 additional edited WAVs matched the primary hash.

## Evidence and scope

The [manifest](runs/artifacts.json) records the artifact and archive hashes. The 60 primary trials ran serially on December 22, 2026 from 20:05 to 20:20 UTC. The [order log](runs/runs.jsonl.gz) retains each start, duration and process status. The [session](runs/session.jsonl.gz), [sweep](runs/sweep.jsonl.gz) and [editing](runs/workload.jsonl.gz) records retain failed and incomplete results. Machine-specific directory names are replaced by `$BASELINE`, `$REFERENCE_PACKAGE` and `$ARMS`.

The [static checks](runs/static.jsonl.gz) covered Chromium 159.0.8154.6, Firefox 159.0 and WebKit 27.2 at both base paths, with no denied requests or page errors in 12 runs. All 24 WAVs matched the starter hash, including the offline exports. Static checks ran under other machine load and qualify correctness only.

| Audio | Bytes | SHA-256 |
|---|---:|---|
| Starter | 6,329,848 | `40174f524ad4e5844997fba872e9a626e65d0e1fd44f5221258533a91b1bb2ce` |
| Edited scene | 3,356,944 | `b881f23d9b41bd116c1f6c60ff5b26a0710c4d332f09f6cd10aec7fbb523b28b` |

The [Kehto Rust fix](https://github.com/kehto/rust/pull/5) carries the same runtime and Web binding code as the measured pin. The Web reference used [runtime 0.33.0](https://github.com/kehto/web/tree/cce65053597a0145130761c2a3689e3a4649d55d/packages/runtime). During contract comparison, a self-addressed channel received its own broadcast and a teardown notice in that release. [NAP-INC](https://github.com/napplet/naps/blob/005a70fd3e3f80f8221219c298c3a74170735b82/naps/NAP-INC.md#channel-management) requires fan-out to exclude the sender. [Kehto Web issue 574](https://github.com/kehto/web/issues/574) and [PR 575](https://github.com/kehto/web/pull/575) cover this case separately. The performance workloads route between distinct endpoints.

Native coverage of the trial crate reached 106/106 executable lines, 235/235 regions and 16/16 functions. Node measured 100% line, branch and function coverage in the three handwritten adapters `adapter.mjs`, `native.mjs` and `desktop.cjs`. The real Wasm binding is exercised by contract and browser tests. Native coverage excludes the Wasm-only code.

To read the primary and supplemental rows from this checkout, run the following.

```sh
runs=tests/bench/router/runs
node tests/bench/router/report.mjs "$runs" "$runs"
node tests/bench/sweep/capacity.mjs --from-start --within-40 --min-seconds=10 "$runs/dense128.jsonl.gz"
```

## Reproduce

Use Node 26, pnpm 10.24, Rust with `wasm32-unknown-unknown`, wasm-bindgen-cli 0.2.130 and the three Playwright browsers. In a separate checkout of the reference commit, run `pnpm install --frozen-lockfile` and `pnpm desktop:build` for macOS arm64 or `pnpm build` for just the browser. The desktop comparison checks that the packaged and standalone Studio builds match. Run the following from the port branch with `base` set to the absolute path of the built checkout.

```sh
export WUBL_TEST_CLOCK=1 WUBL_BENCH_HARDWARE=0 WUBL_TEST_HIDDEN=1
package="$base/apps/desktop/dist/bundles.noindex/wubl-darwin-arm64"
bench=tests/bench/router
mkdir -p test-results
trial="$(mktemp -d "$PWD"/test-results/router.XXXXXXXX)"
export CARGO_TARGET_DIR="$trial/target"
cargo test --locked --manifest-path "$bench/fixture/Cargo.toml"
node "$bench/build.mjs" "$base" "$trial/arms" "$package"
node "$bench/contract.mjs" "$trial/arms"
node "$bench/ipc.test.mjs"
node "$bench/static.mjs" "$base" "$trial/arms" "$trial/static.jsonl"
node "$bench/compare.mjs" "$base" "$trial/arms" "$trial/results" "$package"
node "$bench/report.mjs" "$trial/results"
```

Omit the last argument to both `build.mjs` and `compare.mjs` for a browser-only run. Each output directory must be new. A failing arm sets the comparison's exit code after the remaining runs finish. Run the report even in that case.

The contract test exercises both factories against the same snapshots and host decisions. The static check runs both browser builds at `/` and `/app/` in Chromium, Firefox and WebKit. It blocks other network requests and sockets, disconnects from the static files after warming the render worker, plays and exports offline, saves an edit and verifies it after reload. The port check mounts two sandboxed copies with identical identities. It checks nested Float32Array bits, offsets, backing-store aliases, mutation after send, a 1.2 MB sample, a legacy encoded payload, revocation and the surviving peer.

### Repeat the supplemental runs

Use the same artifacts and test flags as above. The extra 128-module and editing runs use the reference checkout's unchanged drivers. Keep all rows even if playback misses cause a nonzero exit status.

```sh
export BASELINE_PACKAGE="$package" FEATURE_PACKAGE="$trial/arms/wasm/bundle"
export BASELINE_LABEL=web FEATURE_LABEL=wasm
export TRIALS=3 COUNTS=128 MODES=lock TARGETS=chromium,desktop THROTTLES=1 SECS=10 LAYOUT=dense
node "$base/tests/bench/sweep/compare.mjs" "$base/apps/studio/dist" "$trial/arms/wasm/studio" "$trial/dense128.jsonl"

export THROTTLE=1 MODE=lock WORKLOAD_MODULES=16 WORKLOAD_START=settled
export DURATION_SEC=22 WORKLOAD_CPU_AFTER=15 CAPTURE_FLOW=1 TARGET=desktop OUT="$trial/editor.jsonl"
for TRIAL in 1 2 3; do
  export TRIAL
  for position in 1 2; do
    if test "$(((TRIAL + position) % 2))" -eq 0; then
      export ARM=web DIST="$base/apps/studio/dist" WUBL_BENCH_DIR="$package"
    else
      export ARM=wasm DIST="$trial/arms/wasm/studio" WUBL_BENCH_DIR="$FEATURE_PACKAGE"
    fi
    node "$base/tests/bench/sweep/workload.mjs"
  done
done
node "$bench/report.mjs" "$trial/results" "$trial"
```
