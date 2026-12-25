# Matched standalone FLOW measurements

Run from the Wubl checkout on macOS, with Node 26 and this checkout’s locked dependencies. Use local, unpacked production bundles and full Playwright Chromium. Keep the computer on AC, record power and thermal conditions and run one command at a time. Stop other test jobs and builds first. No hosted runner, physical audio device, microphone or personal browser profile is required.

## Frozen releases

| Arm | Application revision | Route |
| --- | --- | --- |
| A | `7023da45137667b2fc06129a4b33eb51a95f6f21` | JavaScript + INC |
| B | `a156c42bf0063e6f0444003263940ca2ffe05460` | Rust + INC |
| C | `fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2` | Rust + NAP-FLOW |
| D | New standalone application, full Git revision | FLOW iframe |
| E | Same application as D | FLOW Wasm guests |
| F | Same application as D | Mixed FLOW guests |

Set `CONFIG` to a private JSON file with absolute paths. Replace the illustrative paths and revision D. The optional `root` points to the source checkout for diagnostic controls. Set it whenever the dist is outside `apps/studio/dist`. A `desktop` directory contains `wubl.app`. A missing package leaves that host unavailable. The new build always supplies E and F too.

```json
{
  "builds": {
    "A": {
      "revision": "7023da45137667b2fc06129a4b33eb51a95f6f21",
      "root": "/builds/A",
      "dist": "/builds/A/apps/studio/dist",
      "desktop": "/builds/A/apps/desktop/dist/bundles.noindex/wubl-darwin-arm64"
    },
    "B": {
      "revision": "a156c42bf0063e6f0444003263940ca2ffe05460",
      "dist": "/builds/B/apps/studio/dist",
      "desktop": "/builds/B/package"
    },
    "C": {
      "revision": "fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2",
      "dist": "/builds/C/apps/studio/dist",
      "desktop": "/builds/C/package"
    },
    "D": {
      "revision": "<40 lowercase hexadecimal digits>",
      "dist": "/builds/D/apps/studio/dist",
      "desktop": "/builds/D/package"
    }
  }
}
```

Record source checkout revisions and any patches with the build recipe. The manifest checks the declared A–C revisions and fingerprints actual output bytes. A revision string alone cannot prove source provenance. The original [sweep](../sweep/README.md) hashes the complete Studio tree, host and helper, the executable and a sample of the Electron runtime. Review the runtime samples for equality. The transfer estimate sums independently gzipped files at level 9, including cold assets absent from a particular startup.

## Preflight and operator

The following commands do not start a measured run. The smoke check mounts the actual chains and edits the starter in fresh muted Chromium contexts without starting playback. It checks every placement and requires one shared semantic layout hash. The unit tests use synthetic evidence, simulated time and disposable processes.

```sh
node tests/bench/standalone/run.mjs
node tests/bench/standalone/run.mjs --config "$CONFIG" --check
node tests/bench/standalone/smoke.mjs "$CONFIG"
WUBL_TEST_CLOCK=1 WUBL_TEST_HIDDEN=1 WUBL_BENCH_HARDWARE=0 node tests/bench/standalone/smoke.mjs "$CONFIG" --desktop
node --test tests/bench/standalone/*.test.mjs tests/bench/sweep/*.test.mjs
```

Before launch, prepare the [diagnostic prerequisites](../flow-diagnostics/README.md), including `FLOW_TOKENIZER_ROOT`, and the compiled guests. Use the exact D checkout revision for the full run because the Acid series independently captures it. Set `RUN` to a new private directory on a volume with at least 2 GiB free. Use the same directory throughout the initial comparison.

```sh
node tests/bench/standalone/run.mjs --config "$CONFIG" --out "$RUN" --execute
```

The operator starts one measured child at a time. The Web driver is muted Web Audio. Desktop uses the paced simulated driver with a hidden test window and a disposable profile. Hardware output is disabled. Neither host measures physical input or output latency.

| Series | Schedule | Limit |
| --- | --- | ---: |
| `capacity` | 192 trials, 16/32/64/96 processors, two hosts, four 15 s repetitions per arm, 40 ms lock | 95 min |
| `workload` | 18 trials, A/C/D on both hosts, 64 modules, 300 s, adaptive lead, settled startup, capture and two scene exports | 105 min |
| `acid` | 60 [Acid trials](../acid-flow/README.md), D/E, 1/4/8/16/32 instruments, six pairs per count | 20 min |
| `starts` | 18 immediate 24 s workloads and 18 sessions of 12 note probes after a 14 s warmup, A/C/D on both hosts | 30 min |
| `diagnostics` | Isolated controls, resource profiles, launch pairs, authoring and restricted admission controls | 35 min |
| Reserve | At most one replacement of a session interrupted from outside | 15 min |

The five-hour wall clock starts on the first execution after preflight. Use `--only capacity`, `--only workload`, `--only acid`, `--only starts` or `--only diagnostics` to execute one series. The same journal enforces the original global and per-series deadlines across separate invocations. Time spent paused counts. A resumed command only starts jobs without attempts. The operator verifies the configuration and harness digests and refuses concurrent writers. Each series starts its own clock at its first selected job.

A capacity trial has an average allowance of 29.69 s. About 10.44 s remain after 15 s playback, two seconds of startup, 1.5 s of settling and 750 ms of drain and shutdown waits. Expensive launches can leave late cells missing. The operator stops stalled capacity, workload and starts children after at most 90, 390 and 120 s respectively, always within the earlier applicable deadline. Timeouts, failure exits, invalid evidence and unavailable builds remain visible. Missing full windows are never shortened to fit.

Keep any interrupted output. For a single externally interrupted sweep session, pass `--replace` with its exact job ID. The original stays in the journal and the replacement gets its own directory. The operator declines a second replacement, an automatic rerun of an aggregate series or a retry of an audio failure. Check partial Acid or diagnostic data in their original directories. Any later optimization round is a separate decision and is outside this operator. The overall allowance includes at most two further 30-minute rounds, one hypothesis and one change per round, with four matched pairs on the affected point and the corresponding correctness checks.

## Workload and interpretation

The 48 kHz stereo Float32 sweep uses 512 frames per block and identical 120 BPM Acid → Saturate chains. Every source has four overlapping note events, repeated across 256 bars. Each track has the same patch and levels. The pitch translation cycles through five values. The six-arm orders are `ABCDEF`, `FEDCBA`, `DEFABC` and `CBAFED`, rotating the starting count. F cycles iframe → iframe, iframe → Wasm, Wasm → iframe and Wasm → Wasm in track order. The three-arm orders are `ACD`, `DCA`, `CAD` and their reversals on desktop.

The editing workload preserves both vocoders, the live and track sidechains, a return, the master chain, UI switches, capture and two renders. The input probe preserves the existing Poly → Saturate signal and onset checks. The Wasm subset lacks the full editing inventory, so those series use only A/C/D.

The journal records the recipe, active build proof, host load, AC state and available thermal warnings per child. A missing counter stays unknown. The operator records the actual guest hash and negotiated encoding for each instance. For D–F it verifies that the host’s mounted protocol, projection and hash match each project pin. It retains the full layout hash and calculates a second hash on a local copy with only verified device pins removed. Settings, notes, routing, sidechains, automation and effect order stay in the comparison. A changed artifact or layout invalidates comparisons.

The report applies the original capacity checker to four pairwise views, A–D, C–D, D–E and D–F. Each view retains separate steady and from-start evidence. At least three clean matched trials, no contrary evidence, full receipts, signal on every track and the original stricter checks are required. The maximum measured lead in startup, steady and drain is 2,432 frames on Web and 2,560 native, with a 40 ms lock. Masked startup stays unverified. Report the highest clean and the first higher repeatedly dirty tested count. A clean 96 is a lower bound. A repeated dirty point gives a tested bracket only.

The report also pairs observations against both baselines at identical count, host and trial. It reports per-trial percentiles and maxima, median paired deltas, signed improvements and regressions. Use CPU only with unchanged process membership. The 15–300 s window has its own membership check. Read scene WAV equality separately from the Acid reference PCM. Historical releases contain other changes, so use the isolated controls for attribution. A `cpuThresholdOnly` marker checks four clean pairs, at least 5% median improvement and at least three favorable directions. Any capacity or latency loss, safety or compatibility defect, missing output parity or inconsistent conditions prevents declaring a win.

## Evidence

```sh
node tests/bench/standalone/run.mjs --out "$RUN" --report
node tests/bench/standalone/run.mjs --config "$CONFIG" --out "$RUN" --pack "$ARCHIVE"
```

Read `journal.json` for attempts, `report.json` for validated rows, comparisons and capacity brackets, and the per-job folders for raw data. The operator hashes each raw JSONL at collection time and checks it again when rebuilding the report. A nonzero exit indicates missing or failed sessions in the requested selection. A complete report can contain dirty audio and regressions. Stage results are retained on failure. Only the exact recorded inputs can support a result.

Set `ARCHIVE` to a fresh directory. The packer includes structured evidence, removes known local paths and omits operator logs. Review the result for private information before publishing. The 2 GiB collection allowance and 256 MiB compressed archive are upper limits. Each gzip part is smaller than 1 MiB. To reconstruct a file, check the SHA-256 of every part against `index.json`, decompress each part, concatenate bytes in listed order and verify the resulting `sha256`. The index retains each original private-file digest and byte count for provenance. The packer checks original raw digests before writing their public equivalents into the journal and the completed diagnostic summary. Run `--report` on the reconstructed directory to revalidate the redacted files. Keep the original private journal for any resumed run.
