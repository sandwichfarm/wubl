# Process accounting calibration

These local Darwin controls test which application costs the [recorder](../../../../tests/bench/standalone/process-accounting.md) can substantiate. Exclude all captures here from performance comparisons. The [replay summary](summary.json) separates three decisions.

- **Terminal** checks shutdown, enrolled exits, detached-service release and the parent's wait receipt against its child counters and a lower bound on observed work. Those two parent counters share kernel accounting.
- **Reconciled** also checks a particular interval's clocks, ancestry, births, exits, child roll-ups and browser census. A resolved membership change can qualify for aggregate CPU.
- **Strict** requires unchanged membership. Roles, main-thread attribution and continuous memory have additional checks. Physical footprint and resident peaks are the largest simultaneous sampled sums. Scans can miss peaks, and resident sums can count shared pages more than once.

## What exposed the gaps

1. **Eight synthetic transitions.** Four children or grandchildren exited unseen between reads. Live CPU fell when a child with waited history exited. Differencing live self plus cumulative waited CPU agreed with separate process clocks within 2 ms. Adding departed CPU again would double count it.
2. **Two muted Chromium launches.** Closing a tab left its marked renderer alive. Disposing a context retired three observed identities. The browser briefly saw another identity between reads. Live CPU fell as waited CPU rose. Both terminal receipts exceeded the last root reading and covered the observed lower bound. These early captures omit detached helpers.
3. **Two Web accounting failures.** The command-line query required an absent automation switch and failed before the first mark. The [launcher](../../../../tests/bench/standalone/process-launch.py) now supplies actual arguments privately for redaction. A 64-module attempt had 15 fork notifications and 15 enrolled identities, yet one exit was unconfirmed. Both captures lack the service census.
4. **Three scope probes.** No extra group members appeared at either edge. A private clone with matching browser, framework and helper hashes exposed two Crashpad processes outside that group, both parented by launchd. The corrected probe preserved one alias across reparenting, enrolled both helpers and confirmed both exits. Its blank page lacked main attribution.

The [census](../../../../tests/bench/standalone/process-crashpad.py) checks the pinned handler executable before launch, on attachment and after teardown. Exclusive launches and birth, parent and exit checks identified two new helpers on Web and zero on desktop. Each helper enters interval CPU once and stays outside the browser's terminal lower bound. Only launchd can reap it. CPU between its last sample and exit remains unknown, precluding a lifetime total for all services.

## The failed 5 μs assumption

Two earlier test runs exposed a synthetic assertion that libproc waited CPU and BSD wait4 would agree within 5 μs. The first failure predates the independent ledger. Its residual is unavailable. The 70 subsequent controlled reproductions include all five failures.

| Controls | Parallel trees | Passed | Over 5 μs | Max absolute roll-up residual, ms | Max absolute interval residual, ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1–30, original | 1 | 30/30 | 0 | 0.003042 | 0.026500 |
| 31–50, original | 4 | 15/20 | 5 | 0.261333 | 0.255042 |
| 51–70, corrected | 4 | 20/20 | 2 | 0.290542 | 0.280125 |

The [corrected test](../../../../tests/bench/standalone/process-calibration.test.mjs) requires exact user and system ticks against an in-target libproc ledger and exact wait4 agreement with the target's BSD child counter delta. It checks both cross-interface residuals within 2 ms, retaining the original whole-interval bound. The application gates are unchanged. The controls establish a discrepancy under concurrent load. Its kernel cause remains unknown.

## Version 2 and qualification

| Capture set | Terminal | Overlapping windows | Reconciled | Strict | Main before → after v2 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Four short sweeps and eleven editing, input or Acid controls | 15/15 | 122 | 79 | 70 | 68 → 70 |
| [Functional qualification](../qualification/README.md) | 26/26 | 182 | 133 | 107 | 107 → 107 |

The first set replays exactly as v1 before applying [v2 main-thread checks](../../../../tests/bench/standalone/process-main.mjs) in memory. All 70 strict intervals matched Darwin. Two overlapping windows in one Web editing launch gained attribution. Aggregate CPU, duration, memory and their eligibility stayed unchanged. Ambiguous renderer deltas require a unique absolute ProcessTime match at both edges and an agreeing native main clock. Material disagreement disqualifies main CPU. Missing Darwin corroboration is disclosed and leaves only unambiguous CDP attribution eligible.

The second set was recorded as v2. Each startup, steady, full and playback interval passed process checks. All 26 drain-only intervals exceeded the 1% combined edge-uncertainty bound, ranging from 1.41928% to 2.63096%. [Audio qualification](../qualification/phases.md) independently rejected one desktop startup. Overlapping windows are dependent and cannot be counted as independent trials.

## Offline replay

The [archive](observer-01.part) contains 277 files plus an internal manifest. Early controls retain selected counter and receipt fields with local aliases. Ten mutation labels are historical observations only. The replay checks pre-census hashes and lifecycle evidence, transient ledgers, probes, coverage and exact [report reconstruction](../../../../tests/bench/standalone/process-report.mjs) for enrolled captures. The qualification archive supplies the 26 v2 journals.

Using Node 26 at the matching Wubl root, verify [SHA-256 digests](SHA256SUMS) and reproduce the summary offline.

```sh
set -eu
export WUBL_ROOT="$PWD"
d=$(mktemp -d "${TMPDIR:-/tmp}/flow-observer.XXXXXXXX")
for series in observer qualification
do
  mkdir "$d/$series"
  (
    cd "$WUBL_ROOT/docs/performance/flow/$series"
    shasum -a 256 -c SHA256SUMS
    cat *.part | tar -xzf - -C "$d/$series"
  )
  (cd "$d/$series" && shasum -a 256 -c SHA256SUMS)
done
node "$d/observer/replay.mjs" "$d/qualification" > "$d/summary.json"
cmp "$d/summary.json" "$WUBL_ROOT/docs/performance/flow/observer/summary.json"
```

| Combined gzip stream | SHA-256 |
| --- | --- |
| Observer, 594837 bytes | `2b087662da0ec8c1e77c779330f16d3afe3edc9d4a5a8cc87a42a9e9f10ae99b` |
| Qualification | `091c41ae8d204c8841989f1d253f46a8add0e10ce9c7131a68946468cafb3773` |

The [coverage inventory](../../../../tests/bench/standalone/process-coverage.test.py) binds 18 files by SHA-256, with 1,214 V8-reported lines and 377 executable Python lines covered, zero misses and no uncalled Python code objects. It includes the recorded added lines in two existing launch wrappers against `fcdf6ae9`. The recorder was in the working tree at `622bcff3`. Use the per-file hashes for identity. This coverage applies to the recorder scope alone.
