# FLOW integration coverage

Run the workspace build and install Playwright Chromium before collecting counters. Build the ordinary Studio bindings, the bundled HTML modules, both compiled guests and the native test dependencies. Rebuild whenever the bindings or device sources change. The Rust profiler needs the [pinned LLVM tools](./rust.md).

```sh
pnpm generate
pnpm build:native
pnpm coverage:guests --base=origin/feat/rust-port
pnpm coverage:web --flow --require-changes --base=origin/feat/rust-port
```

Use the parent commit of the branch under review for `--base`. Both commands accept `SLOP_BASE` as a default and otherwise compare the FLOW change against `origin/feat/rust-port`. When running the complete existing suites, pass the same base explicitly.

```sh
pnpm coverage:rust --require-full --base=origin/feat/rust-port
pnpm coverage:web --extended-journeys --require-full --base=origin/feat/rust-port
pnpm coverage:evidence --write
```

Each runner writes `changed-files.md` beside its full report. The evidence command checks that all three complete reports share a comparison base, verifies every measured source against both the checkout and the Web run’s Git commit, and rechecks the release pins. It prints a combined Markdown report by default. With `--write` it updates `docs/performance/flow/coverage.md` after those checks succeed.

The FLOW Web command writes `test-results/coverage/flow/summary.json`, `summary.md`, the individual coverage maps and the journey logs. The extended command uses `test-results/coverage/extended`. The two Rust commands report in `guests` and `rust` beside those directories. Each command replaces its own output on startup.

## What contributes a hit

- Vitest collects V8 counters from the unit and feature projects. Node collects the CLI and desktop adapter tests. The timed project and release performance checks run separately.
- Chromium runs Studio playback, worker routing, export and virtual input scenarios in a temporary profile with audio muted. The browser build has hidden source maps. Unrequested modules remain in the inventory.
- Studio journeys cover mixed projections, the Workbench, historical traffic, Torus, the entire built-in iframe registry and the site. Failed journeys contribute no counters and fail the run.
- A separate DeviceHost page tests the real host and worker entry points. Both realms must execute mapped host code. V8 script digests must match the emitted assets. The standalone conformance checker runs its bundled host script in Chromium. A separately generated esbuild map is usable only when its JavaScript matches the observed digest.
- The Workbench SINE example runs twice in a restricted QuickJS worker through the public iframe and session APIs. The diagnostic copy has Istanbul counters at the original TypeScript line offsets and returns them through a final state reply. Its source, maps and record identity must match. The check compares both runs for identical state and stereo samples across configuration, automation, note-on, note-off and panic. The report retains SHA-256 digests of the script, documents and returned samples.
- For each bundled HTML module the release artifact, the Studio registry and its pin must agree. Each script needs both a matching browser trace and a hit in its device source. A second build preserves statement boundaries and uses its own internally consistent diagnostic registry and pins. The release files stay untouched. Each pass must observe every built-in iframe. The two compiled modules have separate pins verified against the released Wasm bytes.
- [Guest coverage](./rust.md#standalone-flow-guests) measures each Rust target through LLVM. Browser counters cover the Web host code that admits and drives the compiled modules.

## Reviewing the numbers

Read `failures` and check the exit status first. Inspect `identity` for hashes of measured sources. A change to this inventory during collection invalidates the run. The report retains the resolved base and head. New untracked production files count as additions.

The Web line union counts a source line once if any runner reports it as executable. A positive hit in any runner covers that line. Per-runner statement, branch and function counts remain separate because transforms can move their boundaries. `--require-changes` checks the mapped additions, while `--require-full` checks every mapped production line in scope. Desktop host coverage has a separate gate.

Review `missedChanged`, `missed` and `unmappedChanges` per file. The last list shows physical additions without a line counter, including declarations, comments and multiline statements. Compare it with the diff and source maps to identify unexpected omissions. A source without a coverage entry fails collection. Generated registries, third-party libraries, tests, build scripts and the separate FLOW dependency sit outside the Web production inventory.
