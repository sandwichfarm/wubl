# Matched standalone FLOW measurements

The operator runs the same application workloads on frozen releases and the corrected candidate. The original INC application is the primary control on each host. A result from a transport probe, Wasm guest or different host cannot establish an iframe application win.

## Frozen releases and treatments

| Arm | Application revision | Route |
| --- | --- | --- |
| A | `7023da45137667b2fc06129a4b33eb51a95f6f21` | Original JavaScript engine, INC and its loopback |
| B | `a156c42bf0063e6f0444003263940ca2ffe05460` | Rust engine and INC |
| C | `fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2` | Rust engine and NAP-FLOW |
| D | `622bcff337c4a3961cfdd46c9473301751502d6d` | Retained standalone iframe, FLOW `71874992069f69f76759d7f5665f0b3f2ef11838` |
| E, F | D | Compiled and balanced mixed projections |
| I | Full selected application and FLOW commits in the frozen manifest | Corrected JavaScript iframe |
| W, M | I | Corrected compiled and balanced mixed projections |
| P | I | Opposite qualified JavaScript placement at 32 and 64 modules |
| R | I | Same placement and bytes as I, with two extra local routing turns |

**Historical results.** The earlier five-hour study had 192 capacity observations, 60 Acid observations and three-arm editing, start and note comparisons. Retain its own layouts, identities, masked starts, incomplete process-tree estimates and failures. Its D/E/F labels and the older `73fd8bb5` and [compiled experiment](https://github.com/sandwichfarm/wubl/pull/177) measurements identify separate series. Do not combine their rows, accounting methods or optimization allowances with this study.

## Prepare the applications

Use the Wubl checkout, Node 26, Python 3, the Xcode command line tools, the release Rust toolchain, locked dependencies and Playwright's full Chromium on an Apple Silicon Mac. Set `J` to a private absolute study directory on APFS outside every checkout. Allow space for five staged copies, private logs, the measured corpus and the archive. Keep the computer on AC. Stop other test jobs, Chromium instances using the same binary and builds before collecting measurements. No remote macOS checks or hardware audio devices are involved.

Create separate clean source trees for A/B/C/D/I with each release's original lockfile, generated assets, Studio dist and unpacked desktop app. Keep pinned vendor checkouts at their declared revisions. Do all builds and tests outside the measured run. Prepare the [diagnostic prerequisites](../flow-diagnostics/README.md), including the exact tokenizer lock, example compilation and SDK binding checks. Run the following in Wubl for each `ARM` with `SOURCE` pointing at that arm's original checkout.

```sh
umask 077
export WUBL_TEST_CLOCK=1 WUBL_TEST_HIDDEN=1 WUBL_BENCH_HARDWARE=0
export S=tests/bench/standalone
mkdir -p "$J/stage" "$J/native" "$J/logs"
node "$S/stage-copy.mjs" "$ARM" "$SOURCE" "$J/stage/$ARM" > "$J/logs/$ARM-copy.log" 2>&1
node "$S/native/build.mjs" "$SOURCE" "$J/native/$ARM" > "$J/logs/$ARM-native.log" 2>&1
node "$S/stage.mjs" "$SOURCE" "$J/stage/$ARM" "$J/native/$ARM" > "$J/logs/$ARM-stage.log" 2>&1
```

The stage command checks the uninstrumented rebuild against the original. It applies the graph and Web worklet observers to the copy and adds the relay switch on I. It installs the independent native observer in the copied package, signs it locally and verifies the result. The original application stays untouched. Examine each `.flow-stage.json`, including the overlay paths and input, output, helper and source digests. Check that controls retain their original DSP and pins. The operator verifies the actual signed package hashes, the normalized launcher digest from a disposable unsigned copy, and the complete Electron framework digest. The launcher seal can differ between packages. The underlying launcher and framework must agree.

### Configuration

Set `CONFIG="$J/matrix.json"` and `RUN="$J/measured"`. Supply a private JSON object with `builds` and `policy`. Every key in `builds` must be exactly one of A, B, C, D or I. Each entry has the following fields. Substitute real absolute paths.

```json
{
  "revision": "7023da45137667b2fc06129a4b33eb51a95f6f21",
  "source": "/source/A",
  "root": "/study/stage/A",
  "dist": "/study/stage/A/apps/studio/dist",
  "desktop": "/study/stage/A/apps/desktop/dist/bundles.noindex/wubl-darwin-arm64",
  "plainDist": "/source/A/apps/studio/dist"
}
```

`source` identifies the original checkout and `root` the independent staged copy. A and I require `plainDist` for uninstrumented observer controls. E, F, W, M, P and R automatically share their corresponding build. The optional top-level `deadlineUnixMs` sets an earlier absolute stopping time.

Freeze the actual admission decision in `policy`. A qualification failure uses `{"workers":false,"pins":[],"reason":"<observed failure>"}`. I and R then run on frame main, with P unavailable. Successful qualification uses `workers:true` with the exact nonempty list of reviewed processor script SHA-256 digests in `pins` and the reason in `reason`. Preserve evidence for trust, UI semantics, startup, disposal and failure handling before enabling the policy.

The qualified default assigns four workers only at 32 or more independently eligible heavy effects. Select indices `floor(k × eligible / 4)` for k from 0 to 3 in canonical eligible order. P forces four at 32 modules with 16 eligible effects and uses frame main at 64 modules. The operator checks actual handles, processor hashes, chosen indices, relay endpoint and traffic counters on replay. A rejected or identical alternative is disclosed. Do not substitute another treatment or change policy during collection.

### Register and qualify

```sh
node "$S/run.mjs" > "$J/order.json"
node "$S/run.mjs" --config "$CONFIG" --check > "$J/freeze.json"
node "$S/smoke.mjs" "$CONFIG" > "$J/logs/web-smoke.log" 2>&1
node "$S/smoke.mjs" "$CONFIG" --desktop > "$J/logs/desktop-smoke.log" 2>&1
node --test "$S"/*.test.mjs > "$J/logs/operator-tests.log" 2>&1
/usr/bin/python3 -ISB "$S/process-coverage.test.py" > "$J/logs/observer-tests.log" 2>&1
```

Preserve the order and freeze files before timing. The [approved order](order.mjs) records every observation, host, block, position, predecessor and residual imbalance. Paired orders run in reverse on the next repeat. Three-round series reverse the remaining permutation on the other host. The instrumented controls and [diagnostic order](../flow-diagnostics/plan.mjs) are selected before launch.

The smoke command mounts every primary projection and exercises starter edits without playback. Separately qualify the full observer lifecycle, including a real short-lived descendant fault, process roles, both host clocks, signed sink receipts, a distinct marker per lane, pressured startup, drain, teardown and projected archive size. Use the [process calibration instructions](process-accounting.md) and [Acid checks](../acid-flow/README.md). Keep those functional checks separate from the timed corpus.

Use the default `chromium.executablePath()` with the hardware sandbox, a fresh profile and unchanged launch flags. The operator hashes the program, framework, Crashpad helper and canonical paths. Run only one browser at a time so detached helpers can be attributed. Use the locally packaged desktop app's hidden test window and paced simulated native driver. The Web output is muted. Neither setup measures a DAC, a physical microphone or end-to-end hardware latency.

## Collect

```sh
node "$S/run.mjs" --config "$CONFIG" --out "$RUN" --execute > "$J/logs/operator.log" 2>&1
```

The operator records 590 scheduled observations plus 127 diagnostic positions. The 150 Acid positions share a child launcher and use individual browser processes. One diagnostic launcher runs its own registered sequence. The complete plan contains 442 child jobs.

| Series | Registered observations | Budget |
| --- | --- | ---: |
| `capacity` | A B C D E F I W M × two hosts × 16, 32, 64, 96 modules × four trials, 15 s steady | 145 min |
| Interleaved placement and route | P R × two hosts × 32, 64 modules × four trials using the matching I positions | 20 min |
| `editor` | A C D I × two hosts × three trials each for settled 300 s, immediate 24 s, locked input and adaptive input | 205 min |
| `acid` | A D E I W × Web × 1, 4, 8, 16, 32 instruments × six trials | 35 min |
| `sustained` | A D I × two hosts × four fresh 64-module trials, 300 s steady | 135 min |
| `diagnostics` | Planner, transport, direct vs projected DSP, restricted and pinned admission, cold and warm starts, profile and observer controls | 45 min |
| Interruption reserve | One replacement at most per externally interrupted individual trial | 15 min |

The initial absolute limit is 600 minutes. The 165-minute capacity series has separate cumulative sub-budgets for the 288 ordinary and 32 interleaved jobs. Startup, measurement, drain and teardown debit the appropriate budget. Gaps and pauses consume wall time. The operator enforces the earliest applicable deadline, including individual ceilings of 90 s for capacity, 390 s for sustained and settled editing, and 120 s for immediate editing and input. A late start cannot shorten the requested measurement.

Use `--only capacity`, `--only editor`, `--only acid`, `--only sustained` or `--only diagnostics` on that same command to run the next series. Resume in the same private directory. The journal preserves absolute deadlines, settings, complete prefix and artifact and harness digests. An absent, expired, failed, interrupted or masked trial stays visible. Failed commands may have usable evidence. Inspect the report before continuing.

For a documented external interruption, use `--execute --replace "$JOB_ID"` with the same config and run directory. The replacement gets a distinct folder. A product failure, malformed partial row, aggregate series or previous replacement is ineligible. A battery or thermal interruption pauses launches. Keep all failed attempts and original raw files.

## Interpret the report

All capacity graphs use 48 kHz stereo Float32, 512-frame blocks and 128-frame mixer quanta. Each identical 120 BPM Acid → Saturate pair plays four overlapping events across 256 bars. The pitch translation cycles through five values. F and M rotate iframe → iframe, iframe → Wasm, Wasm → iframe and Wasm → Wasm equally. Preserve the raw layouts and actual bindings. Pair only the independently checked semantic layouts with equal workload, version, runtime, experiment and output format.

- **Playback.** Separate startup, steady and drain. Require healthy receipts, active processors, signal, exact accepted and consumed stage spans and no losses or degraded intervals. Compare the first 96,000 master frames and retain silence, clipping, gains, skew and phase coverage. A 15 s steady interval covers 720,000 frames. A 300 s interval covers 14,400,000. Split straddling spans. Preserve the 40 ms lock and maximum observed lead of 2,432 frames on Web and 2,560 native. The original strict capacity checker requires at least three matched clean trials and no contrary evidence. The report lists the highest qualified point and the next higher repeatedly dirty point. The separate failure census records individual failures. A clean 96 is a lower bound.
- **Capacity retention.** Inspect `criteria[].capacityPoints` for both hosts and all four scheduled slots per count, including unmatched trials. Each fresh chain needs one observed streaming admission per processor, with no reuse or restart. A dirty baseline stays visible. An incomplete baseline or an unknown candidate at a clean baseline point withholds a preservation claim. A candidate failure at a clean baseline point fails preservation. At least one clean baseline point and the original matched clean criteria are required. The matched table alone cannot establish preservation.
- **Resources.** Inspect strict unchanged membership and lifecycle-reconciled estimates independently, plus renderer main, worker, GPU and role coverage. Require a terminal receipt and qualified time bracket. Missing coverage withholds the affected metric. Compare simultaneous RSS and footprint observations, including the plateau and peak. Report CPU per delivered audio second only over complete useful work. The settled editing window excludes the first 15 seconds and the full window includes them.
- **Tails.** Compare per-trial nearest-rank p99 dispatch-to-commit and p01 signed sink headroom. Keep p50, p95, maxima, minimum headroom, clock step, skew bound and cursor resolution. Within one coarser measured tick a difference is unresolved. A negative margin is late. Require no adverse median outside that precision and fewer than half the eligible pairs adverse on each tail. A finite maximum cannot prove a hard worst-case bound.
- **Application CPU.** The primary 64-module comparison is I against A by host. Require four clean eligible pairs, at least 5% paired median reduction in reconciled total CPU per delivered second, at least three favorable directions, preserved clean capacity and deadline margin, and corroboration at 300 s. Report 32 separately. Keep I against D and C and every other contrast visible.
- **Practical route advantage.** Compare I against the otherwise identical two-turn R control at 64 modules with the same placement. Require four eligible pairs, at least 5% median renderer host main-thread CPU savings per delivered second, at least three favorable directions, protected margin and no increase in total median CPU. The 32-module comparison is secondary. This control isolates a routing cost. The A-to-I difference includes other changes.
- **Editing and throughput.** Retain 64 modules, both vocoders, live and track sidechains, returns, master effects, UI switches, capture and two complete scene exports. Preserve the 8 ms UI budget and count missed changes. Use all requested frames divided by time to the drained WAV before harness copying, hashing and scanning. Keep first-in-session and warm results separate. The primary warm throughput comparison requires exact PCM, at least 5% paired median rate improvement and three favorable settled pairs. The [Acid comparison](../acid-flow/README.md) separately retains 375 Workbench rounds, meter-delimited live playback and two in-memory renders. Each secondary rate claim needs six pairs, at least 5% median gain and at least five favorable directions.
- **Live input.** Use two processors, 14 seconds of warmup and 12 note observations per scheduling policy. Keep held signal, release, retrigger, mixer proof and signed sample and WAV parity. An unavailable or stale output clock cannot be substituted with engine latency.
- **Admission.** Read the numerical gates, contrary evidence, coverage and explicit exclusions together. The result requires a practical route gain and a genuine application gain, with independent correctness, isolation and compatibility checks. A numerical flag alone cannot authorize release.

The reference test independently regenerates the first two seconds of the fixed score for each host and count. The recorder compares the captured audio with those frozen digests. A successful replay requires graph format 2, the expected master digest and a matching digest across the pair. Process format 2 adds an independent native main-thread clock. Older calibration sessions remain outside this study. Each edit also replays the observed transitions, including the first switch. Inspect `uiBudgetPassed` in each row and `withinUiBudget` in each comparison. One missed or over-budget switch blocks a clean UI result. Audio and export results remain separately visible. Warm throughput qualification requires clean playback from startup in both the settled application and the independent graph replay. The comparison retains its raw paired rates and lists contrary edit sessions in `editFailures`.

## Bounded follow-ups

Each optional optimization round requires a demonstrable bottleneck, one isolated committed change and regression evidence. Use the original private directory. Prepare a new staged config with the same controls, runtime, worker policy, eligible effects and instrumentation. Select one host and one existing capacity count or sustained 64. Use `baseline:0` for the base run or `baseline:1` for the previous candidate in round two.

```json
{
  "round": 1,
  "baseline": 0,
  "target": "browser",
  "kind": "capacity",
  "count": 64,
  "hypothesis": "<specific measured cause>",
  "change": "<single change and revision>",
  "evidence": {"path":"report.json","sha256":"<64 hex>"},
  "checks": [{"name":"<regression>","passed":true,"sha256":"<64 hex>"}]
}
```

If the change affects one processor, add `processor` with its `kind`, `review` SHA-256, and `before` and `after` objects containing the exact `pin` and, if changed, `script` digest. Any other guest delta or placement change invalidates the pair. Keep the underlying qualification and regression files with the run.

```sh
node "$S/run.mjs" tune --out "$RUN" --before "$CONFIG" --after "$CANDIDATE" --hypothesis "$HYPOTHESIS"
node "$S/run.mjs" tune --out "$RUN" --before "$CONFIG" --after "$CANDIDATE" --hypothesis "$HYPOTHESIS" --execute
```

The first command validates and prints the plan. The second locks the hypothesis before the first launch. Each round permits four adjacent I-only before/after pairs under a 45-minute absolute cap. At most two rounds are available, for a combined measurement ceiling of 690 minutes. Follow-up data remains under `rounds/1` and `rounds/2`. A changed build needs its affected acceptance evidence repeated within budget or the corresponding claim withheld.

## Replay and archive

```sh
node "$S/run.mjs" --out "$RUN" --report
node "$S/run.mjs" --config "$CONFIG" --out "$RUN" --pack "$ARCHIVE"
node "$S/run.mjs" --unpack "$ARCHIVE" --out "$REPLAY"
```

Choose fresh directories for `ARCHIVE` and `REPLAY`. Each report reopens the sealed receipts, validates the journal against the registered plan, and reconstructs graph and process outcomes. Inspect `journal.json`, `plan.json`, `report.json` and each job's raw JSONL and sidecars. Collection completeness and clean playback are separate fields. A nonzero exit reports missing or failed sessions in the requested selection.

Keep the private corpus within 2 GiB and the combined compressed archive within 256 MiB. Individual parts must be smaller than 1 MiB. The archive retains each file's original and public byte count and SHA-256. A large index has its own compressed, hashed parts. The unpack command verifies part and file digests before replay. Known local paths are removed. Operator logs and undecodable native scratch files remain private. Review the public copy for privacy and check that all journal and diagnostic references resolve. Resume only from the original private corpus.
