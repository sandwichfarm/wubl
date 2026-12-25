# FLOW diagnostic controls

The [standalone operator](../standalone/run.mjs) starts one bounded child. Its 35 minutes include inventory, startup, all observations and cleanup. The child writes into a fresh directory, checkpoints after each cell and exits unsuccessfully on an incomplete series. There are no automatic retries. A power change interrupts the series. Only the operator can authorize a replacement within its reserve.

## Before the measurement freeze

Use Node 26, the repository's pinned Playwright Chromium, macOS with Python 3 and the Xcode command line tools, Cargo and Rust 1.95 or newer. Install the same dependencies as the other Studio benchmarks, including generated FLOW bindings, and prepare the original A/C source trees. The manifest's `builds` entries require `revision` and an absolute `dist`. Set `root` to the corresponding absolute worktree if `dist` is outside `apps/studio/dist`. A, C and D need source and dependencies for the isolated controls. Keep the four builds immutable.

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

From the repository root, build both authoring examples and check the harness. Set `A_ROOT` and `C_ROOT` to the two frozen worktrees. The last check passes one stereo frame through five bindings in isolated, muted browser pages. It opens no Studio project and records no timings.

```sh
rustup target add wasm32-unknown-unknown
D=tests/bench/flow-diagnostics
node "$D/build-guests.mjs"
node --test "$D"/*.test.mjs
/usr/bin/python3 -I -S "$D/libproc.test.py"
node "$D/binding-check.mjs" "$A_ROOT" "$C_ROOT" .
```

## During the authorized series

Use the operator's shared workspace, deadline, archive and journal. The complete matrix already includes this child. For a scheduled diagnostics-only phase, use `node tests/bench/standalone/run.mjs --config "$CONFIG" --out "$OUT" --execute --only diagnostics`. The operator supplies `FLOW_DEADLINE_UNIX_MS`, `FLOW_MATRIX=1`, the muted settings and the tokenizer path to `node tests/bench/flow-diagnostics/run.mjs <manifest.json> <new-output-dir>`.

| Cell | Work and order | Evidence |
| --- | --- | --- |
| Planner | A/D and D/A alternating for six passes per trace. The [existing planner replay](../sweep/planner.mjs) covers sparse, dense and long clips on 64 tracks. | The complete event digest must agree. Each 1,000-block Rust trace must prove 1,000 planner calls. Setup and planning are separate. |
| Transport | ACD, DCA, CAD, DAC, CDA, ADC. Each release wraps the same pass-through function in its own SDK and runs its real Studio host with the starter graph removed. | One outstanding request. Each sends and returns 4,096 bytes. Preserve validation and production timeouts. Record SDK artifact, kernel and PCM digests. |
| DSP | Six alternating pairs of the same soft clipper in the D renderer and through its application-pinned iframe. | Compare direct and delivered costs with the exact same inputs. Quantized direct latency can read zero. Wall throughput includes result retention. |
| Restricted | DE, ED. Mount 16 instances concurrently with only an artifact digest. Run four warm and 32 measured batches of 16 simultaneous half-gain requests. | Per-instance and all-ready times, batch latency and verified PCM. This measures supervised HTML and metered Wasm separately from the bundled path. |
| Launch | ABCDEF, FEDCBA. Start full Chromium in a fresh profile and navigate again in the same process after clearing project state. | Count 16 starter modules, then mount 16 Acid and Saturate modules. Compare navigation-to-ready and replacement graph mount separately. Only the cold landing includes process and local static server startup. The server sends `no-store`, so warm means process reuse. |
| Memory | ACDEF, FEDCA. Play 32 Acid → Saturate chains at a fixed 40 ms lead. Observe 34 seconds after two seconds of startup. | Five process and heap snapshots, allocation sampling, GC and one detailed allocator dump. This score differs from the longer editing and capture workload. |

All audio cells use 48 kHz stereo Float32 and 512-frame blocks. Transport and DSP prepare 32 warm and 375 measured blocks. Every measured PCM sample must match the independent scalar reference. The probe checks outputs after timing. Round-trip latency ends on receipt and includes JavaScript scheduling. The wall interval includes checking block shape and retaining the output. Muted Web Audio and the unpaced controls cannot establish hardware latency.

## Interpreting the evidence

`raw.jsonl` contains the per-cell settings, observations and failures. `summary.json` includes the planned count, raw digest, actual measurements, per-pair cost differences and flags for every increase. The planner contains its six passes in one record. Missing data remains unknown. Match revision, build and harness hashes, browser versions, layout or PCM proofs, observed audio and health before assigning an effect. Neither memory nor launch has enough pairs for a performance win. This harness grants no capacity or reliability verdict.

The Darwin observer reads only the launched browser tree. It converts Mach ticks with the machine's timebase, matches PID and start tick before replacing identifiers with local labels and withholds total CPU if the observed process set changes. CPU is percent of a core. Resident bytes and physical footprint have different accounting. The renderer's main thread counter covers one thread. Other threads contribute to process totals.

[Chromium tracing and performance counters](https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/json/browser_protocol.json) and [V8 heap sampling](https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/json/js_protocol.json) are diagnostic instrumentation. The main isolate's 64 KiB allocation sampler requests collected objects. [V8 GC events](https://github.com/v8/v8/blob/main/src/heap/heap.cc) are observed across recognized processes. Trace collection spans the profile through the final dump. Missing events do not prove zero collections. An incomplete trace cannot establish a GC or allocator comparison. GPU process footprint, IOAccelerator and IOSurface counters overlap and cannot be summed or interpreted as discrete GPU memory. Only allowlisted numeric fields survive collection. The 64 MiB trace buffer is transient.

For authoring, count the complete [Gain HTML](https://github.com/sandwichfarm/flow/blob/59ae7b8bd6d88b49fd7592c6a7f8f524dd3b8516/examples/gain.html), the [Workbench sine document](../../../apps/studio/src/agent/flow-instrument.ts) and their [gain](guests/gain.rs) and [sine](guests/sine.rs) Rust counterparts with `gpt-tokenizer@4.1.2`, `o200k_base`. Both tasks expose the same timed controls and processing behavior. Gain HTML also provides its own slider. The Rust examples use host controls and the SDK's patch support. Each HTML task requires one document, zero external build steps and zero generated bytes. The compiled path uses a shared Cargo project, the FLOW guest and Wubl audio SDKs, one target installation and one build command per module. The build script issues both commands. Shared manifest cost, lock digest, source, generated Wasm and raw and gzip transfer sizes are separate. Static asset totals sum each file compressed independently at gzip level nine. They differ from navigation resource timings.

The operator limits all diagnostics to 2 GiB and retained compressed evidence to 256 MiB in parts below 1 MiB. This child also caps raw rows at 64 MiB and each build's asset inventory at 4 MiB. No stacks, full trace, process names, credentials or command lines belong in the public evidence.
