# Conditions for the registered application study

The [operator](../../../../tests/bench/standalone/) started at 14:55:14.674 UTC on 26 December 2026. The [before](before.json) and [after](after.json) checks bracket the single run. At both ends the Mac was on AC, the battery reported 100%, memory pressure was normal, and the census found no surviving process for the experimental browser, any desktop bundle or their crash handlers. The one-minute load average was 4.07 before and 4.31 after. These readings cannot rule out interference between samples.

- Apple M4 Max, 12 performance and 4 efficiency cores, 48 GiB, macOS 15.6 build 24G84.
- Chromium 159.0.8154.6 via Playwright 1.65.1 and Node 26.14.0. The packaged desktop used Electron 45.7.0. See the [build and runtime manifests](../registration/) and the [per-run records](../runs/).
- Muted browser and hidden desktop with a simulated native driver. No speaker, microphone, physical round trip, thermal stress, remote Mac or hardware dropout claim.
- The [machine probe](machine.py.gz) calls macOS process, power and VM APIs. Its arguments are the Wubl checkout, private operator configuration and a fresh output path. The path mapping is local. The records omit usernames, process IDs and hardware serials.

| Workload | Charged milliseconds | Ceiling in minutes |
| --- | ---: | ---: |
| Capacity | 6,390,397 | 145 |
| Placement and route | 692,782 | 20 |
| Editing, live input and exports | 9,516,415 | 205 |
| Acid | 1,255,810 | 35 |
| Sustained playback | 7,377,095 | 135 |
| Diagnostics | 1,399,572 | 45 |
| Reserve | 0 | 15 |

The operator charged **443.87 of 600 minutes**. All 442 jobs ran once, covering 590 application and 127 diagnostic positions. The journal and report retain every failure. No reserve, replacements or tuning runs are included. [Replay instructions](../replay/) regenerate the tables, including missing pairs and the incomplete study verdict.
