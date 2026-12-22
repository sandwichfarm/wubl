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

## Supplemental mixer precision checks

`pnpm test:rust` also runs the six [mixer precision tests](../../rust/mixer/tests/mix.rs) on both the native target and `wasm32-unknown-unknown`. They compare the two rounding orders, output clipping, held peaks, ramps, parent buses and click generation. A browser normally calls the f64 gain path. The direct arithmetic tests deliberately call the desktop f32 path in Wasm too. The click test uses the target’s own trigonometry for its reference. The worklet and export digests provide the separate byte comparisons.

For optional counters on those six tests, use the commands below from the repository root with a WebAssembly-capable clang on PATH. The [test runner’s profiler](https://github.com/wasm-bindgen/wasm-bindgen/blob/0.2.130/crates/test/Cargo.toml) pins minicov 0.3.8, which uses LLVM 22. The main coverage run uses LLVM 23. Keep the two raw profiles and their denominators separate.

```sh
(
  set -eu
  tc=nightly-2026-06-22
  rustup toolchain install "$tc" --no-self-update --profile minimal \
    --component llvm-tools-preview --target wasm32-unknown-unknown
  mkdir -p test-results/coverage
  dir=$(mktemp -d "$PWD/test-results/coverage/mixer-precision.XXXXXXXX")
  export CARGO_TARGET_DIR="$dir/target"
  export CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUNNER=wasm-bindgen-test-runner
  export CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="-Cinstrument-coverage -Zno-profiler-runtime -Zcoverage-options=branch -Clink-args=--no-gc-sections --cfg=wasm_bindgen_unstable_test_coverage"
  export LLVM_PROFILE_FILE="$dir/mix.profraw"
  cargo +"$tc" test --locked --manifest-path rust/Cargo.toml \
    -p wubl-mixer --test mix --target wasm32-unknown-unknown
  llvm="$(rustc +"$tc" --print target-libdir)/../bin"
  "$llvm/llvm-profdata" merge -sparse "$dir/mix.profraw" -o "$dir/mix.profdata"
  "$llvm/llvm-cov" export -summary-only -instr-profile "$dir/mix.profdata" \
    --object "$CARGO_TARGET_DIR"/wasm32-unknown-unknown/debug/deps/mix-*.wasm \
    -sources "$PWD/rust/mixer/src" > "$dir/mix.json"
  node -p "require(process.argv[1]).data[0].totals" "$dir/mix.json"
)
```
