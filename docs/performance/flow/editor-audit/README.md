# Independent W8 editor audit

**The 24-second editing phase used less application CPU in all six A/I pairs.** Every steady interval delivered all expected frames. Web main-thread CPU fell while average physical footprint grew. Startup reliability remains unverified, live PCM differed, and every editor session exceeded the 8 ms JavaScript budget on its first switch. The five-minute trials cannot establish equal delivered work. Neither host passes the full editing gates.

A is original JavaScript INC `7023da45137667b2fc06129a4b33eb51a95f6f21`. I is Rust with corrected standalone FLOW iframes `acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4`. These are whole builds. The comparison cannot assign the difference to the protocol alone. No processing workers or WASM replacements ran in the verified A/I editor graphs. Web used muted Chromium 159.0.8154.6 and desktop used Electron 45.7.0 / Chromium 156.0.8078.129 with the paced native driver. Neither measured physical acoustic output.

## 24 seconds of immediate editing

The editor changed view every 250 ms, for 96 transitions per run. Each launch used the 64-module scene, adaptive policy and 48 kHz stereo. Sampled horizons stayed at 40 ms. All 12 A/I jobs were recorded, steady-clean and counter-masked during startup. The independent graph observations were clean from Play. The original application counters remain unverifiable from Play.

Values are medians across the same three rounds per host. Percent is the median of `100 × (I/A − 1)` computed within each pair. A ratio of displayed medians can differ. The ranges cover observed pairs, with no claim of statistical significance.

| 24 s steady window | A | I | Paired change | Range |
|---|---:|---:|---:|---:|
| Web total CPU ms per delivered second | 990.16 | 924.24 | −6.37% | −6.74 to −5.74% |
| Desktop total CPU ms per delivered second | 1,245.85 | 1,184.55 | −4.92% | −5.59 to −4.40% |
| Web page main CPU ms per delivered second | 334.55 | 268.28 | −19.58% | −19.96 to −19.05% |
| Web time-mean physical footprint MiB | 1,282.98 | 1,399.70 | +9.16% | +9.10 to +9.95% |
| Web peak physical footprint MiB | 1,458.14 | 1,459.25 | +0.53% | −2.93 to +0.71% |
| Web time-mean RSS MiB | 1,619.01 | 1,568.67 | −3.11% | −3.53 to −2.63% |
| Web peak RSS MiB | 1,646.61 | 1,606.95 | −3.49% | −4.39 to −1.51% |

Desktop had a process exit in each interval. Reconciled cumulative CPU qualified. Strict tree CPU, page main and continuous memory did not. Web mean GPU-process physical footprint rose from 519.0 to 609.3 MiB and combined renderer footprint from 640.2 to 660.6 MiB. The process attribution alone cannot explain the cause. RSS can include shared pages multiple times.

| Round | Web jobs A/I | Web frames A/I | CPU change | Desktop jobs A/I | Desktop frames A/I | CPU change |
|---|---|---|---:|---|---|---:|
| 1 | 336 / 334 | 1,152,256 / 1,152,256 | −6.37% | 329 / 331 | 1,152,256 / 1,152,128 | −4.40% |
| 2 | 357 / 359 | 1,152,256 / 1,152,256 | −5.74% | 356 / 354 | 1,152,384 / 1,152,256 | −5.59% |
| 3 | 411 / 412 | 1,152,256 / 1,152,256 | −6.74% | 414 / 413 | 1,152,256 / 1,152,384 | −4.92% |

**Denominator.** The added diagnostic divides process `steady` CPU milliseconds by accepted stereo frames / 48,000 between `steady-start` and `steady-end`. Each of 2,251–2,252 overlapping 512-frame plans had 64 successful device stage masks, all 38 routes submitted and admitted, and all 38 lanes present in every 128-frame mixer quantum. There were no missing, partial, silent or clipped steady quanta. Boundary blocks contribute only their overlap. Web uses recorded mixer cursor cuts. Desktop uses the first callback at or after each page marker. Stereo channels, stages, lanes and queued lookahead never multiply the denominator.

The registered `cpuPerAudioSec` remains empty for editing. Its standard CPU comparison uses `full` from Play through steady end, 25.838–25.845 seconds including startup. On that wall basis the paired CPU changes were Web −6.40%, desktop −4.68%, and Web main −19.72%. Using just the 24-second steady wall interval gave −6.37%, −4.91%, and −19.58% respectively. Dividing full CPU by steady frames would combine different cuts.

| Immediate timing, ms | Web A → I | Desktop A → I |
|---|---:|---:|
| Graph dispatch to commit p50 | 4.0 → 4.0 | 4.0 → 4.1 |
| p95 | 6.5 → 6.3 | 7.4 → 6.1 |
| p99 | 10.3 → 9.3 | 13.2 → 11.4 |
| Median of run maxima | 17.7 → 20.9 | 23.5 → 17.9 |
| Worst observed across all three runs | 27.5 → 21.0 | 35.4 → 20.1 |
| Initial observation to all devices streaming | 1,036.4 → 960.6 | 1,045.1 → 955.1 |
| Play to first accepted result | 4.8 → 8.8 | 5.5 → 6.6 |
| Play to first nonzero mixer output | 55.9 → 59.9 | 47.57 → 50.42 |
| UI JS p95 | 6.3 → 5.9 | 4.9 → 5.0 |
| Two animation-frame callbacks p95 | 33.1 → 27.1 | 17.5 → 16.3 |

Dispatch p99 fell in all six pairs. Web per-run maximum worsened in two of three. Headroom p01 rose from 1,792 to 2,048 frames on Web and 1,280 to 1,408 on desktop. Initial readiness includes programmatic project growth and reused modules. Animation-frame callbacks are a proxy for display opportunity. All 24 A/I short and long jobs retained every planned switch, with precisely one JS overrun per job at slot 0, including the three failed Web A sessions. No measured presentation timestamps are available.

First offline render throughput fell in all six short pairs, by a median 3.27% on Web and 1.32% on desktop. Second throughput changed −0.15% and −2.52%. Throughput uses 839,225 frames divided by product time, excluding later validation. Both exports in each of 21 available A/I sessions had the expected PCM16 digest `5038f6d367b14369b6f5460e0e7f55c08d79c3495fe1ab360e7b446759c0b7d8` and WAV digest `28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772`. Three long Web A sessions never reached export. Only the measured WAV digests and metadata are available for this audit.

## Five-minute editing and the T+15 cut

These are **scheduled-round wall-time diagnostics** including failed jobs. All sessions ran 1,200 transitions. The 300-second cut starts at steady start, after Play and startup. The 285-second sensitivity cut starts at `settled` 15 seconds later. There is no separate delivery cursor at T+15. No five-minute matched set qualifies for CPU per delivered second.

| Window | Host | Metric | Pairs | A → I | Paired change |
|---|---|---|---:|---:|---:|
| 300 s | Web | Total ms / wall s | 3 | 985.52 → 899.43 | −8.47% |
| 300 s | Web | Main ms / wall s | 3 | 332.32 → 262.77 | −20.83% |
| 300 s | Web | Mean physical MiB | 3 | 1,243.61 → 1,415.24 | +13.78% |
| 300 s | Web | Mean RSS MiB | 3 | 1,710.28 → 1,664.56 | −2.58% |
| 300 s | Desktop | Total ms / wall s | 2 | 1,237.93 → 1,167.38 | −5.70% |
| 285 s | Web | Total / main ms per wall s | 3 | 984.93 → 898.35 / 332.06 → 262.64 | −8.55% / −20.85% |
| 285 s | Desktop | Total / main ms per wall s | 3 | 1,240.08 → 1,165.39 / 350.29 → 281.97 | −6.02% / −19.50% |
| 285 s | Desktop | Mean physical / RSS MiB | 3 | 1,323.19 → 1,352.56 / 1,349.24 → 1,362.40 | +2.70% / +1.19% |

* Web A jobs 323, 378 and 408 each recorded two worklet discontinuities. The official comparison has zero matched pairs. All three I sessions recorded, with `clock-unverified` in I1. Raw page replies and independently reconciled process counters survive. The missing A mixer evidence prevents checking actual delivery.
* All six desktop sessions failed playback and had incomplete graph coverage. XRUN increments were A 532/3/304 and I 192/152/424. Skipped blocks were A 6/0/4 and I 4/4/0. A2, A3 and I3 also flagged clock uncertainty. The report retains three failed comparison pairs. All six full windows lose strict membership. A3 job 401 additionally had an incomplete process sample and tree counter regression, excluding round 3 from 300-second total CPU. All six T+15 windows qualified for strict resources.
* The page probe times only scheduled plans receiving every reply. Web p50/p95/p99/median maximum were A 4.2/6.7/11.3/26.6 vs I 4.1/5.8/9.3/20.2 ms. Desktop was A 4.2/7.6/13.9/31.4 vs I 4.2/6.3/11.0/27.9 ms. Desktop absolute worst increased 32.1 → 42.7 ms. Unscheduled work cannot appear in these distributions. Adaptive horizons ranged 30–40 ms Web and 30–50 ms desktop.

## Interpreting live startup PCM

All six immediate A/I pairs and all three settled desktop pairs have different 96,000-frame live master hashes. The corresponding offline exports turn off track 5’s live sidechain, select scene 1 and set master to −18 dB. The registered edit parity comparison uses export PCM. The live `pcm.matched` checks captured signal integrity and contributions for this dynamic fixture.

The source trace is in `tests/bench/sweep/workload-scene.mjs` lines 3–47, 76–94 and 143–168, `workload.mjs` lines 91–130, `apps/desktop/audio/src/main.rs` near `SIMULATED_OPEN`, and `tests/bench/standalone/capacity-{graph,sink,signal}.mjs`. The timeline is sought to tick zero, with six scenes twice, 296 regions and 307,200 ticks. Both vocoders receive notes at tick zero. Lane 4 uses track 0 and lane 5 uses live input. Requested, scheduled, first graph and first consumed frame agree within each launch. Comparison aligns on that frame, never the absolute mixer origin. Device roster, all 305 note-event counts over 188 overlapping plans, stage receipts, master gain and all 38 delivered lanes agree across pairs. No missing or silent master frame is visible in those startup records.

On desktop, the paced source opens 1.5 s after arm and begins a 440 Hz, amplitude 0.5 sine. Immediate Play follows setup by about 1.08 s for A and 1.00 s for I. Only lane 5 changed activity. Its first signal was at quantum A 180/176/176 vs I 204/208/204, or 480/469/469 vs 544/555/544 ms. The earliest differing master peak in every pair coincides with the earlier lane-5 onset. Grouping by relative onset across all 12 immediate desktop launches gives one digest per onset. Repeated groups are q176 A2,A3,C2,C3, q204 I1,I3,D2 and q208 I2,D1,D3. C1 and A1 are singletons. D1 failed later and is retained solely for startup diagnostics. This pattern strongly implicates live source timing.

Web starts a free-running oscillator before project growth. Settled desktop also reaches Play after input opens. Lane 5 is active immediately in both cases. The first different peak occurs at q22 (58.67 ms) in every observable A/I pair in those groups. The preceding peaks exceed 0.99999, so peak equality cannot prove sample equality. The capture probe starts after 1.8 s of playback. Neither the source phase nor full sample arrays for those earlier blocks were archived. The live source alignment hypothesis remains unresolved there. These traces show no wrong graph or missing mixer quantum. A future isolation check should capture input indices and phase at Play or inject a frame-indexed source alongside the original asynchronous fixture.

## Live issue checks

[Queue evidence](fifo.csv) corroborates the first desktop sessions. `captureFlow.discontinuities` measures the sequence of requested `take(t0)` frames. It does not measure capture arrivals. Each first round had one such break. The graph independently shows I missing four plans beginning at frame 3,683,328 and resuming at steady +71.9758 s. A missed six beginning at 10,091,008 and resumed at +205.444 s. The scheduler probe’s largest gaps were 67.6 and 89.5 ms. Graph dispatch gaps were 67.7 and 89.5 ms.

| Desktop | First sampled XRUN | First / last 30 s median frames | Last editor / end of probe frames | Empty reads / underflows | End above target |
|---|---:|---:|---:|---:|---:|
| I1 | 72.017 s | 2,048 / 5,632 | 5,120 / 5,632 | 2 / 1 | 74.67 ms |
| A1 | 205.517 s | 2,048 / 5,120 | 5,120 / 5,120 | 0 / 0 | 64 ms |

Each 30-second median uses 120 samples. The last 30-second minima were 5,120 and 4,608 respectively. XRUN timestamps mark first affected 250 ms observations. A scheduling break, an empty read, an underflow and a hardware capture drop are different events.

[Onset evidence](onset.csv) reproduces 8/12 recorded I sessions and 12/12 for each A, C and D. Each of the four I host × policy cells recorded two of three. The two-device fixture scheduled 12 notes after 14 s warmup. Job 341 had 10 skips, 30 lane XRUNs and 14 quiet quanta at startup, then 12 valid taps on both paths. Jobs 349 and 391 each had two worklet discontinuities and no certifiable output timings. Job 349 had valid taps. Job 391 captured only 5,120/14,400 master frames at note 8 with 73 recorder faults. Job 398 began clean and aborted during listening with a missing block, with seven skips and 20 XRUNs at failure and no completed probe set. Machine busy ranged 15.15–16.99% for these failures with zero thermal warnings. The evidence supports four failed sessions, without establishing four distinct audible dropouts or a common cause.

## Reproduction and limits

Copy this directory into temporary storage. Run `gunzip *.py.gz` there and then `python3 -B audit.py "$UNPACKED"` on the authenticated W8 directory with Python 3.9+ on a little-endian host. The scripts use only the standard library, read original evidence and write CSVs beside the scripts. [Verification](verify.py.gz) pins the plan, journal and report SHA-256 digests, checks each of 96 editor jobs and its journal file hashes, replays the raw Darwin samples and validates the immediate steady graph masks, cuts and nearest-rank distributions. The original report has 85 verified jobs, 24 failures and 11 unverified jobs. Those categories overlap. [Sessions](sessions.csv), [paired measurements](pairs.csv), [summary](summary.csv), [startup](startup.csv) and [controls](controls.csv) retain failures and missing fields. Blank means unavailable. `24` and `300` include the matching whole-job timing summaries. `play` and `285` provide resource sensitivity cuts only. Per-run phases such as first result and offline export are outside the steady CPU interval.

The application counter sums process self and reaped child CPU, including the Web detached helpers. The script rechecks endpoint deltas, marker uncertainty, CDP page main deltas with recorded native corroboration, simultaneous time-weighted memory and sampled peaks. External observer and driver CPU remain separate. In-page instrumentation costs stay included. The CPU cross-check tolerance is the largest of 2 ms, marker skew and 1% of measured work. These tolerances test agreement. They provide no confidence interval. Short markers have summed skew up to 5.73 ms. Page resolution is 0.1 ms, cursor resolution is 128 frames (2.667 ms), and short graph skew bounds reach 2.15 ms. Physical peaks between samples can be missed. Immediate sample gaps reach 53.3 ms and long gaps reach 82.3 ms.

Three round pairs on one machine cannot establish population effects. Order reverses but is uneven, startup input differs, and trials use both different engines and different transports. Whole-machine busy was 19.45–21.37% on short Web and 20.52–31.69% on short desktop, with no thermal warnings at either endpoint. Multiple timings from one launch are correlated. No reruns, replacements or revised gate decisions were used.
