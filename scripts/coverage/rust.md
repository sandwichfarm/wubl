# Rust coverage

Run these commands from the workspace root on Linux or macOS with the same build prerequisites as the studio. The Wasm profiler needs a clang with the WebAssembly backend on PATH. The toolchain below supplies its own matching LLVM tools. The nightly compiler is used only for coverage.

```sh
rustup toolchain install nightly-2026-12-18 --profile minimal --component llvm-tools-preview --target wasm32-unknown-unknown
cargo install --locked cargo-llvm-cov --version 0.9.1
pnpm build
pnpm coverage:rust
```

The full report goes to `test-results/coverage/rust/summary.json` with review tables in `summary.md`. Added lines are measured against `origin/main` by default. Use `--base=<commit>` for another reference, including shallow CI checkouts. The adjacent JSON files are the original LLVM exports. If any suite fails, the command still collects the other targets, exits with an error and marks the report incomplete. Native function tables record the counts used to separate inline tests. The command uses a private target directory and temporary bindings. It removes both after the run. Keep timing and performance checks separate from instrumentation.

For a smaller change, choose one target or a comma-separated list of crate names. Omit the `wubl-` prefix. Target and crate options give a run its own output directory. Positional arguments narrow the Vitest file list. The report records all filters in `selection`. A successful scoped run has `complete: true` and `selection.full: false`. Transitive workspace dependencies may also contribute mappings.

```sh
pnpm coverage:rust --native --only=time,planner
pnpm coverage:rust --wasm --only=time packages/engine/test/time-rust.test.ts
pnpm coverage:rust --native --only=audio,relay
```

A Wasm filter such as `--only=time` builds the same linked engine as the released studio. LLVM can also map the other eight member crates. A native filter still selects individual crates.

## Require full production line coverage

```sh
pnpm coverage:rust --require-full --base=HEAD^1
```

`--require-full` rejects target, crate and test filters before measurement. It requires a complete run of the shared workspace, both desktop packages, the studio and worklet Wasm modules, the independent audio unit profile and both standalone Wasm test binaries. A successful collection can still fail the gate. The command writes both summaries before checking the results so the original counters and missed locations stay available.

Three distinct production source-line counts must each be nonzero and exactly 100% covered.

- `sourceLines` combines native with studio and worklet Wasm.
- `sourceLines.native` uses native evidence alone, including the independent audio unit run.
- `supplemental.withStudio` combines the studio, worklet and standalone mixer and planner Wasm runs. Native hits cannot fill its gaps.

The studio and worklet count in `sourceLines.wasm` stays separate, as do the raw LLVM counts. The gate checks the complete crate and file inventory against Cargo and the checkout, including sources without mappings. [The target rules](./rust-gate.mjs) identify declaration modules, test scopes and files that define functions for just one target. Every emitted production mapping still counts. Linux and macOS compile different audio paths, so the gate uses each runner’s own mapped line numbers and requires the audio sources on both.

The syntax visitor also inventories new and modified functions independently of LLVM. The `functions` field records their source spans, including implementation methods and trait defaults with bodies. Each production span needs at least one LLVM location in the collected targets. An omitted function fails even when every emitted line in the file ran. This additional check also applies to the FLOW guest gate. Distinct source lines, missed regions and per-instantiation function totals remain visible separately.

## How to read the report

- Each target lists mapped files, unmapped files, raw totals, production totals, and individual crate and file counts. `allNative` combines the shared workspace and the two desktop packages. Wasm results are separate because adding them would count shared source twice.
- The separate `sourceLines` table counts each mapped production line once. It combines the [segment view from LLVM](https://github.com/llvm/llvm-project/blob/release/23.x/llvm/lib/ProfileData/Coverage/CoverageMapping.cpp) by source file and line number. One hit on either target covers that line. Inclusive ranges preserve mapped, covered and missing locations. Individual LLVM summaries can count a line more than once when a function and a closure share it.
- When both targets run, `sourceLines.comparison` partitions the same inventory by file and source line. A mapping on only one target can reflect conditional compilation or code generation. For lines mapped on both, the report distinguishes hits on both, only native, only Wasm, or neither. An exclusive hit does not prove a function is unavailable on the other target. For example, the shared mixer also exposes desktop callback functions that browser consumers never call. The worklet counts come from the actual instrumented module in the same Wasm run.
- The inventory covers every Rust file under the selected crates’ `src/` directories. The report retains files without a mapping, including declarations, other target configurations and test modules. A missing map cannot establish coverage. `outsideInventory` retains any other source emitted in the export.
- `raw` keeps the standard [cargo-llvm-cov](https://github.com/taiki-e/cargo-llvm-cov) or LLVM export. Cargo's own filtering applies to external test files. Production counts remove functions inside explicit Rust test scopes, including inline fixtures. The helper in `tests/coverage/rust-runtime/src/bin/scopes.rs` lists those spans from parsed source. Mixed target and test conditions stay in the production count.
- For native files containing test scopes, the reporter groups generic instantiations by source location and merges the maximum counts for each metric. This follows [LLVM’s summary calculation](https://github.com/llvm/llvm-project/blob/release/23.x/llvm/tools/llvm-cov/CoverageSummaryInfo.cpp). If the reconstructed totals differ from the original LLVM summary, reporting stops.
- `gaps` lists zero-hit function, region and branch positions as line and column intervals. Instantiations, inlining and folded branches can give multiple probes at a location. Use the exported totals for percentages.
- The audio protocol tests include real process exits while device threads are active. LLVM can emit out-of-range counters for those threads. The reporter records affected region lines in `unsafeCounterLines`, retains the original LLVM totals, and accepts only positive safe integers as evidence of a source hit. A separate `native-audio-units.json` export measures the binary's unit tests, including the virtual hardware fixtures, without the subprocesses. The source-line union and gap lists include this independent evidence. The LLVM tables use the original all-targets run alone.
- Wasm coverage executes the unit and feature projects through Vitest, including the worklet fixture. It measures the Rust compiled for wasm32 in those tests. Browser compatibility, physical audio, UI behavior and release-mode performance require independent checks.

## Wasm probes

The [wasm-bindgen coverage guide](https://wasm-bindgen.github.io/wasm-bindgen/wasm-bindgen-test/coverage.html) describes nightly instrumentation and [minicov](https://github.com/Amanieu/minicov). Here the existing TypeScript tests drive the real bindings. Cargo's workspace wrapper attaches the profiler only to first-party wasm32 crates. The test runner records snapshots from actual instances after each suite and deduplicates identical snapshots. The counters prove reachability, so their sums are unsuitable as absolute invocation counts.

The pinned LLVM tools read the original Wasm objects before wasm-bindgen transforms them. The generated test bindings use the same build helper as the studio. A private Vitest configuration sends imports to that run's bindings and disables persistent transform caching. The profiler, wrapper and coverage configuration have no role in the release build.

## Standalone Rust tests in Wasm

`pnpm test:rust` also runs the six [mixer precision tests](../../rust/mixer/tests/mix.rs) on both the native target and `wasm32-unknown-unknown`. They compare the two rounding orders, output clipping, held peaks, ramps, parent buses and click generation. A browser normally calls the f64 gain path. The direct arithmetic tests deliberately call the desktop f32 path in Wasm too. The click test uses the target’s own trigonometry for its reference. The worklet and export digests provide the separate byte comparisons.

The [planner parameter tests](../../rust/planner/tests/parameters.rs) exercise the public Rust lookup closure on both targets. A recorded clip locks a parameter at note-on. Stopping must close the take and restore the latest value, or release the note without restoring a parameter that disappeared. Studio passes a JavaScript resolver through the browser adapter. The Rust tests supply a closure directly to `Planner::plan` and `Planner::stop`.

The full coverage command writes separate `wasm-mixer.json` and `wasm-planner.json` exports. The first command below runs the mixer binary alone. The following two commands exercise the worklet and planner bindings alongside their respective standalone binaries. With positional Vitest filters, explicitly name each standalone crate you want to measure.

```sh
pnpm coverage:rust --wasm --only=mixer
pnpm coverage:rust --wasm --only=worklet,mixer packages/worklet/test/
pnpm coverage:rust --wasm --only=planner packages/engine/test/planner-wasm.test.ts
```

The [Node test runner](https://github.com/wasm-bindgen/wasm-bindgen/blob/0.2.130/crates/cli/src/wasm_bindgen_test_runner/node.rs) loads a profile hook through `NODE_ARGS`. The hook saves the instance’s counters synchronously at exit. All Wasm builds use the same Rust nightly, minicov 0.3.9 and LLVM 23. The [runner’s optional built-in profiler](https://github.com/wasm-bindgen/wasm-bindgen/blob/0.2.130/crates/test/Cargo.toml) targets LLVM 22 and remains disabled.

The primary Wasm tables measure the studio and worklet alone. Each entry in `supplemental.results` records a binary’s test count, raw profile, production totals and distinct source lines. The planner binary also links sample and time code. Every mapped workspace library contributes to the production counts. `supplemental.sourceLines` counts locations across the standalone profiles once. `supplemental.withStudio` adds the studio and worklet evidence when present. Both unions exclude native profiles.

## Standalone FLOW guests

The [FLOW integration](./flow.md) has its own Cargo workspace. After the same LLVM setup, run the following command from the repository root.

```sh
pnpm coverage:guests --base=origin/feat/rust-port
```

The command runs native tests and then invokes the public Wasm ABI from the Node test suite under `flow-guests/tests`. The two builds use private target directories. The Wasm build uses the release linker's memory limits and development optimization level 1 so the render checks keep their normal time budget. Native coverage uses the unoptimized development profile. The profiling export is confined to this test build. Admission, hash checks and performance measurements use the separately built release artifacts.

Inspect `test-results/coverage/guests/summary.json` and the adjacent LLVM exports. The gate checks every crate and source file against the workspace, verifies that both guest binaries contributed to the run, and requires 100% mapped production lines independently on native, Wasm and the union. Compare each target’s mapped locations before drawing conclusions about code generated on only one target. The report retains the compiler version, the ABI test paths and the number of captured Wasm profiles.

Both Rust commands record source hashes in `identity` and stop if a measured source changes during collection. Review `unmappedChanges` alongside the diff. This list includes physical additions without a production line counter, such as comments, declarations, test scopes and multiline expression continuations.
