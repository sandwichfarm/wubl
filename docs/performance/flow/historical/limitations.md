# Failed trials and scope of the follow-ups

Use [the historical arm names](README.md#builds-in-the-first-comparison) here. The [exclusion list](exclusions.csv) has 68 entries. It includes 48 unusable capacity trials, 12 failed editing or startup trials and eight mixed observations without usable 96-module controls. Each entry identifies a decoded file and its SHA-256. The historical classifications describe only what the earlier observer saw.

## Playback at 64 and 96 modules

At 64 processors, historical D used 32 iframe Acid → iframe Saturate chains. Startup missed mixer quanta in three of four Web runs and all four desktop runs. Steady playback missed quanta in three desktop runs. [Issue #217](https://github.com/sandwichfarm/wubl/issues/217) concerns these deadlines.

Across the four desktop runs, the renderer credited 360,768 steady sends and as many replies, with zero late PCM flags. The mixer independently counted 7,553 late submissions during startup and 166 during steady playback. It reported 21,563 and 230 missing ring quanta respectively. These counters have different units, can overlap and do not locate the first delay. A ring that never received a valid first write could remain idle without incrementing its counter. A reported zero alone cannot prove continuous signal.

[At 96](https://github.com/sandwichfarm/wubl/issues/222), 24 trials reached Play with zero master peak. Eight C or D desktop trials timed out during setup. Eight all-Wasm trials failed admission. The eight mixed observations had 48 Wasm processors each. They cannot establish an all-Wasm or all-iframe limit.

## Summed mixer input

[Issue #215](https://github.com/sandwichfarm/wubl/issues/215) affected a different 64-processor graph with two sidechains. Historical D stopped processors and failed its first WAV export in all six editing and six immediate sessions. The second export never began. Incomplete work disqualifies resource comparisons. The A and C immediate sessions also had masked startup counters.

A [separate reproduction](headroom.json) found 431 finite samples outside ±4 in the first summed stereo block. Left frame 22 was the first, at 4.227916240692139. A valid main bus sum had been checked against the individual generated-output limit. The rejection could also stop the upstream sender. The [validation correction](https://github.com/sandwichfarm/wubl/commit/be2fa4e279a627df93cd5bdbe1dce67d4e2a069e) preserves finite sums, the same-frame and same-channel unchanged bypass exception, and bounds on new output, sidechains and sample inputs.

The [six raw captures](headroom/index.json) include two C controls, three frozen D reproductions and one local correction named `fixed-p1`. Its Studio hash begins `7c8df879`. It is a separate instrumented build. Eight captured excursions in five files reproduce [the same interleaved index and Float32 bit pairs](headroom.txt). The earliest failure, `frozen-d1`, has no `offlineRuns` list. The correction and both controls each produced the reference WAV twice, SHA-256 `28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772`. These short checks cannot replace the failed long sessions.

## Wasm admission and the codec trial

* [#216](https://github.com/sandwichfarm/wubl/issues/216) affected all 16 initial E launches at 64 and 96 on the two hosts. Each stopped near 60–62 streaming processors. A [separate constructor probe](tuning/one/allocation.json) found four guest instance allocation failures after 60 successes. This does not identify a fixed memory ceiling.
* The [Web admission trial](tuning/one/runs/index.json) paired Wubl `73fd8bb5` and `c285b084`. The [pin change](tuning/one/pin.patch) introduced bounded reuse of preflight results for independently approved bytes. All four earlier launches failed. All four later launches admitted 64. This supports admission only, for two repeated approved artifacts on that Chromium build. No earlier playback intervals exist to pair. [Decision rule](tuning/one/budget.json) · [Closure](tuning/one/closed.json) · [Power](tuning/one/power.tsv)
* The [desktop codec trial](tuning/two/runs/index.json) paired Wubl `5b374dab` and experimental `72b8136c`. Both sides missed startup in all four trials. The [short-key change](tuning/two/codec.patch) failed the playback criterion and was discarded. The [pin patch](tuning/two/pin.patch) records a local experimental revision. [Decision rule](tuning/two/budget.json) · [Closure](tuning/two/closed.json) · [Power](tuning/two/power.tsv)

Both follow-ups retain eight raw attempts apiece. Their journals identify the source, artifact and harness hashes under `manifests.before` and `manifests.after`. The `original` digest in each budget identifies the primary report before adding the 36 later launches. It matches `unlaunched.primaryReportSha256` in the main journal.

## Ubuntu scene checks

[#223](https://github.com/sandwichfarm/wubl/issues/223) tracks the short correctness journey. None of these failures reached the requested two-WAV comparison. No result here attributes the failure to the transport.

| Revision and job | Last observation | Remaining uncertainty |
| --- | --- | --- |
| [5b374dab desktop](https://github.com/sandwichfarm/wubl/actions/runs/51825745364/job/160230410051) | The 30 s setup guard expired before Play | No per-device status was recorded |
| [5b374dab Web](https://github.com/sandwichfarm/wubl/actions/runs/51825745366/job/160226159488) | The display showed 53 streaming rows and no recorded stops after an edit | The assertion was shared by MIX and ARRANGE. The log identifies neither the exact edit nor the matching engine count |
| [7b8c8f9b desktop](https://github.com/sandwichfarm/wubl/actions/runs/51837243219/job/160262768543) | At setup timeout, engine and UI both reported 55 starved, one stopped and eight mounting | The stopped filter reported 1,526 ms without audio. Earlier mount and recovery order was unavailable |
| [7b8c8f9b Web](https://github.com/sandwichfarm/wubl/actions/runs/51837243225/job/160262621005) | The 30 s joint playback check expired before editing | The failing component among playback, input, sidechains and the complete loud interval was unknown |

The [earlier Tracker samples](tracker-linux.json) come from [a separate Ubuntu job](https://github.com/sandwichfarm/wubl/actions/runs/51778848363/job/160077407271). The [eight editor observations](editor-linux.json) relate to [#197](https://github.com/sandwichfarm/wubl/issues/197). These jobs used different runners, shard order and adaptive lead. The [two local acceptance records](acceptance.json) are separate fixture checks. None forms a matched application comparison.
