# kehto runtime placement: benchmarks

kehto 0.40 (`@kehto/shell` 0.40.0, `@kehto/runtime` 0.33.0) can move its runtime (napplet ports, routing, ACL, NAP-INC) off the shell's main thread into a runtime worker, using `createShellBridge(adapter, { experimental: { runtimePlacement: 'worker' } })` (kehto/web#568). wubl updated to 0.40 in main placement. This page compares that update with the previous release, and with worker placement.

## Arms

| Arm | kehto | Placement | Build |
|---|---|---|---|
| **A** | shell 0.36.0 / runtime 0.31.1 | main | `main` at 181e370 |
| **B** | shell 0.40.0 / runtime 0.33.0 | main | this change |
| **C** | shell 0.40.0 + kehto/web#572 / runtime 0.33.0 | worker | B plus a `?kehto=worker` switch in `DeviceHost` (measurement only) |

C needs kehto/web#572 (`bridge.getIncEndpointId`). In worker placement `bridge.runtime` throws, and wubl's host reads each device's INC endpoint id from it to open the channel. Devices never emit an `inc.event`, so the host can't learn the id in-protocol either. Every C row was checked to have `runtimePlacement === 'worker'` and nonzero runtime-worker traffic.

## Method

- **Harness:** `tests/bench/sweep/` (`pnpm bench:sweep`), the same harness as #109. Headless shell (Chromium 159.0.8154.6) on an Apple M4 Max, run on the dense demo song "late tram home" with H locked at 40 ms and 512-frame blocks.
- **Module counts:** tracks are duplicated up to 64 modules, then effects are added per track.
- **Runs:** one fresh browser per run, 15 s of playback per run, 3 trials per point. The three arms run in random order within each trial and module count, so drift on the machine hits all three alike. 81 runs in all.
- **Shell main thread:** CPU ms per second of the renderer's main thread, from `ps -M`. In headless shell, the studio and every module frame share this thread.
- **Reply p99:** the time from the scheduler asking for a block to the last track's reply.
- **Glitches:** xruns are reported per trial, and "bad s" counts the seconds that contained one.

## Results (medians of 3 trials, per-trial values for xruns)

| modules | arm | shell main thread ms/s | renderer total ms/s | runtime worker busy ms/s (msg/s) | reply p99 ms | xruns | bad s | modules streaming |
|---|---|---|---|---|---|---|---|---|
| 16 | A | 176 | 234 | – | 4.0 | 0/0/0 | 0/0/0 | 16/16/16 |
| 16 | B | 177 | 235 | – | 3.9 | 0/0/0 | 0/0/0 | 16/16/16 |
| 16 | C | 177 | 266 | 16.0 (3006) | 3.8 | 0/0/0 | 0/0/0 | 16/16/16 |
| 48 | A | 432 | 562 | – | 5.7 | 0/0/0 | 0/0/0 | 48/48/48 |
| 48 | B | 436 | 565 | – | 5.7 | 0/0/0 | 0/0/0 | 48/48/48 |
| 48 | C | 404 | 590 | 37.2 (9022) | 5.3 | 0/0/0 | 0/0/0 | 48/48/48 |
| 64 | A | 563 | 702 | – | 7.5 | 0/0/0 | 0/0/0 | 64/64/64 |
| 64 | B | 556 | 694 | – | 7.3 | 0/0/0 | 0/0/0 | 64/64/64 |
| 64 | C | 503 | 721 | 47.6 (12026) | 6.7 | 0/0/0 | 0/0/0 | 64/64/64 |
| 68 | A | 648 | 805 | – | 9.1 | 0/0/0 | 0/0/0 | 68/68/68 |
| 68 | B | 693 | 853 | – | 9.2 | 0/0/0 | 0/0/0 | 68/68/68 |
| 68 | C | 612 | 850 | 49.1 (12780) | 8.2 | 0/0/0 | 0/0/0 | 68/68/68 |
| 72 | A | 760 | 914 | – | 16.1 | 0/0/0 | 0/0/0 | 72/72/72 |
| 72 | B | 798 | 954 | – | 17.9 | 0/0/0 | 0/0/0 | 72/72/72 |
| 72 | C | 729 | 984 | 54.2 (13531) | 10.5 | 0/0/0 | 0/0/0 | 72/72/72 |
| 76 | A | 881 | 1018 | – | 36.7 | 22/938/0 | 1/4/0 | 76/76/76 |
| 76 | B | 883 | 1026 | – | 42.9 | 0/250/104 | 0/1/1 | 76/76/76 |
| 76 | C | 837 | 1085 | 56.8 (14282) | 21.2 | **0/0/0** | **0/0/0** | 76/76/76 |
| 80 | A | 960 | 1099 | – | 162.4 | 7638/44570/174282 | 6/9/14 | 80/80/80 |
| 80 | B | 971 | 1113 | – | 101.1 | 12490/15988/140948 | 6/7/12 | 80/80/80 |
| 80 | C | 918 | 1175 | 58.7 (15032) | 42.3 | 2/22/534 | 1/1/1 | 80/80/80 |
| 84 | A | 1001 | 1134 | – | 1455.9 | all collapse | 11–13 | 84/53/54 |
| 84 | B | 1002 | 1130 | – | 1492.7 | all collapse | 12–13 | 84/54/37 |
| 84 | C | 1007 | 1258 | 55.9 (15649) | 704.9 | all collapse | 13 | 84/54/54 |
| 88 | A, B, C | ~1000 | 1124–1255 | – | ~1600 | all collapse | 10–12 | slow modules stopped |

```mermaid
xychart-beta
  title "Shell main thread ms/s vs modules (A 0.36 main, B 0.40 main, C 0.40 worker)"
  x-axis "modules" [16, 48, 64, 68, 72, 76, 80]
  y-axis "ms/s" 0 --> 1000
  line [176, 432, 563, 648, 760, 881, 960]
  line [177, 436, 556, 693, 798, 883, 971]
  line [177, 404, 503, 612, 729, 837, 918]
```

```mermaid
xychart-beta
  title "Reply p99 ms vs modules (A, B, C)"
  x-axis "modules" [16, 48, 64, 68, 72, 76, 80]
  y-axis "ms" 0 --> 170
  line [4.0, 5.7, 7.5, 9.1, 16.1, 36.7, 162.4]
  line [3.9, 5.7, 7.3, 9.2, 17.9, 42.9, 101.1]
  line [3.8, 5.3, 6.7, 8.2, 10.5, 21.2, 42.3]
```

## Reading

- **0.36 → 0.40 in main placement (A → B) shows no regression.**
  - Main thread, reply p99 and the breaking point match within trial noise. B's ~5% higher main thread at 68 and 72 modules isn't backed by its reply p99 or glitch counts.
  - Both A and B glitch at 76 modules in 2 of 3 trials and break at 80.
- **Worker placement (C) takes 5–11% off the shell main thread from 48 modules up.**
  - Reply p99 drops by about a third at 72 modules and by 40–75% at 76 and 80.
  - The glitch point moves from ~76 to ~80 modules. C was clean in all 3 trials at 76 and marginal at 80 (1 bad second per trial, against 6–14 for A and B).
  - Past that point, everything collapses at 84.
- **Worker placement costs CPU overall.**
  - Renderer total is 3–14% higher, because every block now crosses one more thread.
  - The runtime worker thread itself uses ~130–160 ms/s from `ps -M`. kehto's `getRuntimeWorkerStats` reports only ~50–60 ms/s of handler time, because it doesn't count postMessage and structured clone.
- **Why the gain is modest:**
  - Every audio block still lands on wubl's sink port, and so on the main thread. The sink is the loopback endpoint (kehto/web#546).
  - Module frames also share the main thread in headless shell.
  - The next wins are a host endpoint on a port the worker can own, so blocks bypass the main thread (`bridge.attachMediaPort`, kehto/web#568 phase 2), and module frames on their own processes.

## Reproduce

```sh
# build each arm's apps/studio/dist (pnpm build), then per run:
DIST=<arm dist> QUERY=<'' or '?kehto=worker'> ARM=<A|B|C> TRIAL=<n> OUT=test-results/sweep/sweep.jsonl \
  node tests/bench/sweep/sweep.mjs <modules> 1 15 lock
node tests/bench/sweep/report.mjs test-results/sweep/sweep.jsonl
```
