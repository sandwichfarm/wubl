# Integrated application comparison

**Product rejected.** All 16 integrated project runs delivered the scheduled audio, but every first MIX switch exceeded 8 ms. Packaged macOS input also lost startup work. Zero project pairs qualified against either control. The editor failure was shared across builds. The failed input was specific to this launch and yields no cost or latency estimate.

The measured build is [Wubl 5c79ae02](https://github.com/sandwichfarm/wubl/commit/5c79ae02247a9dfc27625b35f79a3ab7547bf27c) with [FLOW 09d139f5](https://github.com/sandwichfarm/flow/commit/09d139f5f88992b489c5cd81d57917817d850266). It incorporates the processing changes from [284ed64b](historical.md) in a later Rust application. The editor, engine, guest SDK, built-ins and offline scheduler also differ. This comparison measures the combined application. The earlier **transport inconclusive, product rejected** result stands. No general CPU advantage over INC has been demonstrated.

## Decision by gate

| Gate | Finding |
|---|---|
| Playback and eligibility | 48/54 playbacks verified, including 17/18 on K versus 18/18 in the earlier trial. Four positions were valid, 47 recorded application failures and three were invalid. Six supplied no rate. All 48 verified positions had reconciled accounting. Only 16 had strict accounting, main-thread time and simultaneous memory. |
| Application CPU | The eight project comparisons each have zero eligible pairs. On descriptive pairs, Studio saved 4.79% Web and 2.98% Mac against A. River Web used 1.20% more. Only one Mac River pair survived against A. These observations cannot establish the registered CPU target. |
| Editor | First MIX missed in 48/48 project launches across A, B and K. For K it took 9.2–10.0 ms in Studio and 10.9–12.7 ms in River. K missed 306/960 switches in total. After first use it missed 0/472 Studio switches and 290/472 River switches. The [layout correction](verification.md#editor-regression) leaves this Wubl requirement open. |
| Input and dispatch | K Web p99 dispatch was 3.70 ms versus 3.60 ms for B. At the observed resolution its gain was −1.000000596046661 ticks, below the −1 cutoff. The p01 headroom gain was −2 ticks (2,048 versus 2,304 frames). Both margins failed. Packaged K had 15 startup xruns and six skipped plans. No valid desktop input comparison remains. |
| Export | Against B, Studio first exports took 33.89% less time on Web and 36.19% less on Mac. Warm exports took 34.63% and 37.61% less (four and three pairs). River first exports took 8.01% and 8.11% longer. Warm exports took 8.46% and 8.42% longer (four pairs each). All 16 K project runs matched both exact renders. These are descriptive timing changes. |

In packaged K input, 666,880 of 669,952 scheduled startup frames were consumed. The gap was 3,072 frames, or 24 mixer quanta, with 30 missing graph-stage observations. A quiet interval overlapped playback. The subsequent 209,664/209,664 steady frames do not repair that failure. The [excluded records](receipts/exclusions.json) preserve the counters separately from steady workload data.

The Studio sidechain is a different check. In eight K runs the queue recorded no underflow or overflow, and measured gaps, duplicate reads, invalid samples and mismatches were all zero. The [optional counters](../../../../packages/engine/src/sidechain.ts#L113-L115) were absent. No resync was reported. Web had 5,727 arrivals and 5,727 reads. Desktop had 5,734 arrivals and 5,733 reads. The remaining block was reflected in the final queue depth and every run balanced. The smallest verified K headroom was 640 frames. This does not resolve the earlier zero-headroom observation or test physical input.

In the [excluded records](receipts/exclusions.json), `recordedCounters` are the recorded startup diagnostics. In desktop River A1, all eight starvation reports came from a single snapshot (index 53 of 60). There were eight devices per snapshot. This is separate from the clock skew and process-accounting exclusions in A2 and A4.

## Design and custody

The [public precommitment](https://github.com/sandwichfarm/wubl/pull/208#issuecomment-8156136744) identifies the [rules and builds](registration.md) and [full schedule](registration.json). These were sealed at 15:24:49 UTC on 28 December 2026. A separate reviewer matched all 54 frozen file hashes, the 54 positions in their original order, both controls, 13 observer files, all 50 K guest digests and the River fixture before collection.

One serial invocation ran from 16:02:38 to 16:44:57 UTC, a total of 42 minutes 19 seconds. It attempted all 54 positions in the registered order without replacements, resumption, parallel measurements, builds or review on the host. The 54 positions comprise two input triples and 16 project triples. The separate functional suite did not contribute samples.

- A used JavaScript + INC, B used Rust + INC, and K used Rust + standalone FLOW. Each arm ran with the main frame policy and private iframe devices. Separate [functional checks](verification.md#projection-and-authoring-checks) cover Wasm and mixed graphs.
- All arms used stereo Float32 at 48 kHz, 512 guest frames, 128 mixer frames and the locked 40 ms horizon. The Web destination was muted. The packaged Mac driver simulated I/O. Estimated output time cannot establish acoustic latency or device capacity.
- The [River project](../../../instruments/river/where-the-river-widens.wubl.json) is a known regression fixture. Only the K observer selected registered current device digests on a private copy of the unpinned references. The original source bytes, musical score, topology, edits and render settings stayed fixed. Ordinary Studio retains its historical selection for existing songs.
- Each project run scheduled 720,000 steady frames and 60 switches, starting with MIX. Each switch must complete within 8 ms. Advancement requires four eligible pairs against **each** control for **each** project and host, at least 5% median application CPU savings and three favorable comparisons against A, positive median savings against B, and all other registered gates. Input has a single diagnostic set per host.
- A verified UI-only failure can supply descriptive costs. Invalid evidence and incomplete audio cannot. All costs use matching trials within a host and project. The performance denominator counts delivered seconds. The percentage is the median of individual paired changes. For CPU, positive means savings. For export duration, positive means a longer wait.

## Independent replay

The independent reviewer reproduced the unqualified result byte for byte, checked 54 launch journals and 431 file hashes, and verified the four valid outcomes, 47 application failures and three invalid positions. The public ledger matched all 54 raw digests, 920 common metrics, 36 pairing decisions and 131 numeric rows. The reviewer confirmed 29 descriptive pairs, including one eligible Web input comparison against B. There were no eligible project pairs. Independent verdict **REJECT**. A separate fault-injection replay rejected 527/527 mutations across all 48 verified launches. No application was relaunched.

[Recheck the public ledgers](replay.md) · [Build and seal digests](integrated/identity.json) · [All scheduled positions](integrated/observations.jsonl) · [Every comparison](integrated/pairs.jsonl)

## Delivered audio and application CPU

K denotes the measured FLOW build. A is JavaScript + INC and B is Rust + INC. CPU is the median reconciled whole-application milliseconds per delivered audio second. The first fraction counts runs with verified playback and usable accounting. The eligible column counts qualified pairs separately for A and B. The last columns include verified UI-only failures for diagnosis. Positive is a saving. Each count gives strictly favorable pairs over comparable pairs. An em dash means there was no supported value.

| Workload | K measured | K CPU | Eligible A / B | vs A · descriptive | vs B · descriptive |
|---|---:|---:|---:|---:|---:|
| Input · Web | 1/1 | 322.8 | 0 / 1 | — · 0/0 | -4.43% · 0/1 |
| Input · macOS | 0/1 | — | 0 / 0 | — · 0/0 | — · 0/0 |
| Studio · Web | 4/4 | 950.4 | 0 / 0 | +4.79% · 4/4 | +2.63% · 4/4 |
| Studio · macOS | 4/4 | 1,213.1 | 0 / 0 | +2.98% · 4/4 | +1.58% · 3/3 |
| River · Web | 4/4 | 426.6 | 0 / 0 | -1.20% · 1/4 | -0.43% · 1/4 |
| River · macOS | 4/4 | 512.2 | 0 / 0 | +2.34% · 1/1 | +1.28% · 4/4 |

## Dispatch, output and export

K only. Dispatch columns summarize run percentiles by their median and retain the largest individual maximum. Headroom is the minimum over measured runs. First audio and first and second export durations are medians. Durations are milliseconds. A missing export on the input probe is expected.

| Workload | Dispatch p50 / p95 / p99 | Max | Headroom, frames | First audio | First / warm export |
|---|---:|---:|---:|---:|---:|
| Input · Web | 1.30 / 2.30 / 3.70 | 3.9 | 2,048 | — | — / — |
| Input · macOS | — / — / — | — | — | — | — / — |
| Studio · Web | 4.10 / 6.00 / 9.85 | 26.3 | 768 | 56.6 | 2,705.6 / 2,637.8 |
| Studio · macOS | 4.30 / 5.95 / 9.45 | 25.6 | 640 | 50.5 | 2,755.8 / 2,668.5 |
| River · Web | 1.10 / 3.00 / 4.40 | 20.3 | 1,280 | 56.4 | 26,083.2 / 26,174.6 |
| River · macOS | 1.10 / 2.60 / 4.60 | 17.6 | 1,024 | 51.6 | 26,342.2 / 26,296.1 |

The input probe uses twelve simulated note windows after warmup. Each triplet of percentiles below is followed by the maximum. Output estimates use browser timestamps or the simulated desktop callback clock. They cannot establish real hardware latency.

| Input and arm | Engine, ms | Estimated output, ms | Dispatch, ms |
|---|---:|---:|---:|
| Input · Web · A | — / — / — / — | — / — / — / — | — / — / — / — |
| Input · Web · B | 53.8 / 59.1 / 59.1 / 59.1 | 86.2 / 91.2 / 91.2 / 91.2 | 1.3 / 2.2 / 3.6 / 5.4 |
| Input · Web · K | 48.5 / 53.8 / 53.8 / 53.8 | 79.3 / 84.2 / 84.2 / 84.2 | 1.3 / 2.3 / 3.7 / 3.9 |
| Input · macOS · A | 50.6 / 54.5 / 54.5 / 54.5 | 49.1 / 53.2 / 53.2 / 53.2 | 1.1 / 2.1 / 2.9 / 3.9 |
| Input · macOS · B | 52.8 / 56.4 / 56.4 / 56.4 | 51.7 / 55.2 / 55.2 / 55.2 | 1.0 / 2.1 / 3.0 / 6.0 |
| Input · macOS · K | — / — / — / — | — / — / — / — | — / — / — / — |

## Strict accounting and memory

Coverage counts are per arm, never pooled. Compare only the matching trials with both measurements present in the [launch ledger](integrated/observations.jsonl). Strict whole-application and renderer main-thread time use milliseconds per delivered audio second. Physical footprint and resident memory use simultaneous process samples in MiB.

| Workload and arm | CPU n | Strict / main | Memory n | Physical / RSS |
|---|---:|---:|---:|---:|
| Input · Web · A | 0 | — / — | 0 | — / — |
| Input · Web · B | 1 | 309.1 / 99.8 | 1 | 789.4 / 1,096.6 |
| Input · Web · K | 1 | 322.8 / 96.9 | 1 | 752.3 / 1,012.8 |
| Input · macOS · A | 1 | 393.9 / 107.1 | 1 | 726.5 / 767.4 |
| Input · macOS · B | 1 | 394.2 / 107.9 | 1 | 740.8 / 778.7 |
| Input · macOS · K | 0 | — / — | 0 | — / — |
| Studio · Web · A | 4 | 995.7 / 337.8 | 4 | 1,311.7 / 1,622.5 |
| Studio · Web · B | 4 | 976.6 / 326.6 | 4 | 1,382.1 / 1,653.8 |
| Studio · Web · K | 4 | 950.4 / 273.2 | 4 | 1,410.2 / 1,587.3 |
| Studio · macOS · A | 0 | — / — | 0 | — / — |
| Studio · macOS · B | 0 | — / — | 0 | — / — |
| Studio · macOS · K | 0 | — / — | 0 | — / — |
| River · Web · A | 0 | — / — | 0 | — / — |
| River · Web · B | 0 | — / — | 0 | — / — |
| River · Web · K | 0 | — / — | 0 | — / — |
| River · macOS · A | 0 | — / — | 0 | — / — |
| River · macOS · B | 0 | — / — | 0 | — / — |
| River · macOS · K | 0 | — / — | 0 | — / — |

## Editor observations

This table includes raw observations from excluded launches. It counts every available switch including the first MIX. The 8 ms JavaScript threshold applies before rounding. UI observations alone never qualify audio or a CPU comparison.

| Project and arm | Switches | First over / observed | First MIX, ms | Later over | Total over |
|---|---:|---:|---:|---:|---:|
| Studio · Web · A | 240 | 4/4 | 10.2–10.8 | 0 | 4 |
| Studio · Web · B | 240 | 4/4 | 10.0–10.3 | 0 | 4 |
| Studio · Web · K | 240 | 4/4 | 9.2–9.6 | 0 | 4 |
| Studio · macOS · A | 240 | 4/4 | 9.4–9.7 | 0 | 4 |
| Studio · macOS · B | 240 | 4/4 | 9.5–9.7 | 0 | 4 |
| Studio · macOS · K | 240 | 4/4 | 9.3–10.0 | 0 | 4 |
| River · Web · A | 240 | 4/4 | 14.3–15.3 | 200 | 204 |
| River · Web · B | 240 | 4/4 | 14.4–15.4 | 210 | 214 |
| River · Web · K | 240 | 4/4 | 11.0–12.7 | 182 | 186 |
| River · macOS · A | 240 | 4/4 | 13.7–14.1 | 217 | 221 |
| River · macOS · B | 240 | 4/4 | 13.9–14.1 | 210 | 214 |
| River · macOS · K | 240 | 4/4 | 10.9–11.5 | 108 | 112 |

## Exclusions

These launches supply no rates. The [pair ledger](integrated/pairs.jsonl) further records pair-level mismatches, the stricter product exclusions, tick sizes and observed dispatch and headroom margins. The [build record](integrated/identity.json) gives the underlying freeze, plan, seal and report digests.

- `browser-input-A-1` (invalid). Incomplete listening window. The failure graph exists, the required success graph does not.
- `desktop-input-candidate-1` (application-failure). The mixer quiet interval overlapped playback. The startup lane was incomplete.
- `desktop-studio-B-2` (application-failure). The first MIX observation fell 128 frames before the delivered interval.
- `desktop-holdout-A-1` (application-failure). Eight of 480 device status samples indicated starvation.
- `desktop-holdout-A-2` (invalid). The 48.392036 ms clock skew bound exceeded the 512 frame block at 48 kHz.
- `desktop-holdout-A-4` (invalid). Incomplete process sample and tree counter regression.

## Paired application costs

Each row compares a control with K on the same host, project and trial. The first four columns after the label are descriptive. They include verified audio with an isolated UI failure. CPU shows medians of the two matched series in milliseconds per delivered audio second. Strict and memory count pairs with both readings on both sides. The last column uses only fully eligible pairs. It shows the median CPU saving and the favorable count over eligible pairs. The single input set remains diagnostic.

| Case · control | Compared / scheduled | CPU, control / K | Strict n | Memory n | Eligible saving · favorable |
|---|---:|---:|---:|---:|---:|
| Input · Web · A | 0/1 | — / — | 0 | 0 | — · 0/0 |
| Input · Web · B | 1/1 | 309.1 / 322.8 | 1 | 1 | -4.43% · 0/1 |
| Input · macOS · A | 0/1 | — / — | 0 | 0 | — · 0/0 |
| Input · macOS · B | 0/1 | — / — | 0 | 0 | — · 0/0 |
| Studio · Web · A | 4/4 | 995.7 / 950.4 | 4 | 4 | — · 0/0 |
| Studio · Web · B | 4/4 | 976.6 / 950.4 | 4 | 4 | — · 0/0 |
| Studio · macOS · A | 4/4 | 1,250.4 / 1,213.1 | 0 | 0 | — · 0/0 |
| Studio · macOS · B | 3/4 | 1,235.9 / 1,213.2 | 0 | 0 | — · 0/0 |
| River · Web · A | 4/4 | 425.8 / 426.6 | 0 | 0 | — · 0/0 |
| River · Web · B | 4/4 | 424.9 / 426.6 | 0 | 0 | — · 0/0 |
| River · macOS · A | 1/4 | 529.2 / 516.9 | 0 | 0 | — · 0/0 |
| River · macOS · B | 4/4 | 520.5 / 512.2 | 0 | 0 | — · 0/0 |

## Matched resources and scheduling

Every cell gives control / K for the same descriptive pairs. Each count requires observations on both sides. Strict CPU and renderer main-thread CPU are medians in milliseconds per delivered audio second. Physical footprint and resident memory are medians of the simultaneous process readings in MiB. RSS can count shared pages more than once. A dash marks an unavailable measurement.

| Case · control | CPU n | Strict | Main | Memory n | Physical | RSS |
|---|---:|---:|---:|---:|---:|---:|
| Input · Web · A | 0 | — | — | 0 | — | — |
| Input · Web · B | 1 | 309.1 / 322.8 | 99.8 / 96.9 | 1 | 789.4 / 752.3 | 1,096.6 / 1,012.8 |
| Input · macOS · A | 0 | — | — | 0 | — | — |
| Input · macOS · B | 0 | — | — | 0 | — | — |
| Studio · Web · A | 4 | 995.7 / 950.4 | 337.8 / 273.2 | 4 | 1,311.7 / 1,410.2 | 1,622.5 / 1,587.3 |
| Studio · Web · B | 4 | 976.6 / 950.4 | 326.6 / 273.2 | 4 | 1,382.1 / 1,410.2 | 1,653.8 / 1,587.3 |
| Studio · macOS · A | 0 | — | — | 0 | — | — |
| Studio · macOS · B | 0 | — | — | 0 | — | — |
| River · Web · A | 0 | — | — | 0 | — | — |
| River · Web · B | 0 | — | — | 0 | — | — |
| River · macOS · A | 0 | — | — | 0 | — | — |
| River · macOS · B | 0 | — | — | 0 | — | — |

Dispatch uses milliseconds. Lead uses frames. Percentile columns are medians of the individual run percentiles. The maximum dispatch and minimum lead are the extremes over the same matched observations. The maxima and minima can occur in different trials.

| Case · control | Dispatch n | p50 | p95 | p99 | Maximum | Lead n | Lead p01 | Least lead |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Input · Web · A | 0 | — | — | — | — | 0 | — | — |
| Input · Web · B | 1 | 1.30 / 1.30 | 2.20 / 2.30 | 3.60 / 3.70 | 5.40 / 3.90 | 1 | 2,304.0 / 2,048.0 | 2,048 / 2,048 |
| Input · macOS · A | 0 | — | — | — | — | 0 | — | — |
| Input · macOS · B | 0 | — | — | — | — | 0 | — | — |
| Studio · Web · A | 4 | 4.05 / 4.10 | 6.60 / 6.00 | 12.25 / 9.85 | 35.30 / 26.30 | 4 | 1,792.0 / 1,792.0 | 512 / 768 |
| Studio · Web · B | 4 | 4.00 / 4.10 | 6.25 / 6.00 | 11.40 / 9.85 | 30.40 / 26.30 | 4 | 1,792.0 / 1,792.0 | 768 / 768 |
| Studio · macOS · A | 4 | 4.10 / 4.30 | 7.15 / 5.95 | 13.20 / 9.45 | 35.20 / 25.60 | 4 | 1,280.0 / 1,536.0 | 384 / 640 |
| Studio · macOS · B | 3 | 4.00 / 4.30 | 6.60 / 6.00 | 13.00 / 9.20 | 31.50 / 25.60 | 3 | 1,280.0 / 1,536.0 | 640 / 640 |
| River · Web · A | 4 | 1.00 / 1.10 | 3.00 / 3.00 | 6.00 / 4.40 | 21.10 / 20.30 | 4 | 1,792.0 / 1,792.0 | 1,280 / 1,280 |
| River · Web · B | 4 | 1.00 / 1.10 | 3.00 / 3.00 | 6.70 / 4.40 | 22.40 / 20.30 | 4 | 1,536.0 / 1,792.0 | 1,024 / 1,280 |
| River · macOS · A | 1 | 1.00 / 1.10 | 2.90 / 2.40 | 6.50 / 4.40 | 22.40 / 16.90 | 1 | 1,152.0 / 1,408.0 | 768 / 1,152 |
| River · macOS · B | 4 | 1.00 / 1.10 | 3.00 / 2.60 | 6.35 / 4.60 | 22.10 / 17.60 | 4 | 1,280.0 / 1,408.0 | 896 / 1,024 |

## Deadline margins

The two tick columns use descriptive pairs. Each shows median gain in the observed clock or mixer step, then the count worse by more than one step over measured pairs. Dispatch uses the 99th percentile. Headroom uses the first percentile. A complete set needs a median of at least −1 tick, strictly fewer than half adverse, nonnegative minimum headroom and clean delivery. Display rounding never enters the decision. The last column excludes UI failures.

| Case · control | Dispatch · adverse | Headroom · adverse | Descriptive | Eligible |
|---|---:|---:|---:|---:|
| Input · Web · A | — · 0/0 | — · 0/0 | unverified | unverified |
| Input · Web · B | -1.00 · 1/1 | -2.00 · 1/1 | not-met | not-met |
| Input · macOS · A | — · 0/0 | — · 0/0 | unverified | unverified |
| Input · macOS · B | — · 0/0 | — · 0/0 | unverified | unverified |
| Studio · Web · A | +23.00 · 1/4 | +1.00 · 1/4 | met | unverified |
| Studio · Web · B | +21.00 · 1/4 | +1.00 · 1/4 | met | unverified |
| Studio · macOS · A | +41.00 · 0/4 | +2.00 · 0/4 | met | unverified |
| Studio · macOS · B | +38.00 · 0/3 | +2.00 · 0/3 | unverified | unverified |
| River · Web · A | +16.00 · 0/4 | +0.00 · 1/4 | met | unverified |
| River · Web · B | +23.00 · 0/4 | +1.00 · 0/4 | met | unverified |
| River · macOS · A | +21.00 · 0/1 | +2.00 · 0/1 | unverified | unverified |
| River · macOS · B | +14.00 · 0/4 | +1.00 · 0/4 | met | unverified |

## Matched offline exports

These are descriptive pairs with matching WAV and PCM. Durations are medians in milliseconds. Each change uses the median of 100 × (K − control) / control for individual pairs, so a positive value means a longer export. An incomplete set cannot establish a four-pair result. The launch ledger retains first and second durations separately.

| Case · control | Pairs | First, control / K | Change | Warm, control / K | Change |
|---|---:|---:|---:|---:|---:|
| Studio · Web · A | 4 | 4,110.5 / 2,705.6 | -34.28% | 4,080.4 / 2,637.8 | -35.24% |
| Studio · Web · B | 4 | 4,089.1 / 2,705.6 | -33.89% | 4,041.8 / 2,637.8 | -34.63% |
| Studio · macOS · A | 4 | 4,349.0 / 2,755.8 | -36.57% | 4,319.7 / 2,668.5 | -38.09% |
| Studio · macOS · B | 3 | 4,305.2 / 2,747.1 | -36.19% | 4,290.4 / 2,670.0 | -37.61% |
| River · Web · A | 4 | 24,468.1 / 26,083.2 | +6.57% | 24,249.7 / 26,174.6 | +7.94% |
| River · Web · B | 4 | 24,202.8 / 26,083.2 | +8.01% | 24,086.2 / 26,174.6 | +8.46% |
| River · macOS · A | 1 | 24,558.7 / 26,912.5 | +9.58% | 24,659.8 / 26,237.5 | +6.40% |
| River · macOS · B | 4 | 24,394.2 / 26,342.2 | +8.11% | 24,257.5 / 26,296.1 | +8.42% |

## Render identities

Counts cover K observations with a verified denominator. The project rows identify the two exact exports from each run. Input identifies the fixed note render. The live oscillator can begin at a different phase. Its startup samples do not substitute for the deterministic check.

| Workload | K runs | WAV SHA-256 | PCM SHA-256 |
|---|---:|---:|---:|
| Input | 1 | `bb3500d03bd40a538bd36ab7ac54916218321339eb3caee718797928fc05593c` | `213eaefd1e3a63421db1ca0c8ec914e23b52d5048a6aebfd06cbad272a12ec20` |
| Studio | 8 | `28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772` | `5038f6d367b14369b6f5460e0e7f55c08d79c3495fe1ab360e7b446759c0b7d8` |
| River | 8 | `4cb7bba2540f9555ef70b4153af88b47cae8ba6be074dba8107d76ace9a71289` | `5c405d3501e39e11d290503b7568f4c0a71eb97515b6de8b458d02044a69203f` |

## Audio delivery and capture

Playback counts verified launches over scheduled positions. The remaining columns use only the n launches with complete audio and accounting, including UI-only failures. Counts sum the recorded counters within a row. Late and missing refer to scheduled graph work. The next group counts skipped work, late PCM replies and drain xruns. Minimum headroom is in frames. Missing readings stay blank (—). When only some runs report a counter, its sample count appears in parentheses. A zero-frame minimum has no spare lead.

| Case | Playback | n | Xruns / lost | Late / missing | Skip / late / drain | Min lead |
|---|---:|---:|---:|---:|---:|---:|
| Input · Web · A | 0/1 | 0 | — / — | — / — | — / — / — | — |
| Input · Web · B | 1/1 | 1 | 0 / 0 | 0 / 0 | — / — / — | 2048 |
| Input · Web · K | 1/1 | 1 | 0 / 0 | 0 / 0 | — / — / — | 2048 |
| Input · macOS · A | 1/1 | 1 | 0 / 0 | 0 / 0 | — / — / — | 1792 |
| Input · macOS · B | 1/1 | 1 | 0 / 0 | 0 / 0 | — / — / — | 1792 |
| Input · macOS · K | 0/1 | 0 | — / — | — / — | — / — / — | — |
| Studio · Web · A | 4/4 | 4 | 0 / 0 | 0 / 0 | 0 / 0 / 0 | 512 |
| Studio · Web · B | 4/4 | 4 | 0 / 0 | 0 / 0 | 0 / 0 / 0 | 768 |
| Studio · Web · K | 4/4 | 4 | 0 / 0 | 0 / 0 | 0 / 0 / 0 | 768 |
| Studio · macOS · A | 4/4 | 4 | 0 / 0 | 0 / 0 | 0 / 0 / 0 | 384 |
| Studio · macOS · B | 3/4 | 3 | 0 / 0 | 0 / 0 | 0 / 0 / 0 | 640 |
| Studio · macOS · K | 4/4 | 4 | 0 / 0 | 0 / 0 | 0 / 0 / 0 | 640 |
| River · Web · A | 4/4 | 4 | 0 / 0 | 0 / 0 | 0 / 0 / 0 | 1280 |
| River · Web · B | 4/4 | 4 | 0 / 0 | 0 / 0 | 0 / 0 / 0 | 1024 |
| River · Web · K | 4/4 | 4 | 0 / 0 | 0 / 0 | 0 / 0 / 0 | 1280 |
| River · macOS · A | 1/4 | 1 | 0 / 0 | 0 / 0 | 0 / 0 / 0 | 768 |
| River · macOS · B | 4/4 | 4 | 0 / 0 | 0 / 0 | 0 / 0 / 0 | 896 |
| River · macOS · K | 4/4 | 4 | 0 / 0 | 0 / 0 | 0 / 0 / 0 | 1024 |

Studio routes a virtual input to the live sidechain. The capture counters track the input queue and observed sample sequence. Resync and discarded-frame counts exist only on builds that emit them. River has no live sidechain. The two-device input test uses separate scheduled note windows.

| Studio | n | Under / over | Resync / discard | Gaps / duplicates / invalid | Empty / different |
|---|---:|---:|---:|---:|---:|
| Studio · Web · A | 4 | 0 / 0 | — / — | 0 / 0 / 0 | 0 / 0 |
| Studio · Web · B | 4 | 0 / 0 | — / — | 0 / 0 / 0 | 0 / 0 |
| Studio · Web · K | 4 | 0 / 0 | — / — | 0 / 0 / 0 | 0 / 0 |
| Studio · macOS · A | 4 | 0 / 0 | — / — | 0 / 0 / 0 | 0 / 0 |
| Studio · macOS · B | 3 | 0 / 0 | — / — | 0 / 0 / 0 | 0 / 0 |
| Studio · macOS · K | 4 | 0 / 0 | — / — | 0 / 0 / 0 | 0 / 0 |

**Excluded launches with recorded faults.** These raw counts are diagnostic. An incomplete interval contributes no cost rates. Other exclusions and missing records appear in the launch ledger.

The scheduled workload counters in this table do not include input startup. The [six excluded positions](receipts/exclusions.json) retain the separate startup counters. Packaged K had **15 xruns, six skipped plans and 30 missing graph-stage observations** at startup. The 3,072-frame deficit spans 24 mixer quanta. Its subsequent steady interval cannot qualify that launch.
