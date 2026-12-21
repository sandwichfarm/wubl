# CPU, allocations and callback timing

Use the [profiling commands](method.md#commands) separately from the capacity sweep. Each comparison uses three trials per build at a locked 40 ms horizon. The CPU test requested 1.15 seconds and the measured windows lasted 1.20 to 1.22 seconds. The browser callback test uses seven seconds. Main precedes the arrow and the candidate follows it. The measurements cover the same songs, audio settings and machine as the [unprofiled trials](README.md).

## Thread costs

Each timing column is **milliseconds of CPU time per second**, taken from Chromium trace events with thread timestamps. Style, layout and paint are combined in the style column. That and garbage collection are parts of the main renderer's time. A dash means the trace did not supply the measurement. Chrome tracing changes performance, so none of these trials qualify a module count.

| Host | Modules | Main | Other renderers¹ | Workers | Worklet | Style and paint | GC | MiB/s |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Headless | 16 | 195.0 → 169.8 | — | — | 14.8 → 14.0 | 4.0 → 4.8 | 2.6 → 1.8 | 109.7 → 74.1 |
| Headless | 64 | 744.0 → 590.1 | — | — | 31.8 → 30.2 | 6.7 → 8.0 | 9.7 → 5.0 | 435.5 → 288.4 |
| Chromium | 16 | 118.8 → 98.9 | 127.7 → 107.0 | — | 15.2 → 14.9 | 3.8 → 4.2 | 3.1 → 0.5 | 26.1 → 6.0 |
| Chromium | 64 | 298.5 → 264.0 | 491.2 → 438.1 | — | 31.0 → 31.0 | 6.6 → 7.5 | 5.1 → 4.5 | 99.9 → 19.5 |
| Desktop | 16 | 143.4 → 117.7 | 134.0 → 112.8 | — | — | 4.6 → 5.4 | 2.6 → 2.2 | 28.0 → 5.6 |
| Desktop | 64 | 428.6 → 338.6 | 543.2 → 452.8 | — | — | 7.9 → 10.4 | 7.2 → 4.6 | 103.2 → 19.6 |

¹ Other renderers include isolated frame work where reported. Chromium's headless shell can run frame work on the page thread. These columns cover traced activity and exclude tasks on unobserved threads. Process CPU and resident memory use the separate process-tree sampler.

MiB/s is estimated from sampled page-target JavaScript allocations at a 32 KiB interval. The sampler requests objects collected during the window. DevTools does not confirm that all such objects were included. The allocation sampler cannot see every separate renderer. Compare the same host and workload. GC time measures time spent in the reported main-thread events and does not include work on GC helper threads.

All 36 traces were usable. At 64 modules the measured main-thread time fell by 21% in the headless shell, 12% in full Chromium and 21% on the packaged desktop. These are ratios of medians. Worker time is unavailable in these default-route samples. The main and other renderer columns can be compared within a host. They cannot be treated as whole-process CPU.

The drop in sampled allocation was largest where Chromium ran the instruments in a separate renderer. In that case the allocation sample describes the host page. The headless shell also showed a reduction, from 435.5 to 288.4 MiB/s at 64 modules. The main-thread GC estimate at that point fell from 9.7 to 5.0 ms/s. Style, layout and paint took **more** time in all six comparisons, by 0.4 to 2.5 ms/s. The trace is short, and the gain in overall main-thread CPU does not imply a reduction in every category. The [editor tests](isolated.md) measure specific interactions separately.

[Thread trace summaries](runs/profile.jsonl.gz) retain sample duration, process CPU, memory, roles, thread timing, sample counts, errors and trace limits. Incomplete traces do not contribute rates.

### Oscillator changes in isolation

The [18 short traces](runs/oscillator-profile.jsonl.gz) compare builds with and without the Poly and Acid oscillator changes. All 18 passed at 64 modules and a locked 40 ms. In the headless shell, median sampled allocation fell from 290.8 to 186.7 MiB/s. The renderer’s traced GC time fell from 10.3 to 4.2 ms/s. Instrumented CPU went from 544.9 to 603.4 ms/s, while the independent CDP thread-time counter went from 621.4 to 602.0 ms/s. The short CPU measures disagree. Use the longer unprofiled runs to assess total CPU.

In full Chromium, median sampled page allocation was 18.1 → 19.9 MiB/s. In Electron it was 19.9 → 19.0 MiB/s. Both use additional renderer processes for applet DSP, outside the page’s allocation sample.

## Browser audio callbacks

The [callback probe](../../../tests/bench/sweep/output-trace.mjs) measures wall time inside Chromium's audio graph and output callbacks. One output callback can contain several graph quanta. These are median per-trial p99 durations and total crossings of the corresponding frame budget across complete observations. Output and graph crossings can describe the same interruption. Browser underrun events come from playback statistics where available.

| Host | Modules | Graph p99 µs | Graph > budget | Output p99 µs | Output > budget | Browser underruns | Observed clean |
|---|---:|---:|---:|---:|---:|---:|---:|
| Headless | 16 | 63 → 66 | 0 → 0 | 118 → 121 | 0 → 0 | 0 → 0 | 3/3 → 3/3 |
| Headless | 64 | 80 → 78 | 0 → 0 | 152 → 171 | 0 → 0 | 0 → 0 | 3/3 → 3/3 |
| Headless | 96 | 75 → 84 | 0 → 0 | 155 → 169 | 0 → 0 | 0 → 0 | 3/3 → 3/3 |
| Chromium | 16 | 62 → 64 | 0 → 0 | 132 → 129 | 0 → 0 | 0 → 0 | 3/3 → 3/3 |
| Chromium | 64 | 86 → 86 | 0 → 0 | 164 → 166 | 0 → 0 | 0 → 0 | 3/3 → 3/3 |
| Chromium | 96 | 92 → 96 | 0 → 0 | 172 → 182 | 0 → 0 | 0 → 0 | 3/3 → 3/3 |

All 36 callback traces were complete. None of the 96,913 graph quanta or 44,464 output calls exceeded its budget. The maximum measured durations were 1,373 µs for a 128-frame quantum and 3,100 µs for a 279-frame output call. Their budgets were 2,667 and 5,813 µs respectively.

An on-time callback can still receive late PCM or have no signal to mix. At 96 modules the headless main build recorded 68,822 steady XRUNs across 11 affected seconds and 33,299 late PCM replies. Full Chromium recorded one more XRUN. The candidate had zero steady XRUNs and zero late PCM replies in these traces. Headless startup at 96 still recorded 131 XRUNs across the three candidate runs, down from 5,629. Full Chromium recorded 214 on main and zero on the candidate during startup at 96. Browser underrun events alone would have missed all of these failures.

[Callback records](runs/callbacks.jsonl.gz) include coverage and per-phase data. Muted web playback and the simulated desktop clock do not measure the latency of a physical sound device.

## What delays the first block

In [21 traces](runs/startup-dispatch.jsonl.gz) of [the playback build with the Saturate change](https://github.com/sandwichfarm/wubl/commit/8cb8890cf7da859abfdef8eec2231f16e2b75405), **no call to the scheduler submitted more than one plan before the first plan finished**. Splitting a batch into separate tasks cannot help those calls. In every trace the second plan went out before the first finished. Eleven trials had at least one startup XRUN.

The trace wraps `Studio.pump`, `LoadGovernor.begin`, `Studio.onBlock`, `Studio.sendRender` and `LoadGovernor.delivered` just before Play. It records `performance.now()` relative to Play and removes the wrappers after 500 ms. For each of the first 22 plans it stores the audible frame at dispatch, first reply, first insert request and completion of the last chain. The first insert followed the first reply by at most 0.4 ms in these first blocks.

| Host | Page rate | Modules | Starts with XRUNs | First reply ms | Second plan ms | First plan complete ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Headless shell | 1× | 96 | 1/3 | 21.8 | 22.2 | 40.9 |
| Headless shell | 1× | 104 | 3/3 | 25.8 | 26.0 | 56.3 |
| Headless shell | 2× | 32 | 0/3 | 19.3 | 23.9 | 41.2 |
| Headless shell | 2× | 40 | 2/3 | 25.9 | 26.3 | 49.7 |
| Headless shell | 4× | 16 | 3/3 | 20.0 | 3.3 | 46.8 |
| Chromium | 1× | 112 | 2/3 | 1.0 | 10.7 | 42.3 |
| Packaged desktop | 1× | 96 | 0/3 | 1.1 | 10.1 | 37.4 |

Times are medians relative to the first plan’s dispatch. The table uses the dense song, 64 track slots, a 40 ms lock, a fresh process for each trial, two seconds of startup and five seconds of steady playback. These instrumented runs diagnose scheduling separately from the capacity sweep. An early first reply can still leave the last chain too little time.

## Changing the order of the first requests

The [dispatch experiments](runs/startup-order.jsonl.gz) used six fresh headless shell processes per variant and load, rotating the order of the four variants. Playback used the same dense song, 40 ms lock, full quality and two seconds of startup. The table counts clean starts out of six. All 72 five-second steady intervals were clean and all 1,734,304 steady module requests received a reply.

| Page rate | Modules | Track order | Longest chains first | Pace for up to 250 ms | Both changes |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1× | 96 | 2 | 2 | 4 | 3 |
| 2× | 40 | 0 | 0 | 0 | 2 |
| 4× | 16 | 0 | 1 | 0 | 0 |

The control (`prod12`) preserves track order, with startup pacing ending after 12 blocks or 250 ms, whichever comes first. The second version (`order15`) sorts the live dispatch list by descending insert count and caches it until the track list changes. The third (`hold15`) removes the 12-block cutoff. The fourth (`combined15`) does both. Each uses the [same DSP](https://github.com/sandwichfarm/wubl/commit/e4dc2241ed51cace1ab29a9feb90987359aa524a). The offline render path and all audio deadlines stay fixed. No variant consistently protected the first beat, so the original order and pacing cutoff remain.
