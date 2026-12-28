# The frozen standalone application trial

**28 December 2026, 10:02–10:43 UTC. Transport inconclusive. Product rejected.** These are the earlier trial’s measurements. No general CPU advantage over INC was demonstrated. The later integration preserves this decision and does not reopen transport optimization.

The original operator `c83bd354` ran 54 serial positions with JavaScript + INC A `7023da45`, Rust + INC B `a156c42b` and Rust + FLOW K `284ed64b` at FLOW `f40b3873`. There were six valid launches, 42 application failures and six invalid measurements. Playback and process accounting were independently verified for 45 launches. Only the six input launches were valid. The other 39 verified launches had UI-only failures.

Both hosts ran a 48 kHz stereo graph with 512-frame guest blocks, 128-frame mixer reads and a fixed 40 ms horizon. Chromium was muted. The packaged macOS build had simulated output. These runs cannot establish acoustic quality, real device latency, sustainable capacity, or mixed-graph performance. *Where the River Widens* was the sealed holdout in that experiment. It is now a known regression fixture.

- K delivered complete audio in 18/18 launches. Each of its 16 project runs delivered 720,000/720,000 steady frames and identical first and second WAVs. K had no observed loss or xruns. Studio desktop trial 2 reached zero headroom. It could not be paired with B2.
- All 48 first MIX switches exceeded 8 ms, including both INC controls and invalid launches. K executed all 960 switches. The first MIX took 9.9–13.4 ms. River exceeded budget on 159/240 Web and 183/240 macOS switches, including 334 later switches combined. There were **zero qualified project pairs**.
- Input dispatch p99 rose from B’s 0.8 to 1.1 ms on Web and 1.1 to 1.3 ms on macOS. Both missed the registered margin. Studio virtual capture had no reported FIFO errors. Both export medians rose against B on all four project and host combinations. The second export took 8.3–9.0% longer in the paired comparisons.
- Nine controls had no usable rates. Desktop Studio A4 lost 256 frames and had three xruns. Desktop Studio A3 and B2 had a switch outside the delivered window. Four desktop controls lacked process accounting. Two Web River A runs had contradictory mixer evidence and no graph file. None were replaced or counted as wins.
- Two offline replays matched the sealed report. The independent review reconciled 54 launch journals and 434 file digests. All 499 altered records were refused. The historical [44 test failures and three rejected promises](failures.md) were outside that launch set.

The [replay instructions](replay.md) distinguish the public numeric checks from the private raw-process audit. The original freeze digest is `725d4b9e5f39fd825b93a9198b7c9f97d71aa64f9e9e3385b099c79050aedd3c` and the sealed report digest is `484c029e2c44745ca32c9d847ec8ec7092f13794ebbfe85e741e9303cebf235a`.

## Delivered audio and application CPU

K denotes the measured FLOW build. A is JavaScript + INC and B is Rust + INC. CPU is the median reconciled whole-application milliseconds per delivered audio second. The first fraction counts runs with verified playback and usable accounting. The eligible column counts qualified pairs separately for A and B. The last columns include verified UI-only failures for diagnosis. Positive is a saving. Each count gives strictly favorable pairs over comparable pairs. An em dash means there was no supported value.

| Workload | K measured | K CPU | Eligible A / B | vs A · descriptive | vs B · descriptive |
|---|---:|---:|---:|---:|---:|
| Input · Web | 1/1 | 130.3 | 1 / 1 | +14.67% · 1/1 | -2.17% · 0/1 |
| Input · macOS | 1/1 | 174.6 | 1 / 1 | +13.68% · 1/1 | -1.75% · 0/1 |
| Studio · Web | 4/4 | 971.7 | 0 / 0 | +3.73% · 4/4 | +1.73% · 3/4 |
| Studio · macOS | 4/4 | 1,280.8 | 0 / 0 | +0.63% · 1/2 | +0.87% · 2/2 |
| River · Web | 4/4 | 346.8 | 0 / 0 | -1.96% · 0/2 | +0.84% · 2/4 |
| River · macOS | 4/4 | 432.4 | 0 / 0 | +0.31% · 2/3 | -0.55% · 1/2 |

## Dispatch, output and export

K only. Dispatch columns summarize run percentiles by their median and retain the largest individual maximum. Headroom is the minimum over measured runs. First audio and first and second export durations are medians. Durations are milliseconds. A missing export on the input probe is expected.

| Workload | Dispatch p50 / p95 / p99 | Max | Headroom, frames | First audio | First / warm export |
|---|---:|---:|---:|---:|---:|
| Input · Web | 0.40 / 0.90 / 1.10 | 2.1 | 2,304 | — | — / — |
| Input · macOS | 0.50 / 0.60 / 1.30 | 2.8 | 1,920 | — | — / — |
| Studio · Web | 4.30 / 6.55 / 9.60 | 28.6 | 768 | 55.4 | 4,605.5 / 4,455.6 |
| Studio · macOS | 4.60 / 6.85 / 11.60 | 32.1 | 0 | 51.6 | 4,826.6 / 4,709.1 |
| River · Web | 0.90 / 1.35 / 3.20 | 14.5 | 1,536 | 57.3 | 26,377.1 / 26,191.2 |
| River · macOS | 0.90 / 1.40 / 3.60 | 14.3 | 1,408 | 48.5 | 26,407.4 / 26,423.2 |

The input probe uses twelve simulated note windows after warmup. Each triplet of percentiles below is followed by the maximum. Output estimates use browser timestamps or the simulated desktop callback clock. They cannot establish real hardware latency.

| Input and arm | Engine, ms | Estimated output, ms | Dispatch, ms |
|---|---:|---:|---:|
| Input · Web · A | 59.1 / 59.1 / 59.1 / 59.1 | 86.6 / 91.7 / 91.7 / 91.7 | 0.5 / 1.1 / 1.3 / 1.6 |
| Input · Web · B | 48.5 / 53.8 / 53.8 / 53.8 | 80.3 / 84.7 / 84.7 / 84.7 | 0.4 / 0.6 / 0.8 / 1.7 |
| Input · Web · K | 53.8 / 59.1 / 59.1 / 59.1 | 86.3 / 91.6 / 91.6 / 91.6 | 0.4 / 0.9 / 1.1 / 2.1 |
| Input · macOS · A | 50.1 / 55.0 / 55.0 / 55.0 | 48.2 / 54.0 / 54.0 / 54.0 | 0.5 / 0.7 / 1.3 / 2.6 |
| Input · macOS · B | 51.8 / 56.5 / 56.5 / 56.5 | 51.4 / 56.2 / 56.2 / 56.2 | 0.5 / 0.6 / 1.1 / 2.5 |
| Input · macOS · K | 50.6 / 56.3 / 56.3 / 56.3 | 50.4 / 55.1 / 55.1 / 55.1 | 0.5 / 0.6 / 1.3 / 2.8 |

## Strict accounting and memory

Coverage counts are per arm, never pooled. Compare only the matching trials with both measurements present in the [launch ledger](prior/observations.jsonl). Strict whole-application and renderer main-thread time use milliseconds per delivered audio second. Physical footprint and resident memory use simultaneous process samples in MiB.

| Workload and arm | CPU n | Strict / main | Memory n | Physical / RSS |
|---|---:|---:|---:|---:|
| Input · Web · A | 1 | 152.7 / 52.2 | 1 | 763.7 / 1,075.1 |
| Input · Web · B | 1 | 127.6 / 43.2 | 1 | 768.9 / 1,091.0 |
| Input · Web · K | 1 | 130.3 / 43.0 | 1 | 740.9 / 1,080.9 |
| Input · macOS · A | 1 | 202.3 / 63.8 | 1 | 686.6 / 768.6 |
| Input · macOS · B | 1 | 171.6 / 53.8 | 1 | 751.5 / 778.3 |
| Input · macOS · K | 1 | 174.6 / 51.2 | 1 | 748.5 / 774.3 |
| Studio · Web · A | 4 | 1,020.8 / 346.9 | 4 | 1,328.3 / 1,629.4 |
| Studio · Web · B | 4 | 979.5 / 329.6 | 4 | 1,384.8 / 1,652.5 |
| Studio · Web · K | 4 | 971.7 / 280.6 | 4 | 1,415.6 / 1,652.3 |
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
| Studio · Web · B | 240 | 4/4 | 10.0–10.9 | 0 | 4 |
| Studio · Web · K | 240 | 4/4 | 10.1–10.3 | 0 | 4 |
| Studio · macOS · A | 240 | 4/4 | 9.7–13.0 | 0 | 4 |
| Studio · macOS · B | 240 | 4/4 | 9.8–10.4 | 0 | 4 |
| Studio · macOS · K | 240 | 4/4 | 9.9–11.9 | 0 | 4 |
| River · Web · A | 240 | 4/4 | 12.6–13.0 | 178 | 182 |
| River · Web · B | 240 | 4/4 | 12.7–14.4 | 173 | 177 |
| River · Web · K | 240 | 4/4 | 12.0–13.4 | 155 | 159 |
| River · macOS · A | 240 | 4/4 | 11.7–13.0 | 181 | 185 |
| River · macOS · B | 240 | 4/4 | 11.0–12.3 | 171 | 175 |
| River · macOS · K | 240 | 4/4 | 11.9–12.6 | 179 | 183 |

## Exclusions

These launches supply no rates. The [pair ledger](prior/pairs.jsonl) further records pair-level mismatches, the stricter product exclusions, tick sizes and observed dispatch and headroom margins. The [build record](prior/identity.json) gives the underlying freeze, plan, seal and report digests.

- `desktop-studio-B-2` — application-failure. health Editor switch outside delivered window. editor exceeded 8 ms
- `desktop-studio-A-3` — application-failure. health Editor switch outside delivered window. editor exceeded 8 ms
- `desktop-studio-B-4` — invalid. Unqualified process interval incomplete process sample, tree counter regression. editor exceeded 8 ms
- `desktop-studio-A-4` — application-failure. Playback health check failed. incomplete lane, missing Studio signal, xruns, steady late audio, editor exceeded 8 ms
- `browser-holdout-A-1` — invalid. Missing graph.json.
- `desktop-holdout-B-1` — invalid. Unqualified process interval incomplete process sample, tree counter regression. editor exceeded 8 ms
- `desktop-holdout-B-2` — invalid. Unqualified process interval incomplete process sample, tree counter regression. editor exceeded 8 ms
- `desktop-holdout-A-3` — invalid. Unqualified process interval incomplete process sample, tree counter regression. editor exceeded 8 ms
- `browser-holdout-A-4` — invalid. Missing graph.json.
