# Rendering costs and audio equivalence

## Offline export

The browser used 4,538 FLOW replies for 21,637 logical blocks of the Starter song. This saved 79.0% of the replies. Both runs kept at most 33 distinct block times in the export queue. Each processor received the same 512-frame calls in the same order. The seven hashes below cover the raw stereo samples at each stage, including the final block.

| Track | Stage | Earlier replies | Grouped replies | Matching SHA-256 prefix |
| ---: | --- | ---: | ---: | --- |
| 1 | Instrument · drums | 3,091 | 872 | `c4c073f6a3b8` |
| 2 | Instrument · poly | 3,091 | 709 | `bed1c44aeebf` |
| 2 | Insert 1 · fx-filter | 3,091 | 709 | `67eaf0a5b9a5` |
| 3 | Instrument · poly | 3,091 | 591 | `9f019aee2d1c` |
| 3 | Insert 1 · fx-delay | 3,091 | 591 | `7038daacfee6` |
| 4 | Instrument · poly | 3,091 | 533 | `bc89b1067c73` |
| 4 | Insert 1 · fx-reverb | 3,091 | 533 | `91be51e89702` |

Both WAV files contained 6,329,848 bytes with SHA-256 `40174f524ad4e5844997fba872e9a626e65d0e1fd44f5221258533a91b1bb2ce`. The [two recorded runs](runs/grouped-export.jsonl.gz) compare [d9908f7](https://github.com/sandwichfarm/wubl/commit/d9908f7b7ecf08b3b6abe83e4a284ca96d405479) with [86806ff](https://github.com/sandwichfarm/wubl/commit/86806ffce5b605feb8f8a9b9b924713612f60a03). Their `messages` count is the logical block count. The `callbacks` count measures physical replies. The extra hashing makes this a correctness experiment. Use the paired playback and export workloads for timing.

The [host](../../../apps/studio/src/audio/offline-spans.ts) combines only contiguous, event-free, equal-tempo work already waiting in one synchronous dispatch. The [guest](../../../packages/device/src/offline-spans.ts) opts in and preserves each processor call. Groups contain two to eight blocks. A bundled hash, direct FLOW and Float32 samples are required. Live playback, recording, older modules, sidechains, sample devices and reporting processors keep their existing block size. A cancelled export retires its previous replies before a later export can reuse the same frame numbers.

## Processor parity

For each candidate, render the same input and controls through both versions, then compare the resulting Float32 stereo bytes and the device state or meter trace. These checks cover 44.1, 48 and 96 kHz. Frame counts are per version. The [1,200 paired records](runs/processor-parity.jsonl.gz) retain both hashes and the order of execution.

| Processor | Matched pairs | Stereo frames | Additional comparison |
| --- | ---: | ---: | --- |
| [True peak limiter](../../../devices/fx-limit/test/peak-history.test.ts) | 120/120 | 31,977,000 | Meter history |
| [Poly](../../../devices/poly/test/tuning.test.ts) | 612/612 | 8,180,292 | Processor state |
| [Vocoder](../../../devices/op1-vocoder/test/band-bank.test.ts) | 468/468 | 6,455,820 | Processor state |
| Total | 1,200/1,200 | 46,613,112 | 372,904,896 bytes per version |

Each isolated comparison used the same host and guest tooling on both sides. The limiter used [8ac0998](https://github.com/sandwichfarm/wubl/commit/8ac0998126041c993e606500bde553f5321c26ab). The other devices used [2ae46de](https://github.com/sandwichfarm/wubl/commit/2ae46de9710f672ddd79c2e7149e5e314443f348). Only the processor under test changed. The Poly comparison predates its offline capability flag. Its processing code matches the shipped version. Each linked test uses an independent reference and runs with the regular unit suite.

## Processor cost

The limiter keeps the eightfold true peak detector and reuses rolling minima across the lookahead window. The [four Workbench comparisons](runs/limiter-workbench.jsonl.gz) ran its scenarios under Node on an Apple M4 Max. All four passed the same functional checks. CPU cost in milliseconds per 512 frames went from 0.236 to 0.079, 0.192 to 0.086, 0.197 to 0.079 and 0.200 to 0.085.

The browser table gives median milliseconds inside the guest for 188 blocks of 512 frames at 48 kHz on that Mac. Each case had two warmups and eight matched pairs in headless Chromium. The percentage is the median of the paired changes, which can differ from the ratio of the two medians. Negative changes mean less processing time. The [112 recorded pairs](runs/processor-chromium.jsonl.gz) also include elapsed time, renderer CPU, state and audio hashes.

| Candidate | Input | Earlier ms | Trial ms | Change | Faster pairs |
| --- | --- | ---: | ---: | ---: | ---: |
| Poly, reuse coefficients | Starter chord | 9.600 | 9.130 | −5.8% | 8/8 |
| Poly, reuse coefficients | Eight held voices | 28.620 | 26.950 | −6.1% | 8/8 |
| Poly, reuse coefficients | Eight moving voices | 6.230 | 6.190 | 0.0% | 4/8 |
| Poly, alternate loop | Starter chord | 9.708 | 9.730 | +0.7% | 2/8 |
| Poly, alternate loop | Eight held voices | 28.208 | 28.470 | +0.4% | 3/8 |
| Poly, alternate loop | Eight moving voices | 6.260 | 6.253 | +0.1% | 4/8 |
| Vocoder, first band loop | No live input | 17.820 | 20.442 | +14.8% | 0/8 |
| Vocoder, first band loop | Track input | 26.772 | 22.045 | −16.7% | 8/8 |
| Vocoder, first band loop | Live input | 18.425 | 20.773 | +12.7% | 0/8 |
| Vocoder, first band loop | All bands | 37.842 | 31.775 | −15.9% | 8/8 |
| Vocoder, combined filter loop | No live input | 17.728 | 13.240 | −25.2% | 8/8 |
| Vocoder, combined filter loop | Track input | 26.453 | 15.082 | −42.6% | 8/8 |
| Vocoder, combined filter loop | Live input | 18.328 | 13.615 | −25.5% | 8/8 |
| Vocoder, combined filter loop | All bands | 37.463 | 21.667 | −42.5% | 8/8 |

Poly reuses unchanged oscillator increments and filter coefficients on the same control clock. Moving voices showed no consistent benefit. The first vocoder loop helped with a track input and cost more with a live input. The combined loop advances both filter banks and the envelope together, preserves the order of summation and avoids rounding intermediate values to Float32. It ran faster in every measured pair. These isolated times exclude sandbox delivery and mixing.

## Session with 64 modules

Four matched sets exercised editor changes and live capture for 12 seconds per build in muted Chromium on the same M4 Max. The [12 observations](runs/processor-session.jsonl.gz) rotate the order and retain the original timing and CPU fields. The only replacement is the local distribution path. All 12 were clean from the start and the adaptive horizon stayed at 40 ms. Each trial exported twice. All 24 WAV files were 3,356,944 bytes with SHA-256 `28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772`.

| Build | Median CPU, % of one core | Median resident MiB | First WAV, ms | Second WAV, ms |
| --- | ---: | ---: | ---: | ---: |
| [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) · original | 105.72 | 1,613.7 | 4,193 | 4,134 |
| [86806ff](https://github.com/sandwichfarm/wubl/commit/86806ffce5b605feb8f8a9b9b924713612f60a03) · grouped export, limiter and Poly | 115.29 | 1,636.9 | 3,767 | 3,713 |
| [31a6855](https://github.com/sandwichfarm/wubl/commit/31a68551dbbb246b545921f52dd327032854b739) · also combined vocoder loop | 116.07 | 1,654.9 | 3,625 | 3,507 |

The first export took 13.6% less time than the original. During steady playback this port used 10.36 more percentage points of one core and 41.2 MiB more resident memory. These short measurements compare processor changes. The longer load tests measure capacity and stability.
