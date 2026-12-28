# W8 editor clocks and concurrent memory

**Exploratory only.** Neither check changes a registered result. Even the surviving comparisons cannot establish an application, transport or relay win. The clock plan was recorded during the 16-module trials. The footprint plan followed two blocks. Keep the 16-module results exploratory and the original full-window estimates primary.

## Coverage

| Host | Seconds | Slots | Clean | Steady cut | Terminal OK | Reconciled | Strict | Clock | Start | End |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| desktop | 15 | 160 | 106 | 152 | 160 | 143 | 0 | 99 | 102 | 102 |
| web | 15 | 160 | 129 | 160 | 152 | 139 | 4 | 117 | 117 | 117 |
| desktop | 300 | 12 | 1 | 12 | 12 | 11 | 0 | 1 | 1 | 1 |
| web | 300 | 12 | 8 | 12 | 9 | 8 | 0 | 5 | 5 | 5 |

Clean requires a recorded trial with clean steady and startup-inclusive playback. Reconciled and strict count original process windows independently of graph health. Clock and point columns additionally require matched clean work, exact graph/process phase linkage, correct treatment, terminal success, timing and reconciled total CPU. The CSVs retain all scheduled slots.

Every desktop session with steady cuts recorded one renderer departure. The only four strict process windows were D Web at 96 modules. All four failed playback. None of the 344 positions provides both clean playback and strict primary main or continuous memory coverage.

## Editor thread

| Host | Seconds | Modules | Pair | Included | Lower | Thread % | Darwin % | Δ p99 ms | Δ p01 frames |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| desktop | 15 | 16 | AI | 4/4 | 4 | 5.54 | 5.55 | 0.15 | 0 |
| web | 15 | 16 | AI | 4/4 | 4 | 11.43 | 11.44 | 0.20 | -128 |
| desktop | 15 | 32 | AI | 1/4 | 1 | 18.20 | 18.19 | 0.40 | 0 |
| desktop | 15 | 32 | RI | 2/4 | 2 | 19.16 | 19.17 | -0.25 | 0 |
| web | 15 | 32 | AI | 2/4 | 2 | 12.27 | 12.26 | 0.55 | -128 |
| web | 15 | 32 | RI | 2/4 | 2 | 21.10 | 21.11 | -0.25 | 0 |
| desktop | 15 | 64 | AI | 3/4 | 3 | 25.37 | 25.37 | -5.20 | 256 |
| desktop | 15 | 64 | RI | 3/4 | 3 | 25.53 | 25.53 | -0.60 | 0 |
| web | 15 | 64 | AI | 1/4 | 1 | 12.23 | 12.25 | 0.30 | 0 |
| web | 15 | 64 | RI | 0/4 | — | — | — | — | — |
| desktop | 15 | 96 | AI | 0/4 | — | — | — | — | — |
| web | 15 | 96 | AI | 0/4 | — | — | — | — | — |
| desktop | 300 | 64 | AI | 0/4 | — | — | — | — | — |
| web | 300 | 64 | AI | 1/4 | 1 | 25.19 | 25.19 | -1.80 | -256 |

Pairs read control then candidate. A is original INC, I is the new iframe path and R adds the local relay. Positive savings mean lower editor thread CPU per delivered audio second. Lower counts favorable CDP pairs. Δ is candidate minus control for p99 dispatch time and p01 headroom. The table shows medians of eligible paired differences or percentages. An individual pair gives one observation. Dashes and blank CSV cells mean unavailable.

The browser thread and Darwin main counters have different origins. Compare their deltas only. Both require the same continuously observed renderer alias, successful edges, increasing counters, a unique native main thread and W8 agreement. We also require a unique ProcessTime match within the larger of 2 ms and the recorded uncertainty at each edge. Desktop additionally requires Electron’s editor marker. This stricter check excludes 3 otherwise eligible clock rows, 3 on desktop. The separate footprint check does not need this editor identity.

## Concurrent point differences at 64 modules

I minus A in MiB. Each column uses the eligible matched repeats for its own point.

| Host | Seconds | Start n | Footprint Δ | RSS Δ | End n | Footprint Δ | RSS Δ |
| --- | --- | --- | --- | --- | --- | --- | --- |
| web | 15 | 1/4 | 138.94 | -130.47 | 1/4 | 105.47 | -1.44 |
| desktop | 15 | 3/4 | 99.98 | -48.58 | 3/4 | 47.14 | 15.95 |
| web | 300 | 1/4 | -82.95 | -132.80 | 1/4 | 41.75 | 160.92 |
| desktop | 300 | 0/4 | — | — | 0/4 | — | — |

Only the actual steady cuts are used. Adjacent reads must contain the same complete identities without intervening births, exits, errors, wait changes or counter regressions. We require matched browser and helper censuses and both Web handlers. Each scan is limited to 25 ms. We conservatively require the whole three-scan bracket inside 150 ms. No value is interpolated across a departure. These are point sums. Shared pages can repeat in RSS. Virtual reservations and GPU process contributions are separate columns.

## Why totals are unavailable

The direct parent’s wait4 fell below the lifetime CPU floor in 11 trials, all on Web. The sum of maximum observed self CPU alone also exceeded wait4 in all 11. That rules out an explanation confined to adding child wait counters twice. The floor excludes detached handlers.

The table shows I Web at 300 seconds. Renderer means the largest sampled self CPU among non-editor renderers identified at both edges using the W8 alias. Notice lag is the renderer exit notification time minus the browser root’s notification time.

| Repeat | Terminal | Wait4 ms | Floor ms | Floor − wait ms | Renderer ms | Notice lag ms |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | refused | 87195.84 | 351207.82 | 264011.97 | 264075.09 | 1.888 |
| 2 | refused | 89816.05 | 356682.14 | 266866.09 | 266905.23 | 0.033 |
| 3 | refused | 87493.47 | 351863.53 | 264370.06 | 264440.00 | 0.140 |
| 4 | accepted | 352862.70 | 352803.49 | -59.21 | 264626.81 | -12.308 |

Of 304 trials with both comparable notices, 11 recorded the renderer notice later. All 11 failed the floor. The shortfalls were 39.14–71.93 ms smaller than that renderer’s observed CPU. This is consistent with missing renderer credit during shutdown. Notification delivery cannot establish exact exit order, who finally reaped that process or its final CPU. No failed total was reconstructed.

A separate 25 steady windows contained a native scan error. In all 25 the first such read lacked the departing renderer and was within 12.91 ms of its exit notice. 23 had a tree counter regression. The records cannot identify the precise failing system call or establish that a departing renderer was idle. Missing CPU stays unknown even if observed clocks nearly agree.

At 64 modules I Web lost repeat 1 to terminal undercount, then repeats 3 and 4 to incomplete scans. On desktop the 300-second I repeats 1 and 2 exceeded the graph skew limit, repeat 3 was dirty and delivered 512 fewer frames, and repeat 4 lacked a clean A counterpart.

## Files

Positions.csv preserves operator fields and reasons. Clocks.csv and Points.csv give independent eligibility. Lifetime.csv separates parent receipts, floors, raw cut differences and browser/task references. Unqualified counter differences are diagnostic observations only. Clock-pairs.csv and Point-pairs.csv include every comparison and exclusion. The corresponding medians files include counts and repeat numbers. Coverage.csv gives the full cohort breakdown. Exact byte fields are decimal integers.

See the [clock plan](replay/clock-supplement.md), [point plan](replay/footprint-supplement.md) and [offline replay](replay/README.md). Source inputs came from the authenticated public unpack. Check SHA256SUMS before using these outputs.
