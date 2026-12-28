# FLOW integration coverage

Run the workspace build and install Playwright Chromium before collecting counters. Build the ordinary Studio bindings, the bundled HTML modules, both compiled guests and the native test dependencies. Rebuild whenever the bindings or device sources change. The Rust profiler needs the [pinned LLVM tools](./rust.md).

```sh
pnpm generate
pnpm build:native
node scripts/coverage/build.mjs --base=origin/feat/rust-port
pnpm coverage:guests --base=origin/feat/rust-port
pnpm coverage:web --flow --require-changes --base=origin/feat/rust-port
```

Use the parent commit of the branch under review for `--base`. The build, guest and FLOW Web commands accept `SLOP_BASE` as a default and otherwise compare the FLOW change against `origin/feat/rust-port`. When running the complete existing suites, pass the same base explicitly.

```sh
pnpm coverage:rust --require-full --base=origin/feat/rust-port
pnpm coverage:web --extended-journeys --require-full --base=origin/feat/rust-port
pnpm coverage:evidence --write
```

Each runner writes `changed-files.md` beside its full report. The evidence command checks that all four complete reports share a comparison base, verifies every measured source against both the checkout and the Web run’s Git commit, replays generator and Web counters and rechecks the release pins. Keep the runner maps beside the summaries when moving results between checkouts. It prints a combined Markdown report by default. With `--write` it updates `docs/performance/flow/coverage.md` after those checks succeed.

For local source-map audits, a Node diagnostics channel subscriber on `wubl.coverage.studio` can copy the temporary Studio bundle and its hidden maps before cleanup. The message includes the bundle `directory` and a detached copy of `profiles`. Normal runs have no subscriber and keep only the mapped runner files and targeted guest traces.

The FLOW Web command writes `test-results/coverage/flow/summary.json`, `summary.md`, the individual coverage maps and the journey logs. The extended command uses `test-results/coverage/extended`. The two Rust commands report in `guests` and `rust` beside those directories. Each command replaces its own output on startup.

## What contributes a hit

- The build collector runs the local resolver, both asset generators and the Studio production build under Node V8. It compares all 50 documents, both Wasm binaries, the generated TypeScript registries and policies, and the notice file before and after generation. A stale input or changed output fails this run. Rebuild the release assets and rerun after resolving any drift. See `test-results/coverage/build` for hashes and counters. The package-owned build APIs also run under the regular unit collector.
- Vitest collects V8 counters from the unit and feature projects. Node collects the CLI and desktop adapter tests. The timed project and release performance checks run separately.
- Chromium runs Studio playback, worker routing, export and virtual input scenarios in a temporary profile with audio muted. The browser build has hidden source maps. Unrequested modules remain in the inventory.
- Studio journeys cover mixed projections, the Workbench, historical traffic, Torus, the entire built-in iframe registry and the site. Failed journeys contribute no counters and fail the run.
- A separate DeviceHost page tests the real host and worker entry points. Both realms must execute mapped host code. V8 script digests must match the emitted assets. The standalone conformance checker runs its bundled host script in Chromium. A separately generated esbuild map is usable only when its JavaScript matches the observed digest.
- The same page runs the archived Acid, Saturate and Torus documents. The historical iframe collector checks the document hashes and the exact installed adapter bytes, then uses the digest of each complete iframe script to locate its V8 counters. Only the adapter's UTF-16 range maps to the device sources. The evidence command replays `legacy-v8.json.gz` and compares its source locations and counters with `legacyGuest.json`.
- The supervised effect journey samples all four dedicated blob workers in sandboxed frames while Studio renders a 64-module scene. The collector verifies the package-provided document and program pins and handles each opaque URL separately. Playwright may already have resumed a worker when the profiler attaches. A separate initial V8 function census can establish activation of the reviewed callback. It contributes zero lines. Precise block counters must show execution inside the effect's sample loop in each worker. The worker offsets are rebased in UTF-16 units before mapping back to the device TypeScript. The evidence command replays the matching deltas in `processor-v8.json.gz` and checks the resulting counter digest.
- The Workbench SINE example runs twice in a restricted QuickJS worker through the public iframe and session APIs. The diagnostic copy has Istanbul counters at the original TypeScript line offsets and returns them through a final state reply. Its source, maps and record identity must match. The check compares both runs for identical state and stereo samples across configuration, automation, note-on, note-off and panic. The report retains SHA-256 digests of the script, documents and returned samples.
- For each bundled HTML module the release artifact, the Studio registry and its pin must agree. Each script needs both a matching browser trace and a hit in its device source. A second build preserves statement boundaries and uses its own documents, pins, host dispatch table and processor identity. All three registry modules must load in that build. Reusing the release policy would select historical behavior for a newly built document. The release files stay untouched. Each pass must observe every built-in iframe. The two compiled modules have separate pins verified against the released Wasm bytes.
- [Guest coverage](./rust.md#standalone-flow-guests) measures each Rust target through LLVM. Browser counters cover the Web host code that admits and drives the compiled modules.

## Reviewing the numbers

Read `failures` and check the exit status first. Inspect `identity` for hashes of measured sources. A change to this inventory during collection invalidates the run. The report retains the resolved base and head. New untracked production files count as additions.

The Web line union counts a source line once if any runner reports it as executable. A positive hit in any runner covers that line. For additions without a statement counter, a separate syntax pass checks original statements, conditional arms, logical operands and default arguments, including Svelte scripts. A corresponding branch hit on that line is required for these additional locations. A branch hit cannot mask a zero-hit statement. Per-runner statement, branch and function counts remain separate because transforms can move their boundaries. `--require-changes` checks the mapped additions, while `--require-full` checks every mapped production line in scope. Run `pnpm coverage:web --desktop-only --require-full --base=origin/feat/rust-port` against the matching extracted desktop build for the separate desktop gate.

Review `missedChanged`, `missed` and `unmappedChanges` per file. The last list shows physical additions without a line counter, including declarations, comments and multiline statements. Compare it with the diff and source maps to identify unexpected omissions. A source without a coverage entry fails collection. Generated registries, third-party libraries, tests, build scripts and the separate FLOW dependency sit outside the Web production inventory.
