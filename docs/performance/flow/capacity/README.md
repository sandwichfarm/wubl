# Capacity, placement and sustained playback

[Study overview](../README.md) · [All registered comparisons](comparisons.md) · [Raw sessions](../runs/) · [Operator](../../../../tests/bench/standalone/README.md)

The study registered 320 short and 24 sustained positions across muted Chromium and the hidden macOS desktop with a paced simulated driver. Each graph pairs Acid and Saturate at 48 kHz stereo with 512-frame blocks and a locked 40 ms horizon. N counts processors. The steady windows require 720,000 and 14,400,000 frames. Measured delivery ends at the software sink.

| Series | Slots | Verified | Failed | Unstarted | Clean from Play | CPU values | Main values |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 15 s | 320 | 276 | 75 | 0 | 235 | 224 | 0 |
| 300 s | 24 | 24 | 9 | 0 | 9 | 8 | 0 |

Verified means the trial evidence replayed. A verified row can still be dirty. Failed and unstarted are journal states. Every interruption, unavailable trial and partial observation is retained in the detailed tables. CPU values require measured, fully delivered steady audio. Startup and drain are independently checked for a claim.

The recorder opened at 2026-12-26T14:55:14.674Z. The Web runtime was Chromium 159.0.8154.6. The frozen worker policy was enabled for eligible effects.

## Independent 64-processor decisions

A is the original JavaScript NAP-INC application. D is the previous standalone FLOW iframe implementation. I is corrected iframe FLOW. CPU is whole-application milliseconds per delivered audio second. Main is the host renderer main thread in the same units. The two hosts have separate decisions.

| Host | A → I CPU | Savings | Favorable | CPU threshold | Margin | Capacity | 300 s | CPU decision |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Web | 1304.4 → 1390 (1/4) | -6.57% (1/4) | 0/1 | unverified | not met | met | unverified | not met |
| Desktop | 1581.5 → 1525.3 (3/4) | +1.7% (3/4) | 3/3 | unverified | not met | met | unverified | not met |

R adds a local round trip to the same I build and placement. R → I tests the practical cost of this route. Changes between A and I also include engine and implementation differences.

| Host | R → I main | Savings | Favorable | Main threshold | Total held | Margin | Route decision |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Web | — | — | — | unverified | unverified | not met | not met |
| Desktop | — | — | — | unverified | unverified | unverified | unverified |

Both savings thresholds require four eligible pairs, matching PCM, at least 5% median paired savings and at least three favorable directions. Application CPU also needs preserved capacity, protected tails and positive median paired CPU savings across four complete, clean 300-second pairs with matching PCM and protected tails. The route decision also requires protected tails and no increase in median total CPU. The 32-processor controls are secondary. These decisions cover the measured treatments only.

## Matched resources

Each row has four registered pairs. M / C / P gives the number matched, the number clean in both arms from Play, and the number with matching startup PCM. Both checks use matched pairs. Medians use only finite paired observations for that metric. Parentheses give a partial numeric denominator. A dash means unavailable. Each savings percentage is the median of paired percentages, so it can differ from the change between displayed medians.

| Host | s | N | Pair | M / C / P | Total ms/s | Saved | Main ms/s | Saved | Physical MiB | RSS MiB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Web | 15 | 64 | A → I | 4 / 3 / 3 | 1304.4 → 1390 (1/4) | -6.57% (1/4) | — | — | — | — |
| Web | 15 | 64 | D → I | 3 / 0 / 0 | — | — | — | — | — | — |
| Web | 15 | 64 | C → I | 4 / 3 / 3 | 1369.7 → 1390 (1/4) | -1.49% (1/4) | — | — | — | — |
| Web | 15 | 64 | R → I | 4 / 4 / 4 | — | — | — | — | — | — |
| Web | 15 | 64 | P → I | 4 / 3 / 3 | 1416.1 → 1390 (1/4) | +1.84% (1/4) | — | — | — | — |
| Web | 15 | 32 | A → I | 4 / 4 / 4 | 662.2 → 682.2 (2/4) | -3.03% (2/4) | — | — | — | — |
| Web | 15 | 32 | R → I | 4 / 4 / 4 | 723.2 → 685.3 (2/4) | +5.25% (2/4) | — | — | — | — |
| Web | 15 | 32 | I → P | 4 / 3 / 4 | 682.2 → 708.4 (3/4) | -4.77% (3/4) | — | — | — | — |
| Web | 300 | 64 | A → I | 4 / 4 / 4 | 1169.5 → 1144 (1/4) | +2.18% (1/4) | — | — | — | — |
| Web | 300 | 64 | D → I | 4 / 0 / 0 | — | — | — | — | — | — |
| Web | 300 | 64 | A → D | 4 / 0 / 0 | — | — | — | — | — | — |
| Desktop | 15 | 64 | A → I | 4 / 3 / 4 | 1581.5 → 1525.3 (3/4) | +1.7% (3/4) | — | — | — | — |
| Desktop | 15 | 64 | D → I | 4 / 0 / 0 | — | — | — | — | — | — |
| Desktop | 15 | 64 | C → I | 4 / 1 / 1 | — | — | — | — | — | — |
| Desktop | 15 | 64 | R → I | 4 / 3 / 4 | 1616.3 → 1525.3 (3/4) | +5.63% (3/4) | — | — | — | — |
| Desktop | 15 | 64 | P → I | 4 / 1 / 1 | 1450.2 → 1443 (1/4) | +0.5% (1/4) | — | — | — | — |
| Desktop | 15 | 32 | A → I | 4 / 2 / 4 | 804.3 → 796.8 (1/4) | +0.94% (1/4) | — | — | — | — |
| Desktop | 15 | 32 | R → I | 4 / 3 / 4 | 866.7 → 840 (2/4) | +3.07% (2/4) | — | — | — | — |
| Desktop | 15 | 32 | I → P | 4 / 1 / 4 | 883.1 → 888 (1/4) | -0.55% (1/4) | — | — | — | — |
| Desktop | 300 | 64 | A → I | 4 / 0 / 4 | — | — | — | — | — | — |
| Desktop | 300 | 64 | D → I | 4 / 0 / 0 | — | — | — | — | — | — |
| Desktop | 300 | 64 | A → D | 4 / 0 / 0 | — | — | — | — | — | — |

Physical footprint and resident memory use time-weighted simultaneous process sums. Shared pages can count repeatedly in RSS. Strict CPU, observed memory peaks, per-role measurements and the reasons for withholding them are in the data tables. Descriptive values can survive an unhealthy or incomplete comparison. Only the decision tables report acceptance.

P selects the alternate placement. I → P at 32 and P → I at 64 put the four-worker treatment second when qualified. The observed handle counts and reviewed script digests are recorded per trial. W and M are the corrected Wasm and mixed graphs. Their results are separate from iframe acceptance.

## Dispatch and sink deadlines at 64

| Host | s | Pair | p50 ms | p95 ms | p99 ms | Worst ms | p01 frames | Min frames | Margin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Web | 15 | A → I | 9.05 → 9 | 9.8 → 9.65 | 15.1 → 14.8 | 159.3 → 34.3 | 1536 → 1664 | -256 → 768 | not met |
| Web | 15 | D → I | 11.3 → 9 (3/4) | 35 → 9.6 (3/4) | 43.8 → 14.3 (3/4) | 68 → 22.7 (3/4) | 256 → 1792 (3/4) | -256 → 1024 (3/4) | not met |
| Web | 15 | R → I | 8.9 → 9 | 9.7 → 9.65 | 14.25 → 14.8 | 22.1 → 34.3 | 1664 → 1664 | 1024 → 768 | not met |
| Web | 300 | A → I | 8.4 → 7.9 | 8.7 → 8.3 | 13.6 → 11.7 | 21.8 → 19.8 | 1792 → 1536 | 1280 → 1280 | not met |
| Web | 300 | D → I | 9.55 → 7.9 | 12.25 → 8.3 | 24.55 → 11.7 | 46.9 → 19.8 | 1024 → 1536 | 256 → 1280 | unverified |
| Desktop | 15 | A → I | 9.45 → 8.9 | 14.55 → 10.3 | 23.05 → 16.35 | 53.9 → 25.3 | 960 → 1280 | -384 → 384 | not met |
| Desktop | 15 | D → I | 16.05 → 8.9 | 48.55 → 10.3 | 65.4 → 16.35 | 74.6 → 25.3 | 0 → 1280 | -384 → 384 | not met |
| Desktop | 15 | R → I | 9.05 → 8.9 | 11.6 → 10.3 | 18.3 → 16.35 | 25.8 → 25.3 | 1216 → 1280 | 512 → 384 | unverified |
| Desktop | 300 | A → I | 9 → 8.35 | 12.25 → 8.95 | 20.3 → 15.1 | 56.2 → 36.2 | 1024 → 1280 | -256 → -384 | not met |
| Desktop | 300 | D → I | 10.1 → 8.35 | 21.55 → 8.95 | 32.8 → 15.1 | 72.6 → 36.2 | 512 → 1280 | -384 → -384 | not met |

Dispatch spans initial scheduling through the last validated commit. Signed headroom takes the smallest difference across lanes between the intended start frame and the consumer cursor at admission. Per-run nearest-rank percentiles are summarized by paired medians. Worst and minimum use the most adverse observed values among numeric pairs. Unpaired trial extrema stay in the individual records.

For p99 dispatch and p01 headroom, a difference of at most the coarser clock tick is unresolved. The paired median must stay within one adverse tick, and fewer than half of the pairs can be worse by more than that tick. A negative margin never gets a grace period. A missing cursor, insufficient precision, incomplete maximum or unbounded skew withholds a positive result.

## Startup and sustained delivery at 64

| Host | s | Arm | Workers | Ready ms | First audio ms | Clean from Play | Clean steady | Start flags | Steady flags | Drain flags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Web | 15 | A | 0 | 249.25 | 55.05 | 3/4 | 3/4 | 1/4 | 1/4 | 0/4 |
| Web | 15 | D | 0 (3/4) | 273 (3/4) | 56.9 (3/4) | 0/4 | 0/4 | 3/3 | 1/3 | 0/3 |
| Web | 15 | I | 4 | 605.15 | 53.6 | 4/4 | 4/4 | 0/4 | 0/4 | 0/4 |
| Web | 15 | P | 0 | 289.6 | 54.25 | 3/4 | 3/4 | 1/4 | 0/4 | 0/4 |
| Web | 15 | R | 4 | 294.1 | 54.7 | 4/4 | 4/4 | 0/4 | 0/4 | 0/4 |
| Web | 300 | A | 0 | 220.25 | 58.55 | 4/4 | 4/4 | 0/4 | 0/4 | 0/4 |
| Web | 300 | D | 0 | 246.6 | 55.9 | 0/4 | 0/4 | 4/4 | 0/4 | 0/4 |
| Web | 300 | I | 4 | 284.35 | 55 | 4/4 | 4/4 | 0/4 | 0/4 | 0/4 |
| Desktop | 15 | A | 0 | 268.65 | 49.4 | 3/4 | 3/4 | 0/4 | 1/4 | 0/4 |
| Desktop | 15 | D | 0 | 288.25 | 47.58 | 0/4 | 0/4 | 4/4 | 3/4 | 0/4 |
| Desktop | 15 | I | 4 | 311.65 | 49.13 | 4/4 | 4/4 | 0/4 | 0/4 | 0/4 |
| Desktop | 15 | P | 0 | 303.25 | 48.01 | 1/4 | 1/4 | 3/4 | 0/4 | 0/4 |
| Desktop | 15 | R | 4 | 320.35 | 48.04 | 3/4 | 3/4 | 0/4 | 1/4 | 0/4 |
| Desktop | 300 | A | 0 | 256.4 | 47.95 | 0/4 | 1/4 | 0/4 | 2/4 | 0/4 |
| Desktop | 300 | D | 0 | 273.1 | 51.74 | 0/4 | 0/4 | 4/4 | 4/4 | 0/4 |
| Desktop | 300 | I | 4 | 296.6 | 50.34 | 1/4 | 2/4 | 0/4 | 1/4 | 0/4 |

Ready measures setup through chain readiness. First audio measures Play to the first nonzero mixed frame. Workers count observed handles running reviewed processors in workers. Clean counts show the two playback classifications before the separate horizon and matching checks. Flag columns count sessions with a phase-specific graph flag over replayed graphs. Global flags, application counters, clock masks and missing observations are separate. A zero flag count alone cannot establish a clean trial.

## Capacity and incomplete observations

The retention check examines every scheduled slot before matching. C means clean within the lock, D observed loss, F failed, M unstarted and ? unavailable or unresolved. The last two numeric columns count clean trials surviving the original pairwise capacity check.

| Host | N | A slots | I slots | A matched | I matched | Retention |
| --- | --- | --- | --- | --- | --- | --- |
| Web | 16 | C C C C | C C C C | 4 | 4 | met |
| Web | 32 | C C C C | C C C C | 4 | 4 | met |
| Web | 64 | C C C D | C C C C | 3 | 4 | baseline dirty |
| Web | 96 | D D D D | D D D D | 0 | 0 | baseline dirty |
| Desktop | 16 | C C C C | C C C C | 4 | 4 | met |
| Desktop | 32 | C D C C | D C C C | 3 | 3 | baseline dirty |
| Desktop | 64 | C C C D | C C C C | 3 | 4 | baseline dirty |
| Desktop | 96 | D D D D | D D D D | 0 | 0 | baseline dirty |

A missing candidate cannot remove a clean baseline from the decision. An incomplete baseline remains unresolved unless a dirty baseline trial is already observed. At least one clean baseline point is required. Each retained point needs four independently clean slots on both arms and at least three matched clean trials per arm.

| Host | Arm | Anchor | From Play | Steady | Next observed failure | Next repeated dirty | Failures |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Web | A | A / I | 32 | 32 | 64 | — | 5 |
| Web | B | A / B | 64 | 64 | 96 | — | 4 |
| Web | C | C / I | 32 | 32 | 64 | — | 5 |
| Web | D | D / I | 32 | 32 | 64 | 64 | 8 |
| Web | E | D / E | — | 32 | 16 | — | 1 |
| Web | F | D / F | 32 | 32 | 64 | — | 1 |
| Web | I | A / I | 64 | 64 | 96 | — | 4 |
| Web | W | I / W | 64 | 64 | — | — | 0 |
| Web | M | I / M | 64 | 64 | — | — | 0 |
| Web | P | I / P | — | 32 | 64 | — | 1 |
| Web | R | R / I | 64 | 64 | — | — | 0 |
| Desktop | A | A / I | 16 | 16 | 32 | — | 6 |
| Desktop | B | A / B | 32 | 32 | 64 | — | 6 |
| Desktop | C | C / I | — | — | 16 | — | 9 |
| Desktop | D | D / I | 16 | 16 | 32 | 64 | 10 |
| Desktop | E | D / E | 32 | 32 | 64 | — | 2 |
| Desktop | F | D / F | 16 | 32 | 64 | — | 2 |
| Desktop | I | A / I | 64 | 64 | 96 | — | 5 |
| Desktop | W | I / W | 64 | 64 | 96 | — | 3 |
| Desktop | M | I / M | 16 | 16 | 32 | — | 3 |
| Desktop | P | I / P | — | — | 32 | — | 5 |
| Desktop | R | R / I | 32 | 32 | 64 | — | 1 |

From Play and steady show the highest tested counts with at least three matched clean observations and no contrary or incomplete result. A dash means the corresponding point was not established. The next observed failure includes individual failures beyond the from-Play point. Repeated dirty requires at least three matched dirty observations. A clean maximum is a tested lower bound. Counts between tested points remain unknown. The anchor is the registered comparison used for that arm.

## Evidence and units

| Evidence | Scope |
| --- | --- |
| [gates.csv](gates.csv) | Primary and secondary CPU and route decisions by host |
| [retention.csv](retention.csv) | Independent four-slot A and I census with dispositions and reasons |
| [brackets.csv](brackets.csv) | Highest matched count and the next individual and repeated failures |
| [sweeps.csv](sweeps.csv) | Every original pairwise capacity point, both arms and both windows |
| [contrasts.csv](contrasts.csv) | All 166 contrasts with medians, sample counts, tail gates and signs |
| [pairs.csv](pairs.csv) | All 664 pair slots with matched trial IDs, exclusions, signed changes and precision checks |
| [cells.csv](cells.csv) | All 86 arm and count combinations with counts, medians and observed extrema |
| [trials.csv](trials.csv) | All 344 selected trial positions, placements, audio denominators, raw metrics and exclusions |
| [attempts.csv](attempts.csv) | All scheduled attempts, including interrupted originals and replacements, power, load and digests |
| [phases.csv](phases.csv) | Startup, steady and drain spans, stage and frame counts, clock masks, dispatch, headroom and failure counts |
| [process-1.csv](process-1.csv) [process-2.csv](process-2.csv) | Cold, mount, startup, steady, drain, full and playback process windows with eligibility and individual roles |
| [application-deltas.csv](application-deltas.csv) | Paired CPU and memory values, including strict CPU, footprint and resident peaks |
| [secondary-deltas.csv](secondary-deltas.csv) | Additional process windows, roles and optional traced metrics |
| [timing-deltas.csv](timing-deltas.csv) | Initialization, first output, latency and UI tails |
| [health-deltas.csv](health-deltas.csv) | Misses, late replies, output gaps and over-budget callbacks |
| [builds.csv](builds.csv) | Arm bindings, source and vendor revisions, build, desktop and helper digests |
| [provenance.csv](provenance.csv) | Frozen operator, configuration, input digests, runtime and machine metadata |

[File sizes, row counts and SHA-256 digests](files.csv) cover the published outputs. Each CSV repeats its header if split. Join trial detail by id, and comparisons by kind, target, count, pair and trial. The order of letters is before then after.

Blank CSV fields mean unavailable or inapplicable. Raw metric changes use after minus before. Gain uses before minus after except for headroom and margin, where more is better. Percentage gain divides by a positive reference only. The numeric denominator n and percentN can differ. The favorable and adverse counts describe that arithmetic direction. They do not define additional acceptance tests.

The pair table records two distinct checks. The `matched` and `exclusion` columns govern paired measurements. The `capacityExclusion` and capacity usability columns preserve the original sweep checks for each observation window. A pair with missing or invalid coverage can have no capacity classification even when its identities match.

Each phase counts every intersecting block and credits only overlapping frames. Planned through committed are module counts. Submitted through consumed are lane counts. A straddling block can appear in both adjacent phases. Never add those block counts to estimate distinct work. Cut columns use the recorded clock marks. The exact end follows the required frame count, which can differ slightly from the observed end mark. Queue depth is unavailable on Web. Native timing percentiles summarize callback-window maxima.

Process CPU includes the application tree and tracked detached services. Host main, renderer, GPU, native helper and worker categories overlap and must not be added to the total. The observer and driver are outside the application. Time-weighted means and observed peaks depend on sample coverage. Strict measurements require stable membership. The reconciled total can remain valid during verified membership changes.

Clock resolution, receipt integrity, role attribution and PCM agreement are independent checks. Startup parity covers the first two seconds. Mount attempt counts describe observed handle generations. Studio notifications can coalesce. Attempt and trial labels group exclusions for review. The raw archive retains the original messages, identities, observer controls and phase evidence.
