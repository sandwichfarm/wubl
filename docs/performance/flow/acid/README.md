# Acid across five Web configurations

[Performance overview](../README.md) · [Raw evidence and replay](../runs/) · [All scheduled trials](trials.csv) · [Matched rounds](pairs.csv)

The Acid job is marked **recorded**. The archive has 150 raw rows for 150 scheduled positions. 150 passed individual checks and 150 of those had a clean live window. The replay verified the complete audio series.

A is the original JavaScript engine with NAP-INC and its loopback. D and E use the retained standalone release with its iframe and compiled guests respectively. I and W use the corrected release with its iframe and compiled guests respectively. Both standalone releases use the Rust engine. Comparisons keep the assigned guest at every position.

**I against A.** All six pairs had clean playback at 5 of 5 counts. The secondary threshold requires at least 5% median gain and at least five favorable pairs.

| Workload | Instrument counts with six clean pairs and a numerical gain |
| --- | --- |
| Workbench batches | none |
| First render | 1 |
| Warm render | 1 |

These observations cover the Acid instrument, the Workbench driver, muted live playback and two in-memory renders. The application CPU, route, capacity and complete WAV decisions use the separate workloads in the overview.

## Coverage and exclusions

The raw receipt, order, metadata, summary, machine and exit checks passed. The Acid job ran from 2026-12-26T19:31:55.123Z to 2026-12-26T19:52:50.933Z.

Position outcomes include ok × 150. All 150 passed individual checks.

448 of 900 expected intervals lack qualified total CPU. Recorded reasons include clock or interval mismatch × 448, process CPU disagreement × 15, inclusive CPU disagreement × 13. Other resource limits include thread membership unavailable × 688, continuous memory unavailable × 674, page clock or renderer attribution unavailable × 674, membership changed × 330, Darwin editor clock unavailable × 2. A position or interval may have several reasons.

Missing values are blank in CSV and shown as — in tables. Failed, interrupted and unstarted positions remain in order. A checked row needs the scheduled guest and build, complete render and timing evidence, the expected graph, verified metering and PCM, and AC power. A dirty live row retains its measured failures. Its resource window is excluded from paired live comparisons. Eligibility additionally requires a verified aggregate. Each step retains its own denominator.

## Workbench timing

N counts instruments. Each row covers six scheduled trials. Times are medians across individually checked trials, in milliseconds. Tails are medians of the per-trial nearest ranks. Worst is the largest observed batch. Late counts every batch over the 10.67 ms audio block duration, using the exact 512/48 ms cutoff.

| N | Arm | Checked | Ready | Mean | p50 | p95 | p99 | Worst | Late |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | A | 6 | 19.50 | 0.101 | 0.100 | 0.200 | 0.300 | 0.400 | 0 |
| 1 | D | 6 | 17.90 | 0.118 | 0.100 | 0.200 | 0.300 | 0.400 | 0 |
| 1 | E | 6 | 47.25 | 0.079 | 0.100 | 0.200 | 0.200 | 0.500 | 0 |
| 1 | I | 6 | 18.55 | 0.103 | 0.100 | 0.200 | 0.300 | 0.400 | 0 |
| 1 | W | 6 | 49.70 | 0.071 | 0.100 | 0.200 | 0.200 | 0.900 | 0 |
| 4 | A | 6 | 39.65 | 0.272 | 0.300 | 0.400 | 0.700 | 0.800 | 0 |
| 4 | D | 6 | 28.65 | 0.315 | 0.300 | 0.500 | 0.800 | 2.100 | 0 |
| 4 | E | 6 | 57.80 | 0.128 | 0.100 | 0.200 | 0.400 | 2.200 | 0 |
| 4 | I | 6 | 28.90 | 0.274 | 0.300 | 0.400 | 0.700 | 0.900 | 0 |
| 4 | W | 6 | 62.55 | 0.102 | 0.100 | 0.200 | 0.400 | 1.300 | 0 |
| 8 | A | 6 | 45.25 | 0.489 | 0.500 | 0.600 | 1.200 | 1.500 | 0 |
| 8 | D | 6 | 41.25 | 0.569 | 0.500 | 0.700 | 1.500 | 2.200 | 0 |
| 8 | E | 6 | 61.05 | 0.225 | 0.200 | 0.400 | 0.850 | 3.100 | 0 |
| 8 | I | 6 | 44.20 | 0.486 | 0.500 | 0.600 | 1.400 | 1.700 | 0 |
| 8 | W | 6 | 66.00 | 0.157 | 0.100 | 0.300 | 0.400 | 1.700 | 0 |
| 16 | A | 6 | 59.40 | 0.924 | 0.900 | 1.100 | 2.600 | 3.900 | 0 |
| 16 | D | 6 | 63.10 | 1.091 | 1.100 | 1.400 | 2.800 | 3.800 | 0 |
| 16 | E | 6 | 67.45 | 0.433 | 0.400 | 0.700 | 1.550 | 5.800 | 0 |
| 16 | I | 6 | 70.05 | 0.927 | 0.900 | 1.150 | 2.650 | 2.900 | 0 |
| 16 | W | 6 | 75.10 | 0.294 | 0.300 | 0.400 | 0.900 | 1.300 | 0 |
| 32 | A | 6 | 104.50 | 1.836 | 1.800 | 2.100 | 5.000 | 7.600 | 0 |
| 32 | D | 6 | 116.10 | 2.247 | 2.200 | 2.950 | 5.800 | 6.300 | 0 |
| 32 | E | 6 | 83.15 | 0.879 | 0.800 | 1.300 | 4.600 | 6.500 | 0 |
| 32 | I | 6 | 123.15 | 1.879 | 1.900 | 2.300 | 5.100 | 5.800 | 0 |
| 32 | W | 6 | 93.90 | 0.565 | 0.500 | 0.800 | 1.300 | 2.200 | 0 |

Each observation starts in a fresh Chromium process and profile at 48 kHz stereo Float32. Ready measures concurrent Workbench driver creation through the first reset. A 64-block warmup and second reset precede 375 timed rounds. Each round waits for every instrument to return a decoded 512-frame block. An observed maximum does not bound future execution.

## Studio playback and in-memory rendering

Clean gives the number of clean live observations among checked trials. XRUN is the sum of starved rings and Min blocks is the lowest per-instrument completion count. First and warm show median in-memory render times in milliseconds and throughputs in stereo frames per second. The [group summaries](groups.csv) retain live duration and frame counts, block rates and rendering speeds.

| N | Arm | Clean | XRUN | Min blocks | First ms | Warm ms | First frames/s | Warm frames/s | Warm × |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | A | 6/6 | 0 | 376 | 68.20 | 60.50 | 2815855 | 3174256 | 66.13 |
| 1 | D | 6/6 | 0 | 376 | 71.85 | 64.15 | 2672235 | 2992987 | 62.35 |
| 1 | E | 6/6 | 0 | 376 | 64.55 | 65.55 | 2974583 | 2929104 | 61.02 |
| 1 | I | 6/6 | 0 | 376 | 35.25 | 22.65 | 5447082 | 8483808 | 176.75 |
| 1 | W | 6/6 | 0 | 376 | 24.00 | 14.60 | 8001250 | 13156240 | 274.09 |
| 4 | A | 6/6 | 0 | 376 | 100.60 | 84.50 | 1908551 | 2272202 | 47.34 |
| 4 | D | 6/6 | 0 | 376 | 118.75 | 92.60 | 1616842 | 2073434 | 43.20 |
| 4 | E | 6/6 | 0 | 375 | 97.20 | 73.20 | 1975311 | 2622951 | 54.64 |
| 4 | I | 6/6 | 0 | 376 | 103.50 | 81.80 | 1855282 | 2347192 | 48.90 |
| 4 | W | 6/6 | 0 | 376 | 46.15 | 25.85 | 4177416 | 7427494 | 154.74 |
| 8 | A | 6/6 | 0 | 376 | 179.70 | 162.85 | 1068449 | 1178999 | 24.56 |
| 8 | D | 6/6 | 0 | 375 | 206.65 | 183.80 | 929127 | 1044616 | 21.76 |
| 8 | E | 6/6 | 0 | 375 | 121.80 | 95.20 | 1576356 | 2016809 | 42.02 |
| 8 | I | 6/6 | 0 | 376 | 183.75 | 161.70 | 1045004 | 1187413 | 24.74 |
| 8 | W | 6/6 | 0 | 376 | 72.35 | 51.60 | 2654224 | 3721056 | 77.52 |
| 16 | A | 6/6 | 0 | 376 | 341.50 | 322.25 | 562227 | 595833 | 12.41 |
| 16 | D | 6/6 | 0 | 375 | 388.85 | 374.20 | 493764 | 513095 | 10.69 |
| 16 | E | 6/6 | 0 | 375 | 197.60 | 168.75 | 971661 | 1137778 | 23.70 |
| 16 | I | 6/6 | 0 | 375 | 355.95 | 327.10 | 539402 | 586986 | 12.23 |
| 16 | W | 6/6 | 0 | 375 | 121.25 | 102.35 | 1583512 | 1875920 | 39.08 |
| 32 | A | 6/6 | 0 | 376 | 685.15 | 660.80 | 280231 | 290557 | 6.05 |
| 32 | D | 6/6 | 0 | 375 | 852.90 | 776.35 | 225114 | 247313 | 5.15 |
| 32 | E | 6/6 | 0 | 375 | 370.60 | 338.10 | 518133 | 567916 | 11.83 |
| 32 | I | 6/6 | 0 | 375 | 754.65 | 682.45 | 254430 | 281341 | 5.86 |
| 32 | W | 6/6 | 0 | 375 | 232.20 | 215.30 | 826886 | 891786 | 18.58 |

The live scene uses transposed one-bar patterns at 120 BPM with the 40 ms lock. A warmup of at least two seconds precedes at least four seconds between complete meter reports. Clean requires no masking, XRUN, health event or routing fault, exactly 2,432 frames of lead (40 ms plus one guest block) and at least 375 blocks per instrument. A starved ring in a 128-frame quantum counts as one XRUN. Timing at the hardware output is unavailable.

Each in-memory Studio render returns 192,000 stereo frames. The second render was preselected as warm. The driver checks finite, non-silent, unskipped, sample-identical output after both timers stop. Warm × divides four seconds of output by the warm render time. WAV encoding is outside these timers.

## Matched throughput and tails

The first letter is the reference and the second is the comparison. AI compares corrected iframe against INC. DI compares corrected iframe against the retained iframe. EW compares compiled releases. The other pairs keep each reference visible. Each observation matches the same count and round. Three selected orders alternate with their exact reversals.

Gain is 100 × (reference time / comparison time − 1) for equal work. Each cell gives the median paired gain in percent and positive directions over observed pairs. A ✓ marks the numerical threshold alone, requiring six verified pairs, at least 5% paired median gain and at least five favorable directions. Clean shows pairs where both meter windows were clean. An unclean pair set cannot support a clean-playback gain. Time deltas subtract the reference, so positive latency deltas are slower.

| N | Pair | Clean | Batch gain % | First gain % | Warm gain % | Ready Δ ms | p99 Δ ms | Worst Δ ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | AI | 6/6 | -2.7 (1/6) | +89.3 (6/6) ✓ | +165.1 (6/6) ✓ | -1.55 | +0.000 | +0.050 |
| 1 | AD | 6/6 | -14.0 (0/6) | -4.0 (0/6) | -3.3 (0/6) | -2.05 | +0.000 | +0.050 |
| 1 | DI | 6/6 | +13.6 (6/6) ✓ | +101.2 (6/6) ✓ | +188.6 (6/6) ✓ | +0.50 | -0.000 | +0.050 |
| 1 | DE | 6/6 | +49.7 (6/6) ✓ | +12.3 (5/6) ✓ | -1.0 (2/6) | +28.90 | -0.100 | -0.000 |
| 1 | EW | 6/6 | +11.8 (6/6) ✓ | +169.8 (6/6) ✓ | +347.3 (6/6) ✓ | +2.65 | 0.000 | +0.450 |
| 1 | IW | 6/6 | +47.7 (6/6) ✓ | +47.3 (6/6) ✓ | +59.1 (6/6) ✓ | +31.55 | -0.100 | +0.400 |
| 1 | AW | 6/6 | +43.0 (6/6) ✓ | +184.3 (6/6) ✓ | +316.8 (6/6) ✓ | +30.10 | 0.000 | +0.500 |
| 4 | AI | 6/6 | -0.8 (1/6) | -1.3 (1/6) | +3.6 (4/6) | -10.95 | +0.000 | +0.100 |
| 4 | AD | 6/6 | -13.7 (0/6) | -13.0 (0/6) | -8.4 (0/6) | -11.20 | +0.100 | +0.850 |
| 4 | DI | 6/6 | +15.2 (6/6) ✓ | +13.5 (6/6) ✓ | +13.0 (6/6) ✓ | +0.70 | -0.150 | -0.750 |
| 4 | DE | 6/6 | +145.0 (6/6) ✓ | +22.8 (6/6) ✓ | +26.6 (6/6) ✓ | +28.45 | -0.400 | +0.100 |
| 4 | EW | 6/6 | +24.9 (6/6) ✓ | +110.6 (6/6) ✓ | +182.7 (6/6) ✓ | +4.45 | -0.000 | -0.850 |
| 4 | IW | 6/6 | +169.1 (6/6) ✓ | +122.7 (6/6) ✓ | +216.9 (6/6) ✓ | +34.55 | -0.300 | 0.000 |
| 4 | AW | 6/6 | +166.6 (6/6) ✓ | +114.9 (6/6) ✓ | +222.7 (6/6) ✓ | +23.05 | -0.300 | +0.100 |
| 8 | AI | 6/6 | +0.4 (4/6) | -2.1 (2/6) | +0.3 (4/6) | -1.05 | +0.200 | +0.150 |
| 8 | AD | 6/6 | -14.3 (0/6) | -13.7 (0/6) | -11.6 (0/6) | -4.65 | +0.300 | +0.600 |
| 8 | DI | 6/6 | +17.2 (6/6) ✓ | +13.3 (6/6) ✓ | +13.6 (6/6) ✓ | +4.25 | -0.150 | -0.450 |
| 8 | DE | 6/6 | +153.5 (6/6) ✓ | +67.4 (6/6) ✓ | +95.7 (6/6) ✓ | +19.95 | -0.700 | +0.500 |
| 8 | EW | 6/6 | +43.9 (6/6) ✓ | +72.6 (6/6) ✓ | +81.1 (6/6) ✓ | +5.60 | -0.450 | -1.150 |
| 8 | IW | 6/6 | +209.8 (6/6) ✓ | +154.5 (6/6) ✓ | +210.9 (6/6) ✓ | +21.05 | -0.950 | -0.150 |
| 8 | AW | 6/6 | +211.2 (6/6) ✓ | +148.8 (6/6) ✓ | +212.5 (6/6) ✓ | +19.85 | -0.800 | -0.000 |
| 16 | AI | 6/6 | -0.3 (2/6) | -4.2 (1/6) | -2.0 (0/6) | +10.30 | +0.050 | -0.450 |
| 16 | AD | 6/6 | -15.6 (0/6) | -12.2 (0/6) | -14.0 (0/6) | +5.20 | +0.200 | +0.300 |
| 16 | DI | 6/6 | +17.8 (6/6) ✓ | +9.1 (6/6) ✓ | +14.4 (6/6) ✓ | +6.25 | -0.100 | -0.800 |
| 16 | DE | 6/6 | +152.4 (6/6) ✓ | +97.9 (6/6) ✓ | +121.7 (6/6) ✓ | +4.75 | -1.300 | +1.050 |
| 16 | EW | 6/6 | +46.8 (6/6) ✓ | +62.8 (6/6) ✓ | +65.5 (6/6) ✓ | +6.25 | -0.650 | -3.400 |
| 16 | IW | 6/6 | +215.2 (6/6) ✓ | +193.7 (6/6) ✓ | +219.5 (6/6) ✓ | +6.05 | -1.750 | -1.600 |
| 16 | AW | 6/6 | +214.0 (6/6) ✓ | +179.8 (6/6) ✓ | +212.8 (6/6) ✓ | +15.95 | -1.700 | -2.050 |
| 32 | AI | 6/6 | -2.5 (0/6) | -8.5 (0/6) | -3.2 (0/6) | +18.65 | +0.050 | -0.350 |
| 32 | AD | 6/6 | -18.5 (0/6) | -19.4 (0/6) | -15.0 (0/6) | +11.90 | +0.800 | +0.200 |
| 32 | DI | 6/6 | +19.8 (6/6) ✓ | +12.7 (6/6) ✓ | +13.7 (6/6) ✓ | +6.70 | -0.750 | -0.650 |
| 32 | DE | 6/6 | +158.6 (6/6) ✓ | +130.8 (6/6) ✓ | +131.9 (6/6) ✓ | -33.60 | -1.250 | -0.450 |
| 32 | EW | 6/6 | +55.2 (6/6) ✓ | +60.7 (6/6) ✓ | +55.7 (6/6) ✓ | +10.05 | -3.250 | -3.950 |
| 32 | IW | 6/6 | +233.9 (6/6) ✓ | +224.0 (6/6) ✓ | +217.2 (6/6) ✓ | -28.65 | -3.850 | -3.700 |
| 32 | AW | 6/6 | +225.6 (6/6) ✓ | +195.2 (6/6) ✓ | +206.5 (6/6) ✓ | -9.35 | -3.650 | -4.150 |

[All paired summaries](contrasts.csv) include minima, maxima and favorable counts. [All 210 pair positions](pairs.csv) include the two source IDs, ordering, signed changes and clock precision. Differences up to the coarser clock step are unresolved for latency direction. A change in the worst observation is computed within a pair before taking the median. In the trial ledger, liveMs measures the meter interval and liveProcessMs measures the wider process bracket.

## Process-tree observations

Cells give medians. Parentheses after a value show the qualified denominator when below six. Cold starts at the attached-page launch marker and ends after Starter is cleared. Mount spans ready to admission **including the Workbench batch**. It overlaps batch and cannot isolate device startup. Batch CPU includes setup, warmup, checks and teardown. First and warm CPU cover separate render intervals.

Live resource windows include warmup. CPU % is process-tree CPU divided by elapsed wall time, with 100% equal to one busy core. Strict % requires unchanged membership. Main is editor main-thread CPU in ms per wall second. Footprint and RSS are simultaneous tree sums in MiB, with time-weighted means and median trial peaks. The live summary columns require a clean meter window. The trial ledger retains qualified process measurements alongside dirty playback flags. Observed durations can differ, so treat absolute CPU totals as descriptive and compare the wall-time rates separately. These wider intervals have no delivered-audio-second denominator.

| N | Arm | Cold ms | Mount ms | Batch CPU ms | Live / strict % | Main ms/s | Footprint / peak | RSS / peak | First / warm CPU ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | A | 802.7 | — | — | 26.0 / 26.0 | 88.3 | 858.6 / 868.0 | 1210.2 / 1214.9 | — |
| 1 | D | 807.0 | — | — | 26.9 / 26.9 | 91.5 | 866.3 / 889.4 | 1252.8 / 1261.9 | — |
| 1 | E | 803.6 | — | — | 25.3 / 25.3 | 86.2 | 854.9 / 911.0 | 1151.5 / 1159.3 | — |
| 1 | I | 819.6 | — | — | 25.1 / 25.1 | 86.3 | 865.7 / 885.4 | 1163.5 / 1169.8 | — |
| 1 | W | 814.2 | — | — | 26.3 / 26.3 | 89.0 | 844.5 / 919.2 | 1059.1 / 1065.7 | — |
| 4 | A | 804.1 | — | — | 34.1 / 34.1 | 114.7 | 923.6 / 947.8 | 1257.8 / 1274.3 | — |
| 4 | D | 805.5 | — | — | 36.9 / 36.9 | 117.0 | 932.4 / 954.9 | 1318.6 / 1341.8 | — |
| 4 | E | 803.5 | — | — | 35.4 / 35.4 | 117.4 | 922.0 / 942.4 | 1205.8 / 1227.8 | — |
| 4 | I | 816.5 | — | — | 35.0 / 35.0 | 111.7 | 912.4 / 926.5 | 1213.1 / 1229.4 | — |
| 4 | W | 819.9 | — | — | 32.5 / 32.5 | 103.5 | 890.6 / 953.7 | 1099.8 / 1111.1 | — |
| 8 | A | 807.5 | 355.1 (3) | 684.7 (3) | 41.7 / 41.7 | 134.3 | 955.5 / 1019.6 | 1316.5 / 1332.5 | — |
| 8 | D | 804.3 | — | 797.6 (1) | 42.9 / 42.9 | 123.7 | 1010.3 / 1038.1 | 1390.6 / 1434.9 | — |
| 8 | E | 803.9 | 272.1 (1) | — | 44.6 / 44.6 | 139.6 | 985.3 / 1029.4 | 1287.0 / 1327.1 | — |
| 8 | I | 816.5 | — | — | 41.0 / 41.0 | 119.0 | 953.5 / 979.5 | 1266.5 / 1284.4 | — |
| 8 | W | 824.2 | — | — | 42.7 / 42.7 | 126.9 | 933.1 / 958.7 | 1147.2 / 1157.8 | — |
| 16 | A | 798.1 | 591.6 (3) | 1309.5 | 50.3 / 50.3 | 146.4 | 1083.6 / 1135.8 | 1409.9 / 1434.1 | 688.0 (1) / 647.0 |
| 16 | D | 801.0 | 691.3 | 1494.5 | 53.8 / 53.8 | 136.8 | 1123.2 / 1177.9 | 1528.4 / 1582.9 | 873.9 (3) / 738.2 |
| 16 | E | 807.8 | 484.2 (4) | — | 58.8 / 58.8 | 172.6 | 1110.6 / 1154.8 | 1408.3 / 1425.1 | — |
| 16 | I | 828.0 | 623.8 | 1246.9 | 49.1 / 49.1 | 121.7 | 1066.6 / 1095.4 | 1377.5 / 1407.5 | 696.3 (1) / 580.0 |
| 16 | W | 812.5 | — | — | 59.0 / 59.0 | 158.9 | 1029.0 / 1071.8 | 1248.2 / 1270.8 | — |
| 32 | A | 808.7 | 1121.8 | 2480.1 | 64.8 / 64.8 | 188.5 | 1227.4 / 1316.3 | 1589.3 / 1615.2 | 1417.3 / 1316.7 |
| 32 | D | 808.3 | 1331.5 | 2957.2 | 72.0 / 72.0 | 180.4 | 1248.5 / 1309.8 | 1695.4 / 1751.4 | 1757.1 / 1608.7 |
| 32 | E | 816.1 | 867.2 | — | 85.0 / 85.0 | 220.8 | 1324.3 / 1439.1 | 1640.7 / 1731.3 | — / 1215.0 (3) |
| 32 | I | 824.5 | 1184.4 | 2415.3 | 62.9 / 62.9 | 149.5 | 1154.9 / 1191.9 | 1551.6 / 1602.3 | 1419.9 / 1203.7 |
| 32 | W | 816.1 | 533.4 (3) | — | 83.8 / 83.8 | 198.4 | 1163.7 / 1210.4 | 1413.4 / 1449.6 | — |

### Matched live differences

Median comparison minus reference for each jointly qualified metric. CPU differences below are percentage points. The strict and lifecycle-reconciled estimates remain separate. Memory peaks are differences of simultaneous tree peaks within a matched pair.

| N | Pair | CPU pp | Strict pp | Main ms/s | Footprint MiB | Peak footprint | RSS MiB | Peak RSS |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | AI | -1.2 | -1.2 | -3.3 | +6.2 | +17.4 | -45.3 | -44.2 |
| 1 | DI | -1.7 | -1.7 | -3.9 | -0.5 | -3.9 | -87.2 | -89.8 |
| 1 | EW | +1.0 | +1.0 | +4.0 | -5.4 | +3.7 | -92.3 | -93.5 |
| 4 | AI | -0.2 | -0.2 | -7.1 | -12.5 | -20.4 | -46.5 | -47.0 |
| 4 | DI | -1.5 | -1.5 | -4.2 | -24.3 | -28.1 | -105.1 | -111.9 |
| 4 | EW | -2.4 | -2.4 | -10.7 | -36.0 | +8.8 | -107.8 | -115.3 |
| 8 | AI | -1.1 | -1.1 | -18.0 | -7.1 | -39.2 | -46.3 | -44.2 |
| 8 | DI | -2.8 | -2.8 | -5.4 | -53.2 | -56.9 | -123.5 | -149.2 |
| 8 | EW | -1.9 | -1.9 | -10.7 | -54.6 | -71.4 | -142.8 | -173.2 |
| 16 | AI | -1.2 | -1.2 | -24.8 | -17.0 | -39.2 | -31.1 | -25.9 |
| 16 | DI | -4.4 | -4.4 | -14.4 | -58.6 | -81.8 | -151.7 | -175.8 |
| 16 | EW | -0.6 | -0.6 | -13.8 | -73.4 | -79.5 | -161.1 | -154.6 |
| 32 | AI | -1.5 | -1.5 | -37.4 | -74.5 | -127.5 | -38.6 | -13.3 |
| 32 | DI | -9.4 | -9.4 | -30.5 | -95.1 | -116.1 | -144.4 | -148.4 |
| 32 | EW | -1.1 | -1.1 | -22.9 | -162.3 | -230.1 | -228.7 | -283.1 |

[All 900 resource windows](windows.csv) retain timing, terminal replay exclusions, reconciled totals, strict clocks, observer cost, skew and sampling gaps. [Per-role observations](roles.csv) separate renderer, browser, GPU, workers and other services. Roles and threads overlap their parent totals. Never add them together. [Resource group medians](resource-groups.csv), [all 1,260 matched intervals](resource-pairs.csv) and [all paired summaries](resource-contrasts.csv) include the six phases and all seven contrasts. Audio eligibility describes the matched workload. Each resource column has its own qualified N in the summaries. ChangePct columns give 100 × (comparison / reference − 1) for positive references.

Total CPU requires lifecycle reconciliation. Strict roles, main attribution and continuous memory need their own coverage. Every CPU or memory estimate requires a valid process replay and terminal receipt. Missing role clocks, vanished processes, disqualified time brackets and missing memory are left blank. Whole-machine busy percentages and observer costs are context only.

## PCM, artifacts and reproducibility

Workbench preflight compares 384,000 samples independently of timed rounds. A uses two instances of the original INC document. Each FLOW build compares its own iframe and compiled Acid. The #196 Workbench SHA-256 is 8a8dfebfe9f5877f8a774822e124d5163a59cd699b495781c1c5578d6099b86e. Timed Workbench rounds validate reply shape. The Studio mix has its own count-specific hashes.

| Arm | Transport | Projection | Revision | Web build | Guest | Bytes | Gzip | Clock ms | Preflight |
| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| A | NAP-INC | iframe | 7023da451376 | a0aa74c3b6be | b1c8d812925a | 17390 | 7615 | 0.10000 | exact |
| D | FLOW | iframe | 622bcff337c4 | 15da05f41442 | 0e4a892b06d3 | 32345 | 12477 | 0.10000 | exact |
| E | FLOW | wasm | 622bcff337c4 | 15da05f41442 | d8120d56a190 | 121880 | 48039 | 0.10000 | exact |
| I | FLOW | iframe | acd831bfd5ab | 3871bac0c6d6 | 2e57a142562d | 35145 | 13393 | 0.10000 | exact |
| W | FLOW | wasm | acd831bfd5ab | 3871bac0c6d6 | b87c10ec4c92 | 123473 | 49256 | 0.10000 | exact |

Mix cells show exact matches over present valid SHA-256 receipts, out of six scheduled positions per arm and count. Raw digest agreement alone cannot qualify an incomplete trial.

| N | A | D | E | I | W | Studio Float32 SHA-256 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 7906ecd10e994fbe589f8f7267073f868804a2f04ab417cc7e135d334125f9a7 |
| 4 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 663da2774a5104e24cce653b95a978e29e86d585519ef036d3c60c7bc4866c0d |
| 8 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 5520ca21179532c19d6714d158b12a75298dd1ac053770d398f4634b7a789ada |
| 16 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 779a8d29b11abd5b0cf542664f418462e4484b39383f2b6102621d789c11335b |
| 32 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | ef1f04ed09c4657f69ef272b187a56bbcc063d871ad4af2bdff5e2671dce2c41 |

[Build and preflight evidence](builds.csv) contains full digests, raw guest bytes, gzip level 9 sizes, clock steps, versions and PCM errors. The recorded host was darwin, 24.6.0, arm64, Apple M4 Max, 16 logical CPUs, 48.0 GiB RAM, Chromium 159.0.8154.6, Node v26.14.0, Playwright 1.65.1. Per-trial power, thermal warnings, load and system activity remain in [the trial ledger](trials.csv).

### Historical references

The [#177 comparison](https://github.com/sandwichfarm/wubl/blob/b77c1c45f827f990c494a2d0ea09f4d902c6d54f/docs/bench-wasm.md) used INC for both guests. At 32 tracks its Web and Wasm guests had median ready times of 93.50 and 232.75 ms and in-memory render times of 878.50 and 393.90 ms respectively. The earlier integrations and placements differed from the current candidates.

The [earlier two-arm Acid harness](https://github.com/sandwichfarm/wubl/tree/622bcff337c4a3961cfdd46c9473301751502d6d/tests/bench/acid-flow) shared a single browser process across 60 trials. That historical iframe and Wasm series supplies the five frozen Studio mix digests. Both timing histories remain separate from the current measurements, which reuse the #177 scores and start a fresh process for every observation.

### Replay identifiers

Use the [run archive](../runs/) to recover the full raw rounds, process captures and journal. Trial line numbers index acid/raw.jsonl from one. Pair indexes start at zero and displayed rounds start at one.

- Score digest 4480cc8f5d3905b4aedebe6375061a6f9a311bf7d11e19dea5bb21c04a6997fa

- Schedule digest eab9b2dcdca50bdf404fbdf54f0d243f074a8ac9ccbd88cc88bb98fa80a708e5

- Harness digest 0f600621e5512c82760a80ff03ceb26a13b3eaaeab172ecf935168644748b24c

- Configuration digest 7461d78176aa9af26d7885d35887decd386d14edefda8788759d8732cc5c9ca7

- Acid raw digest 010e4e990c33f8254d9dd1f1cbd59ce452ee284b9abd44be9efab2c38e1d8b16
