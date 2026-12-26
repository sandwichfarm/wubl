# FLOW diagnostic controls

The [standalone operator](../standalone/run.mjs) starts one diagnostic child. Its **45 minutes** include inventory, startup, all observations and teardown. The [frozen plan](plan.mjs) has 127 rows. One row contains all planner repetitions. Every other row owns a fresh local, muted full Chromium process. Only the operator can replace an external interruption within its reserve. Product failures, blocked rows and absent results remain visible.

## Before the measurement freeze

Use Node 26, the repository’s pinned Playwright Chromium, macOS with Python 3 and the Xcode command line tools, Cargo and Rust 1.95 or newer. Prepare each source root with its locked dependencies and generated assets. Use the same frozen manifest as the main study. A is JS INC, B is Rust INC, C is Rust NAP-FLOW, D is retained standalone and I is corrected standalone. E and F select compiled and balanced mixed projections from D. W and M select them from I. Each build specifies its full revision, absolute source root, measured Web dist and desktop package. A and I also need a separately hashed `plainDist` built without the graph recorder. Set the approved worker policy before freezing these artifacts.

Install the tokenizer in a fresh directory outside the checkout. The command below uses npm's default registry and lockfile v3. Pin the tarball to `sha512-5GwcLcZd6IqCdrGTTPcoKqbJk8cCWHHsoTHR/uQGZKT29CFcnJEg69qisGbKesQpzxRq9yQO4lBgsaZ8SawcGQ==`. The harness rejects a different lockfile.

```sh
export FLOW_TOKENIZER_ROOT="$(mktemp -d)"
(
  cd "$FLOW_TOKENIZER_ROOT" || exit 1
  printf '%s\n' '{"name":"wubl-author-count","private":true,"version":"1.0.0"}' > package.json
  npm install --save-exact --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org gpt-tokenizer@4.1.2
  printf '%s  %s\n' 164d17670d3553834ed9547fba0ad5401e0fe92b0b9c29fac0c31f250f40a2d4 package-lock.json | shasum -a 256 -c -
)
```

Run the following checks after generating all package assets in the I checkout. Supply the five absolute source roots in order. The binding preflight exercises one paused stereo frame for each of 15 cases plus one playing, event-free, 512-frame block each for the two current SDK kernels. It runs in isolated muted pages, opens no Studio project and reports no timings. The separately generated gain binary must match the source being inventoried.

The [example builder](build-guests.mjs) shares the release compiler's path remapping. This keeps local panic locations out of the measured bytes. Rebuild stale diagnostic binaries before freezing the study. The reader rejects binaries with local paths. Never replace a historical release's modules with the examples.

```sh
rustup target add wasm32-unknown-unknown
D=tests/bench/flow-diagnostics
node "$D/build-guests.mjs"
node --test "$D"/*.test.mjs
node "$D/binding-check.mjs" "$A_ROOT" "$B_ROOT" "$C_ROOT" "$D_ROOT" "$I_ROOT"
```

## During the authorized series

Use the operator's shared workspace, deadline, archive and journal. The complete matrix includes this child. For a scheduled diagnostics-only phase, use `node tests/bench/standalone/run.mjs --config "$CONFIG" --out "$OUT" --execute --only diagnostics`. The operator supplies `FLOW_DEADLINE_UNIX_MS`, `FLOW_MATRIX=1`, muted settings and the tokenizer path to `node tests/bench/flow-diagnostics/run.mjs <manifest.json> <new-output-dir>`. Begin on AC power. Any detected interruption of AC power stops further observations.

The operator registers every order and position before collection. Each even round reverses the preceding order. The seeded [order function](../standalone/order.mjs) skips an already selected pair of permutations. The following table gives the exact orders and decodes lowercase tokens within each series.

| Series | Rows | Order and workload |
| --- | ---: | --- |
| Planner | 1 | AI, IA, AI, IA, AI, IA per trace. The [planner replay](../sweep/planner.mjs) checks the full event digest on sparse, dense and long 64-track scores. Each 1,000-block Rust trace needs 1,000 planner calls in the separate instrumented pass. Setup and planning are timed independently. |
| Transport | 36 | BADIpC, CpIDAB, pIDBCA, ACBDIp, DpIBAC, CABIpD. Each release wraps the same pass-through function in its own SDK. Lowercase p runs I with the historical packed carrier. One outstanding request. |
| DSP | 18 | IDA, ADI, AID, DIA, DAI, IAD. Alternate the direct and projected executions of the same soft clipper within each arm. |
| Restricted at 16 | 12 | WDeEIw, wIEeDW. D and I run supervised HTML. E and W run metered Wasm. Lowercase e and w run the exact same binary with an independent test application pin. |
| Restricted at 64 | 12 | wWeIDE, EDIeWw. Require both 16-instance observations of the same variant to pass. Retain the blocked position on failure. |
| Launch | 18 | WCABFIMED, DEMIFBACW. Each arm gets a cold and warm landing with 16 starter modules, then a replacement graph of 16 Acid and Saturate modules. |
| Profile and observer controls | 30 | BiyDpMFEAaxCqWI, IWqCxaAEFMpDyiB. Each uppercase token runs a profile. For A and I respectively, a and i omit the profiler, p and q also omit the graph overlay, x and y additionally switch to process boundary sampling. |

## What the controls measure

All audio probes use 48 kHz stereo Float32, 512-frame blocks and 4,096 bytes per full block in each direction. After starter readiness, the browser navigates to a fresh, CSP-matched page on the local origin. Each isolated probe loads the selected release's public `@wubl/host` entry in a separately hashed in-memory bundle. No test fixture is added to Studio, a product registry or a distributed build.

The [fixture policy](isolated-host.mjs) rebuilds the two named kernels independently from the pinned SDK and checks each digest. For an I native SDK probe, only the matching test kernel and the genuine reviewed Saturate document and processor are registered in the isolated host. An unregistered application-pinned HTML document selects the historical path. The I packed control uses exactly the same document under the existing compatibility policy. The contrast changes **both carrier and dispatch** from packed with deferred callbacks to native with guarded callbacks. It cannot attribute the delta to serialization alone. Neither isolated contrast establishes a practical application routing advantage.

Transport and DSP prepare 32 warm and 375 measured blocks. Restricted and pinned controls mount all instances concurrently, then run four warm and 32 measured simultaneous half-gain batches. Each release uses the same gain HTML or the same compiled gain bytes supplied by the I diagnostic examples. Their source, lockfile, compiler, artifact sizes and digests accompany the run. Application workloads retain each release's own built-in binaries.

- `receiptMs` ends at delivery through the actual host, SDK, callback and Promise scheduling. Historical host validation remains intact. `batchMs` additionally includes an identical consumer check of the interval, exact backing, finite samples and generated level plus retention of output references. All source samples here are within ±1.
- `elapsedMs` covers the measured batch sequence. Input preparation, output concatenation, detached-buffer and alias checks, exhaustive oracle comparison and SHA-256 follow separate paths outside that interval. Both projected and direct DSP use the same Promise aggregation. The original INC loopback stays active. Wave duration over 10.67 ms is diagnostic. The 8 s admission ceiling and 1,500 ms unresponsive-device limit remain in force.
- Timer granularity can produce zero samples. Preserve every batch and receipt, clock step, nearest-rank percentiles, maximum, per-instance readiness and all-ready time. Differences within a coarser clock tick are unresolved.
- Cold launch includes process and local server startup. Warm launch reuses Chromium while clearing origin project state. The local server sends no-store responses. Record navigation readiness, graph synchronization, streaming readiness, the additional 600 ms settle, actual processor placement and resource sizes independently.

The [offline checker](studio.mjs) also compares each archived PCM digest with a frozen reference. For block `b` and interleaved sample index `i` in 0–1023, use `u = (31*i + 17*b) % 2048 - 1024`. Append the following values in little-endian Float32 order before SHA-256.

| Probe | Block indices | Sample | SHA-256 |
| --- | --- | --- | --- |
| Pass-through | 32–406 | `u / 1024` | `f129f0ac7921c1f18d0790c238033e49af67c9c3ab4abb6ac07d52c9a1130b34` |
| Soft clipper | 32–406 | `u / (512 + abs(u))` | `6f878de597ecfa81b72a728de2f2148e9df5311b3a2369e721c4f448e36720ec` |
| Half gain | 4–35 | `u / 2048` | `0d84627be78fd9f212a5b9eb1b7d6057a8063a78695ff63690ad82e0d18f6187` |

## Profiles, process coverage and observer effects

Each Web profile plays 32 Acid → Saturate chains at a locked 40 ms lead. After two seconds of startup, the matched window lasts 34 seconds with 1,632,000 target frames, followed by 250 ms of drain. Five elapsed checkpoints preserve schedule, actual time, frame position, application health and process roles. Reject adaptive quality, any reduced module, an unlocked horizon or missing skip counts. Instrumented builds also record graph and sink evidence before Play through drain. Plain controls quantify observer costs over equal elapsed time. They have no independent delivered-work denominator.

The shared [process recorder](../standalone/process-run.mjs) and [offline replay](../standalone/process-report.mjs) identify the browser tree by PID and birth. The terminal receipt, independent clocks and interval checks gate separate reconciled, strict, main-thread and memory estimates. No survivor-CPU fallback is used. Resident bytes and physical footprint have different accounting. Peaks are simultaneous sums. The observer boundary control intentionally omits continuous memory. Startup and shutdown, including process churn, remain in the sidecars. Neither browser playback nor the unpaced controls establish hardware input latency.

[Chromium tracing and performance counters](https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/json/browser_protocol.json) and [V8 heap sampling](https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/json/js_protocol.json) run only in uppercase profile cells. The first trace starts before the first process boundary so the tracing service is part of the census. Keep its process cost. The main-isolate heap sampler uses 64 KiB intervals and requests collected objects. Four bounded trace segments end at the 8.5, 17, 25.5 and 34 second checkpoints. Retain the recording brackets and collection gaps. The final segment requests a detailed allocator dump. No continuous GC rate is inferred across gaps. Missing loss acknowledgement, truncation, unmatched events, unknown identity or reuse invalidates trace comparison. GPU process footprint, IOAccelerator and IOSurface counters overlap and must stay separate.

## Evidence and limits

`raw.jsonl` contains the exact registered position and all retained measurements, failures or exclusion reasons. Each browser directory has its own `process.json`, `process/*.jsonl` and, when armed, `graph.json`. The top-level `summary.json` checkpoints the plan, build inventories, raw byte count and hash, individual statuses, costs and paired differences. Increased costs stay visible. Unqualified metrics are null. Partial evidence never grants a capacity, latency or application performance win.

The authoring inventory counts the complete [Gain HTML](../../../vendor/flow/examples/gain.html), [Workbench sine document](../../../packages/host/src/flow-instrument.ts) and their [gain](guests/gain.rs) and [sine](guests/sine.rs) Rust counterparts through `gpt-tokenizer@4.1.2`, `o200k_base`, alongside UTF-8 bytes. The HTML examples require a single document and zero build steps. Gain HTML provides its own slider. Compiled guests use host controls and a shared Cargo project. Keep shared manifest cost, lock digest, source, generated Wasm and raw and gzip transfer sizes separate. Static asset totals sum each file compressed independently at gzip level nine.

The operator limits all diagnostics to 2 GiB and retained compressed evidence to 256 MiB in parts below 1 MiB. The child caps raw rows at 64 MiB and each build inventory at 4 MiB. If a row would breach the cap, the child records its position, failure and omitted byte count, then marks the rest unstarted. The 64 MiB trace buffer is transient. Exclude private stacks, full trace payloads, native process identifiers, credentials, command lines and local paths from public results.
