# What failed in the W8 diagnostic controls

**The registered job failed. All 127 positions remain excluded from acceptance.** The child returned 1 for incomplete controls after reaching every position within its 45-minute allowance. The descriptions below preserve the raw observations to explain the failure and guide follow-up work. They establish no application performance, reliability or capacity result.

The clearest transport comparison used identical guest bytes on the corrected iframe host. Switching from its packed carrier to the native carrier reduced the elapsed time for 375 pass-through requests in all six runs. The application profiles also reveal a measurement problem. Profiling added different amounts of CPU work to the two applications, large enough to dominate their apparent difference. The next comparison needs equivalent observer costs and verified process coverage.

## How to read the records

[Positions](positions.csv) follows the frozen order. Each table carries the failed job gate. A row’s own status records what the child observed before the job failed. Empty fields denote missing or inapplicable evidence. No failed attempt was replaced.

| Registered positions | Count | Row OK | Partial | Failed |
| --- | ---: | ---: | ---: | ---: |
| 1 · Planner | 1 | 1 | 0 | 0 |
| 2–37 · Pass-through and packed controls | 36 | 36 | 0 | 0 |
| 38–55 · Direct and projected DSP | 18 | 18 | 0 | 0 |
| 56–67 · Restricted and pinned, 16 instances | 12 | 12 | 0 | 0 |
| 68–79 · Restricted and pinned, 64 instances | 12 | 4 | 0 | 8 |
| 80–97 · Cold and warm launch | 18 | 18 | 0 | 0 |
| 98–127 · Profiles and observer controls | 30 | 16 | 9 | 5 |
| **All positions** | **127** | **105** | **9** | **13** |

A is the original JavaScript engine with INC, B the Rust engine with INC, and C the Rust engine with NAP-FLOW. D, E and F use the earlier standalone implementation with iframe, Wasm and mixed graphs respectively. I, W and M use corrected W8 with those same projections. See [build hashes and asset totals](assets.csv). The 126 browser positions used fresh muted Chromium 159.0.8154.6 processes. Audio settings were 48 kHz, stereo Float32 and 512 frames. The child recorded 139 power samples on AC. The planner used Node v26.14.0.

## Why eight 64-instance probes stopped at admission

The eight failures were D and I in strict iframes and E and W in metered Wasm, each in both rounds. Every corresponding 16-instance qualification ran successfully. The registered rule in `tests/bench/flow-diagnostics/plan.mjs` lines 57–60 therefore scheduled 64 instances. The host mounted them concurrently and retired the group on failure. No processing measurements exist for those eight attempts.

The W8 reference runtime explicitly limits strict iframe admissions to 16 pending or live instances per loaded module. Each reserves 56 MiB of a fixed 896 MiB budget. Metered Wasm admits at most 16 pending or live instances within a broader 128-instance pool. The restrictions are documented in `vendor/flow/spec/isolation.md` and enforced in `web/src/iframe-budget.ts` and `web/src/wasm/reservations.ts` there. The recorded rejection classes agree with those limits. The raw rows do not identify which mount rejected first.

The [operator exception extract](operator-exceptions.csv) records the eight denials and a separate mixer failure. The child reduced all nine reasons to `operation failed`. This extract matches the original operator messages in serial order to those nine positions. It retains only the exception category. The log had no row IDs and is excluded from the distributable archive.

[Gain observations](probes.csv) used the same HTML digest for D and I and the same binary digest for E and W. The pinned control used a separate application authorization for that binary. It exercised the direct policy. It provides no evidence of admitting 64 metered guests. The following times cover 32 measured waves after four warmups, with replies from every instance per wave. All measured waves had the expected PCM digest.

| Gain mode | Instances | Earlier elapsed ms, rounds 1 / 2 | W8 elapsed ms, rounds 1 / 2 |
| --- | ---: | ---: | ---: |
| Strict iframe | 16 | 22.5 / 22.5 | 19.1 / 19.2 |
| Metered Wasm | 16 | 20.8 / 21.1 | 12.9 / 13.5 |
| Pinned Wasm | 16 | 19.7 / 19.5 | 12.4 / 12.4 |
| Pinned Wasm | 64 | 81.3 / 81.6 | 45.3 / 45.8 |

A future plan can specify a refusal check at the first prohibited count, followed by release and successful readmission, separately from throughput at admissible counts. Preserve each restriction and report a typed admission reason with the row ID. Keep the eight original failed positions intact.

## Playback failures and recording failures

[Profiles](profiles.csv) separates startup, the 34-second measurement and the 250 ms drain for 32 Acid → Saturate chains. The target was 1,632,000 frames with every lane present. A late lane count refers to a negative enqueue margin for one lane of a block. Late, rejected and missing counters overlap.

| Positions | Evidence | Consequence |
| --- | --- | --- |
| 101, 124 · D | Pre-play xruns were zero. First steady samples already contained 244 and 474. Both runs missed the startup PCM digest. Late lane counts were 96 and 192 at startup and 6 and 16 during drain. | The steady deltas were zero because they subtract the first steady sample. Both attempts lost audio outside that counter window. |
| 105, 120 · E | The steady window recorded 1,642 and 1,500 xruns and 425 and 382 late lane blocks. Only 1,620,736 and 1,621,248 frames respectively had full coverage. | The measured runs suffered real delivery loss. Both first late plans were at index 2615, about 25.87 s after steady start. Peak dispatch-to-commit times were 226.0 and 232.3 ms. |
| 122 · M | The Web decoder observed two cursor discontinuities after drain. The stored graph could not qualify. | Keep this observation failed. Zero steady xruns cannot substitute for an accepted ledger. |

The E stalls fell between the third and fourth [trace segments](trace.csv). The traces cannot attribute those stalls to GC, profiling or the guest. The profiled I runs and both I graph-only runs carried four reviewed processor workers, matched the startup PCM digest, and observed all 1,632,000 steady frames. This workload does not isolate a carrier change from worker placement.

For M, the [binary replay](discontinuities.json) verified the compressed stream’s decoded digest, six checkpoints, 14,498 quanta and 115,972 writes. At 658 and 659 quanta after the drain mark, the cursor moved 128 frames behind the expected value and then 128 ahead. The observer remained armed during trace collection. The decoder rejects a discontinuity anywhere in the stream. For future runs, freeze the ledger at drain before collecting the profiler tail. Test both sides of that boundary and keep failures inside the required interval fatal.

## CPU, memory and observer effects

None of the 30 process windows qualified for strict CPU, main-thread attribution or continuous physical and resident memory. Every window recorded one non-editor renderer exit between 5.458 and 5.689 s after the start. The membership check in `tests/bench/standalone/process-window.mjs` lines 73–87 correctly withheld those metrics.

Four I controls at positions 100, 110, 115 and 126 also failed terminal accounting. The browser returned status zero, but its wait receipt was 34.54–34.67 CPU seconds below the observed floor. A renderer with 34.58–34.72 seconds of observed work had its exit recorded 0.026–0.336 ms after the browser root. This is consistent with unreaped work. Event notification times alone cannot establish the exact exit order. Exclude these cells, including both plain I controls. A process-lifecycle test should exercise late renderer shutdown and verify the terminal receipt against the full observed floor.

The following figures are descriptive, reconciled CPU as a percentage of one core. They include observer work in the browser. Strict process attribution was unavailable. The raw pair flag `comparable` checks matching evidence and can coexist with missing CPU or memory deltas.

| Matched configuration | A | I | I minus A, percentage points |
| --- | ---: | ---: | ---: |
| Profiled, round 1 | 156.88% | 142.65% | −14.23 |
| Graph recorder only, round 1 | 117.54% | 116.08% | −1.46 |
| Profiled, round 2 | 156.87% | 142.78% | −14.09 |
| Graph recorder only, round 2 | 117.89% | Unqualified | Unavailable |

In round 1 the profiled and graph-only observations differed by 39.33 points for A and 26.57 for I. Their 12.77-point difference accounts arithmetically for most of the apparent profiled gap. This is one pair of separate runs. Do not subtract these costs from another trial or extrapolate a sustained advantage.

Both A and B rounds had Chromium trace data loss. F round 1 and both E profiles had unmatched events. A round 2 also had an unmatched event. The four segment brackets exclude collection gaps and incomplete segments cannot support GC tail comparisons. Main-isolate heap samples exclude work in separate isolates. For example, I recorded 541.2 and 547.6 MB against A’s 558.1 and 563.6 MB. These are sampled allocations in decimal MB. They cannot establish a total allocation or memory saving.

## Raw transport and DSP controls

Each [pass-through and DSP probe](probes.csv) used 32 warmup blocks, then 375 sequential requests with one outstanding block. The six rounds used reversed orders in pairs. Each projected interval includes the public host and guest, Promise scheduling, and the same consumer checks. Preparation and final exhaustive verification were outside the interval. This is an unpaced isolated exchange. It does not measure Studio, a bare MessagePort or hardware latency.

| Carrier | Pass-through elapsed ms, six rounds | Arithmetic mean ms | Input backings detached |
| --- | --- | ---: | ---: |
| A · INC | 23.2, 28.2, 23.2, 25.2, 27.3, 27.2 | 25.72 | 2,250 / 2,250 |
| B · INC | 24.8, 23.8, 25.4, 26.8, 26.8, 26.0 | 25.60 | 2,250 / 2,250 |
| C · NAP-FLOW | 25.3, 26.1, 23.7, 24.0, 26.0, 24.8 | 24.98 | 2,250 / 2,250 |
| D · Earlier standalone | 32.5, 31.6, 32.9, 32.3, 31.1, 33.8 | 32.37 | 0 / 2,250 |
| I · Packed control | 33.3, 33.5, 33.3, 32.7, 33.3, 33.4 | 33.25 | 0 / 2,250 |
| I · Native carrier | 22.6, 23.0, 22.9, 23.4, 21.0, 22.5 | 22.57 | 2,250 / 2,250 |

The two I controls matched guest bytes and processing input. They differed in host registration and carrier selection. The native run took 9.3–12.3 ms less per 375-block sequence than the packed run. Detachment verifies loss of access to the sender’s backing. It does not count browser-internal copies. INC also detached every measured input. Comparing A with I changes more than the loopback alone.

The soft clipper alternated direct-first and projected-first order. Mean direct / projected milliseconds for each 375-block sequence were 1.23 / 24.08 for A, 1.18 / 31.18 for D and 1.18 / 22.70 for I. The direct callback uses local allocation and the same Promise aggregation and consumer checks. The difference includes the full projection and SDK.

The browser step was about 0.1 ms. A and I had 856 and 1,007 zero-tick pass-through batches respectively. Their p50, p95 and p99 differences were unresolved in all six rounds. The [one-tick audit](one-tick.csv) also identifies 56 fields in other pairs where floating-point noise made a one-step delta appear resolved. For instance, 0.10000002384 ms exceeded the measured minimum 0.09999999404 ms. The supplemental check permits 0.000001 ms rounding slack solely to flag these fields. Preserve raw numbers and test one-step and two-step differences separately.

## Planner, startup and authoring costs

The [planner replay data](planner.csv) describes six alternating trials per 64-track score. A separate instrumented pass verified 1,000 Rust plans for 1,000 blocks, and the harness checked the full event stream digest before timing. The table uses the harness’s nearest-rank p50, the third sorted observation of six.

| Score | A planning ms | I planning ms | A setup ms | I setup ms |
| --- | ---: | ---: | ---: | ---: |
| Sparse | 8.63 | 4.45 | 0.012 | 0.257 |
| Dense | 37.18 | 14.46 | 0.012 | 2.211 |
| Long | 8.36 | 3.57 | 0.009 | 2.218 |

[Launch trials](launch.csv) recorded separate navigation and replacement-graph intervals. Cold landing includes browser and local server startup. Warm landing reuses Chromium with origin project state cleared. A 16-module starter was replaced by eight instrument and effect pairs. No processor workers were present. Replacement mount excludes the extra 600 ms settle. I took 10.81 / 15.84 ms longer than A cold and 10.92 / 11.08 ms longer warm across the two rounds. Faster isolated exchanges did not remove the observed initialization cost.

[Authoring inventory](authoring.csv) counts complete HTML sources and example Rust sources using the same tokenizer. Gain and sine HTML required zero build commands, with 630 and 557 source tokens. Rust used 232 and 507 tokens plus a shared 133-token Cargo manifest and a build step. Its artifacts were 83,186 and 95,344 bytes. Gain HTML includes a slider and the compiled example relies on host controls. These examples do not measure developer productivity.

## Reproduce the tables

Use the unpacked W8 study root containing `journal.json` and `diagnostics/`. Run from this directory on a little-endian host with standard Python 3.9 or newer. The [replay script](replay.py.gz) reads the archived diagnostics and creates only its requested new output directory. It verifies all 411 diagnostic file digests, the registered order, probe PCM references and the cited phase data. It runs no browser, builds or benchmarks.

```sh
shasum -a 256 -c SHA256SUMS
gzip -dc replay.py.gz | python3 - "$UNPACKED" reproduced
for file in reproduced/*; do cmp "$file" "${file#reproduced/}" || exit 1; done
```

The operator extract is separate because the raw log contains stack details. The original operator can append `--operator-log "$PRIVATE_LOG"` to the Python command to verify the log digest and regenerate the nine sanitized categories. The other ten outputs are reproducible from the unpacked study alone. Source references use the W8 revision `acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4`.
