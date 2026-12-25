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

## Reverb experiment

The port keeps the existing Reverb processor. An experiment processed pairs of comb filters in 256-sample spans, keeping filter state local to the loop and the original summation order. The [260 paired comparisons](runs/reverb-samples.jsonl.gz) matched all 19,169,540 stereo frames and final state across five sample rates. On Chromium 159 the experiment took longer in all three median comparisons.

Each [timing pair](runs/reverb-timing.jsonl.gz) used nine processor instances and 188 blocks of 512 frames at 48 kHz. Times cover guest rendering in milliseconds. Changes are medians of the eight paired percentages.

| Input | Current | Experiment | Guest change | Faster pairs | Wall time change |
| --- | ---: | ---: | ---: | ---: | ---: |
| Pad | 32.32 | 33.64 | +4.65% | 0/8 | +2.27% |
| Send | 32.28 | 34.15 | +5.60% | 0/8 | +3.69% |
| Automation | 36.61 | 37.97 | +3.63% | 3/8 | +2.10% |

## Chromium memory during playback

The port used 22.09 MiB more resident memory at the end of the two unprofiled 64-module pairs on an M4 Max running macOS. Both differences were positive. At 16 modules the differences had opposite signs. These short visits cannot establish long-term growth.

The [editing and capture workload](../../../tests/bench/sweep/workload.mjs) ran two pairs at each project size, then repeated the same comparison with a memory probe. Each pair used two fresh Chromium 159 processes, one loading the [original](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) and one loading [the port](https://github.com/sandwichfarm/wubl/commit/b328b029627b7c8b9eb4af5e5285759337196844). On the second visit to each size the order reversed. All 16 launches passed playback, capture and deterministic export checks. Each measured playback interval lasted 12 seconds after setup. Short unit and fixture checks shared the machine during some visits.

All values are MiB. The two arm columns show medians. Signed changes subtract the original within each pair. The [run list](runs/memory-entries.json.gz), [settings](runs/memory-design.json.gz) and [measurements](runs/memory-pairs.json.gz) include both orders.

| Modules | Probe | Metric | Original | Port | Change | Both differences |
| ---: | --- | --- | ---: | ---: | ---: | ---: |
| 16 | Off | Tree RSS, end | 1308.63 | 1321.23 | +12.60 | −4.11 / +29.31 |
| 64 | Off | Tree RSS, end | 1614.45 | 1636.54 | +22.09 | +24.53 / +19.66 |
| 16 | On | Tree RSS, end | 1313.97 | 1305.64 | −8.33 | −3.39 / −13.27 |
| 16 | On | Tree RSS, start | 1181.23 | 1162.14 | −19.09 | −20.27 / −17.92 |
| 16 | On | Change during playback | 132.73 | 143.50 | +10.77 | +16.88 / +4.66 |
| 16 | On | Renderer RSS, end | 858.99 | 851.45 | −7.54 | −3.72 / −11.36 |
| 16 | On | JS heap used | 40.11 | 39.78 | −0.32 | −10.18 / +9.53 |
| 16 | On | JS heap capacity | 64.42 | 84.56 | +20.14 | +21.02 / +19.27 |
| 16 | On | Backing storage | 31.14 | 9.99 | −21.15 | −24.47 / −17.83 |
| 16 | On | Renderer private footprint after drain | 394.90 | 408.24 | +13.35 | +7.63 / +19.06 |
| 64 | On | Tree RSS, end | 1617.66 | 1649.48 | +31.82 | +25.27 / +38.38 |
| 64 | On | Tree RSS, start | 1536.57 | 1509.86 | −26.71 | −32.06 / −21.36 |
| 64 | On | Change during playback | 81.09 | 139.62 | +58.53 | +57.33 / +59.73 |
| 64 | On | Renderer RSS, end | 1127.79 | 1159.44 | +31.65 | +23.48 / +39.81 |
| 64 | On | JS heap used | 37.17 | 40.97 | +3.80 | +9.33 / −1.73 |
| 64 | On | JS heap capacity | 69.92 | 98.69 | +28.77 | +27.77 / +29.77 |
| 64 | On | Backing storage | 49.50 | 9.32 | −40.19 | −43.61 / −36.76 |
| 64 | On | Renderer private footprint after drain | 671.76 | 619.43 | −52.33 | −53.94 / −50.72 |

With 64 modules and profiling enabled, the browser process tree used 31.82 MiB more RSS at the end of playback. Its renderer processes accounted for 31.65 MiB of that difference. Chromium reported 52.33 MiB less private renderer memory later, after the audio queue drained. The operating system counts shared pages in resident memory and the private measurement uses a different time and scope. The heap and backing storage readings cover the main JavaScript isolate. Chromium’s allocator and heap counters overlap. Adding them would double count memory.

## Reusing an effect's input buffer

[Three effects and six full-song pairs](runs/three-effects.json.gz) tested writing the output directly into an input buffer. This requires a single recipient and a transferred buffer with no other users. Filter, Delay and Reverb each matched the current implementation in 746 cases. The tests compared 1,137,024 stereo frames in each build, including retained buffer, fallback and error cases. Each comparison used the guest code from the macOS or Linux fixture as its control. The local variant changed only the allocation for 512-frame live blocks with no events, extensions or sidechain.

Each Chromium pair played the same 64-module arrangement for 12 seconds with live input from the test fixture, then exported it twice. Both versions ran at a 40 ms horizon with no missing quanta from the start. All 24 WAV files matched. The two build columns are medians. The paired change is the median of the six within-pair differences. A larger margin is better.

| Measure | Current path | Buffer reuse | Paired change | Lower with reuse |
| --- | ---: | ---: | ---: | ---: |
| CPU, % of one core | 114.9 | 112.45 | -2.34 | 4/6 |
| Resident memory, MiB | 1633.29 | 1631.96 | -6.79 | 4/6 |
| 99th percentile reply time, ms | 13.85 | 14.05 | +0.25 | 2/6 |
| 5th percentile margin, ms | 40 | 37.33 | -2.67 | 3/6 |
| First export, ms | 3613.2 | 3593.8 | -39.05 | 3/6 |
| Second export, ms | 3548.35 | 3489.25 | +25.05 | 2/6 |
| Other CPU load, % of one core | 333.5 | 317.6 | -53.35 | 4/6 |

The change reduced measured CPU and resident memory in four pairs. Background CPU was also lower in four pairs. Reply times at the 99th percentile increased in four pairs. These changes do not demonstrate a consistent gain, and reusing a buffer would require each effect to keep exclusive ownership at every call. The original allocation remains in place.

## Interrupted memory comparisons

The [earlier diagnostic](runs/memory-diagnostic.json.gz) recorded the same 64-module editing and capture workload for two minutes per run. It alternated the reference and the port, first without profiling and then with periodic memory sampling. The four unprofiled runs had no playback or capture failures and stayed at a 40 ms horizon. Three of the four profiled runs failed workload checks. All 16 exports had the same digest.

| Profiled run | Missing mixer quanta | Late replies | Starved module observations | Capture underflows | Maximum lead, ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 · reference | 0 | 0 | 0 | 0 | 40 |
| 1 · port | 31,606 | 11,932 | 16 | 2 | 150 |
| 2 · port | 2 | 1 | 0 | 0 | 50 |
| 2 · reference | 0 | 0 | 1 | 0 | 40 |

The first profiled port run recorded counter increases at 23.962–26.961 s and 110.791–111.291 s. The second recorded an increase at 114.787 s. The final reference run sampled a starved module at 26.475 s without a missing mixer quantum. These counts can include simultaneous misses on several rings. The machine was running on a nearly depleted battery. The measurements cannot isolate the effect of power, other load or profiling. A subsequent reference attempt timed out during module setup before playback.

The initial profiler also rejected all four process trees. A new process appeared when tracing began after the drain check. Starting tracing in an empty instance of the same Chromium build launched a separate `tracing.mojom.TracingService`. The updated observer records both the strict process comparison and a second check that allows only this identified service to appear after playback. All original process IDs must survive. The playback and capture checks are unchanged. The late tracing request cannot account for earlier audio failures.

## Memory over two minutes

On AC power, all eight launches finished without a playback or export failure. The later physical footprint of the process tree was 162.39 MiB higher on the port. The GPU process alone measured 156.64 MiB higher. The extra footprint appeared within the first 45 seconds. Both builds’ footprints then fell by a similar amount. The two unprofiled pairs disagreed on which build used more resident memory at the end.

The [eight runs](runs/memory-120.json.gz) compare [7023da4](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) with [378a8ed](https://github.com/sandwichfarm/wubl/commit/378a8ed3f84107c4860f6844817ce42412599885) on Apple silicon. Each fresh Chromium 159.0.8154.6 process ran the same 64-module editing and capture workload for 120 seconds. All runs used the 40 ms horizon throughout, played cleanly from the start and produced the same WAV. First came two pairs without profiling, then two profiled pairs in the same order. The reference ran first in the first pair and last in the second.

The profiler sampled Darwin resident and physical memory and the Studio renderer’s JavaScript heap about every three seconds. Early means the median from 15 to 45 seconds. Late means the median over the final 30 seconds. Each change compares the port with the reference unless the row describes change during playback. In those rows the first two columns are each build’s late minus early memory. Chrome recorded a private memory dump only after playback and the drain checks. RSS can include shared pages in several processes. The physical and private footprint measures use different accounting methods and cannot be added.

| Memory, MiB | Reference | Port | Paired change | Individual changes |
| --- | ---: | ---: | ---: | ---: |
| Process tree RSS at end without profiling | 1692.66 | 1696.56 | 3.91 | -3.17 / 10.98 |
| Process tree RSS at end | 1691.74 | 1704.61 | 12.87 | 14.31 / 11.42 |
| Tree RSS, early | 1662.17 | 1658.30 | -3.88 | -4.92 / -2.83 |
| Tree RSS, late | 1689.59 | 1702.68 | 13.09 | 13.50 / 12.69 |
| Tree RSS change | 27.42 | 44.39 | 16.97 | 18.42 / 15.52 |
| Tree physical footprint, early | 1244.61 | 1404.31 | 159.70 | 162.37 / 157.04 |
| Tree physical footprint, late | 1218.11 | 1380.51 | 162.39 | 185.54 / 139.25 |
| Tree physical footprint change | -26.49 | -23.80 | 2.69 | 23.17 / -17.79 |
| Studio RSS, late | 605.78 | 639.53 | 33.75 | 35.06 / 32.44 |
| Studio physical footprint, late | 361.02 | 362.26 | 1.24 | 22.71 / -20.23 |
| Other renderers, late RSS | 578.13 | 561.21 | -16.91 | -22.32 / -11.51 |
| JS heap used, late | 37.72 | 47.52 | 9.80 | 9.77 / 9.84 |
| JS heap capacity, late | 76.98 | 100.19 | 23.20 | 21.27 / 25.14 |
| Backing storage, late | 52.95 | 9.79 | -43.16 | -36.43 / -49.88 |
| Chrome private Studio footprint after drain | 370.87 | 353.43 | -17.44 | -41.28 / 6.41 |
| Chrome private renderer footprint after drain | 669.22 | 678.47 | 9.25 | -19.12 / 37.63 |

We divided each profiled run into 15-second windows after the first 15 seconds. Each slope uses the median of the rates between every pair of window medians. The two rows for window minima repeat that calculation on the lowest value in each window. A positive slope in a short session alone cannot establish unbounded growth.

| Slope, MiB/minute | Reference | Port | Paired change | Individual changes |
| --- | ---: | ---: | ---: | ---: |
| Tree RSS | 25.98 | 38.63 | 12.65 | 16.45 / 8.85 |
| Tree RSS, window minima | 23.54 | 41.83 | 18.30 | 21.75 / 14.84 |
| Physical footprint | -11.10 | -24.27 | -13.17 | -8.04 / -18.30 |
| Physical footprint, window minima | -22.92 | -13.75 | 9.18 | -6.26 / 24.62 |
| Studio RSS | 17.04 | 8.35 | -8.69 | -13.66 / -3.73 |
| Studio physical footprint | 14.08 | -7.58 | -21.67 | 1.42 / -44.75 |
| Used JS heap | 1.85 | -3.18 | -5.04 | -6.42 / -3.66 |
| JS heap capacity | 4.00 | 1.37 | -2.62 | -4.00 / -1.25 |
| Backing storage | 3.39 | -0.12 | -3.52 | -0.21 / -6.83 |

### Where the physical footprint differed

Each sample includes ten processes. The table shows MiB per process group, summed before taking each time window’s median. The last column uses RSS. All other memory columns use the Darwin physical footprint. With two pairs, the paired median is the mean of the two differences. Medians of the groups need not sum to the median of the whole tree.

| Process group | Count | Early footprint change | Late original | Late port | Late change | Late changes by pair | Late RSS change |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| GPU | 1 | 156.92 | 453.01 | 609.64 | 156.64 | 160.44 / 152.84 | -1.79 |
| Browser | 1 | -0.44 | 74.91 | 75.04 | 0.13 | 1.00 / -0.73 | -1.16 |
| Studio renderer | 1 | -12.07 | 361.02 | 362.26 | 1.24 | 22.71 / -20.23 | 33.75 |
| Other renderers | 3 | 14.32 | 288.48 | 290.21 | 1.73 | 8.90 / -5.44 | -16.91 |
| Utilities | 4 | -0.11 | 41.43 | 41.60 | 0.18 | 0.95 / -0.59 | -1.38 |

The GPU process accounts for most of the difference in both pairs, even though its RSS was slightly lower. The process measurement alone cannot identify which allocation caused the increase. The Studio renderer used 9.80 MiB more JavaScript heap late in playback. Its physical footprint changed in opposite directions between pairs.

The archive includes 40 timestamped samples per profiled run, with counts and totals by process group. Studio identification used a unique match to the V8 main heap. In the second reference run only the first of the two heap readings matched. All four profiled runs kept the same workload processes. Starting the post-drain trace added the tracing service each time, so all four strict process comparisons are recorded as false. The power log recorded AC, low power mode off and nominal thermal state across 216 samples.

### GPU process samples

Both builds started with similar footprints. Between the samples near 12 and 15 seconds, the original GPU process’s physical footprint dropped by 162.16 and 165.00 MiB in the two runs. The port stayed near its starting level. The original briefly returned to that range around 102 seconds. The table shows Darwin physical footprint at each time in MiB. The last three columns use the Chrome memory dump after playback. Private covers the entire GPU process. Size and effective size cover only the allocator labeled `gpu`.

| Pair · build | 12 s | 15 s | 99 s | 102 s | 105 s | Private | GPU size | GPU effective |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 · original | 605.70 | 443.55 | 460.59 | 622.72 | 438.22 | 412.92 | 231.71 | 115.61 |
| 1 · port | 601.31 | 605.16 | 605.30 | 610.61 | 606.55 | 581.14 | 233.69 | 115.69 |
| 2 · original | 610.78 | 445.78 | 451.27 | 626.74 | 459.58 | 427.44 | 237.14 | 117.99 |
| 2 · port | 606.72 | 606.11 | 607.19 | 608.66 | 610.30 | 584.72 | 236.28 | 117.51 |

Chrome’s process measurements confirm the extra memory after playback. The reported effective size of the GPU allocator differed by less than 0.5 MiB in each pair. A more detailed measurement follows.

## Memory eligible for reclamation

We repeated the [64-module workload](workload.md) in full Chromium and kept the editor switches and live input. In each series the original ran first in pair 1 and the port ran first in pair 2. A separate observer sampled the physical footprint of the GPU process every 137 ms and checked the identity of that child before and after each run. It did not poll the JavaScript heap.

### While playing

In the [four 110-second runs](runs/memory-sample-a.json.gz), the original’s footprint fell by roughly 160 MiB several times in the first 18 seconds. In both original runs its footprint rose again near 101.5 seconds and fell around 103.2 seconds. Every port sample after 15 seconds stayed above 530 MiB. The table shows medians of the GPU process footprint in MiB. The final column counts consecutive samples whose footprints differed by more than 90 MiB in either direction.

| Pair and build | 0–12 s | 15–45 s | 80–110 s | Samples | Large changes |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 · original | 592.64 | 440.05 | 440.45 | 794 | 17 |
| 1 · port | 603.75 | 607.59 | 609.42 | 794 | 0 |
| 2 · port | 600.75 | 606.27 | 608.50 | 793 | 0 |
| 2 · original | 598.50 | 445.97 | 439.70 | 795 | 17 |

All four runs passed their audio checks. AC power was present for 98 of 100 observations. The last two recorded battery power during the final run. Low power mode was off and the thermal state stayed nominal. The largest sample interval was 198.1 ms. The two shorter series below each used one power source throughout.

### Which GPU counters changed

In the [AC series](runs/memory-counters-a.json.gz) and [battery series](runs/memory-counters-b.json.gz), we took a single Chromium memory dump after 34 seconds of playback and before exporting the scene. The observer kept counters from the identified GPU process. All eight dumps completed without reported data loss. Each power log has 40 samples with low power mode off and nominal thermal state. All eight runs passed, and both scene exports in every run matched the digest in the longer workload.

Each cell reads original / port in MiB. Footprint is the last Darwin measurement before the dump. The next four columns are [Chromium’s IOAccelerator counters](https://chromium.googlesource.com/chromium/src/+/HEAD/gpu/command_buffer/service/command_buffer_service.cc#170). Chromium counts volatile and empty regions as purgeable. The virtual total is the sum of purgeable and nonpurgeable regions. Resident pages overlap those regions. The final column reports nonpurgeable IOSurface memory separately.

| Power and pair | Footprint | Nonpurgeable | Purgeable | Resident | Virtual | IOSurface |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| AC 1 | 447.16 / 601.66 | 316.27 / 473.23 | 137.25 / 2.38 | 433.28 / 471.34 | 453.52 / 475.61 | 90.59 / 89.39 |
| AC 2 | 440.50 / 606.53 | 310.36 / 476.80 | 135.17 / 9.08 | 425.28 / 481.61 | 445.53 / 485.88 | 89.91 / 90.31 |
| Battery 1 | 442.67 / 605.99 | 316.34 / 478.66 | 136.69 / 0.33 | 432.77 / 474.72 | 453.03 / 478.98 | 90.16 / 89.88 |
| Battery 2 | 445.09 / 605.67 | 319.44 / 478.84 | 129.06 / 0.08 | 428.27 / 474.66 | 448.50 / 478.92 | 90.00 / 90.52 |

On the port, nonpurgeable IOAccelerator memory was 157–166 MiB higher and purgeable memory was 126–136 MiB lower. The increase in resident memory was smaller at 38–56 MiB. This accounts for the direction and scale of the footprint change. These measurements do not identify which rendering operation kept the allocations active or show unbounded growth. [Issue #198](https://github.com/sandwichfarm/wubl/issues/198) tracks that investigation.
