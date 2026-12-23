# Production source coverage

The shared Rust code and the Studio hosts have separate source inventories. The native and Wasm runs reached every production line in the Rust inventory between them. The browser, desktop, module, unit and CLI runs together reached all executable lines in the [application inventory](runs/source-coverage.csv). The tables also report branch and function coverage separately for each instrumented build. A line hit alone does not establish that every branch ran.

Use the [build and test guide](../../rust.md) to reproduce these runs. Each run below identifies the code it measured. Instrumentation and normal playback timing use different builds.

## Measured Rust coverage

[Reproduce the native and WebAssembly measurements](../../../scripts/coverage/rust.md). A source line counts once in the union. LLVM also reports lines inside functions, so the two line counts differ. The [full macOS arm64 run](https://github.com/sandwichfarm/wubl/commit/0917ac7a442d7c8623765c6040b601b8e44b644c) used nightly-2026-12-18 and real Wasm instances. The browser entry points exercise 7,650 of 7,687 source lines. The direct Rust API fixtures in Wasm cover the remaining 37. Together the Wasm tests reach 7,687/7,687. CI retains the source inventory, scope classifications, original exports and target summaries.

| Distinct production source lines | Native and browser union | Native | Browser Wasm entry points |
| --- | ---: | ---: | ---: |
| Entire inventory | 9876/9876 (100.00%) | 9209/9209 (100.00%) | 7650/7687 (99.52%) |
| Added or modified files | 9876/9876 (100.00%) | 9209/9209 (100.00%) | 7650/7687 (99.52%) |
| New files | 8332/8332 (100.00%) | 7665/7665 (100.00%) | 7650/7687 (99.52%) |
| Added lines | 8482/8482 (100.00%) | 7815/7815 (100.00%) | 7650/7687 (99.52%) |

### All 16 crates, standalone tests and raw LLVM totals

| Distinct source lines | Native and browser union | Native | Browser Wasm entry points |
| --- | ---: | ---: | ---: |
| wubl-arrangement | 895/895 (100.00%) | 748/748 (100.00%) | 808/808 (100.00%) |
| wubl-audio | 1625/1625 (100.00%) | 1625/1625 (100.00%) | — |
| wubl-community | 251/251 (100.00%) | 251/251 (100.00%) | 251/251 (100.00%) |
| wubl-edits | 552/552 (100.00%) | 379/379 (100.00%) | 552/552 (100.00%) |
| wubl-engine | 3/3 (100.00%) | — | 3/3 (100.00%) |
| wubl-export | 346/346 (100.00%) | 309/309 (100.00%) | 346/346 (100.00%) |
| wubl-mixer | 125/125 (100.00%) | 125/125 (100.00%) | 97/125 (77.60%) |
| wubl-planner | 2252/2252 (100.00%) | 2121/2121 (100.00%) | 2237/2246 (99.60%) |
| wubl-project | 226/226 (100.00%) | 226/226 (100.00%) | 226/226 (100.00%) |
| wubl-relay | 395/395 (100.00%) | 395/395 (100.00%) | — |
| wubl-routing | 792/792 (100.00%) | 744/744 (100.00%) | 765/765 (100.00%) |
| wubl-sample | 558/558 (100.00%) | 558/558 (100.00%) | 558/558 (100.00%) |
| wubl-signal | 509/509 (100.00%) | 402/402 (100.00%) | 493/493 (100.00%) |
| wubl-time | 659/659 (100.00%) | 659/659 (100.00%) | 659/659 (100.00%) |
| wubl-verification | 77/77 (100.00%) | 56/56 (100.00%) | 44/44 (100.00%) |
| wubl-worklet | 611/611 (100.00%) | 611/611 (100.00%) | 611/611 (100.00%) |

| Target | Lines | Functions | Regions | Branches |
| --- | ---: | ---: | ---: | ---: |
| wasm raw | 7913/7952 (99.51%) | 1209/1218 (99.26%) | 9467/9512 (99.53%) | 2022/2024 (99.90%) |
| wasm production | 7909/7948 (99.51%) | 1205/1214 (99.26%) | 9461/9506 (99.53%) | 2022/2024 (99.90%) |
| native-rust raw | 8164/8164 (100.00%) | 1185/1185 (100.00%) | 10806/10806 (100.00%) | 1974/1974 (100.00%) |
| native-rust production | 7435/7435 (100.00%) | 1115/1115 (100.00%) | 8954/8954 (100.00%) | 1970/1970 (100.00%) |
| native-audio raw | 3084/3084 (100.00%) | 339/339 (100.00%) | 4288/4288 (100.00%) | 523/526 (99.43%) |
| native-audio production | 1679/1679 (100.00%) | 186/186 (100.00%) | 2083/2083 (100.00%) | 482/482 (100.00%) |
| native-social raw | 586/586 (100.00%) | 88/88 (100.00%) | 654/654 (100.00%) | 66/66 (100.00%) |
| native-social production | 419/419 (100.00%) | 71/71 (100.00%) | 438/438 (100.00%) | 66/66 (100.00%) |
| All native production | 9533/9533 (100.00%) | 1372/1372 (100.00%) | 11475/11475 (100.00%) | 2518/2518 (100.00%) |

The raw audio count includes three unexecuted branches in test assertions. A separate unit run corroborated native line hits when LLVM recorded anomalous counters during process shutdown. None of the anomalous values count as hits.

A second arm64 run used Linux in a local container with the same compiler. All 171 Rust crate files matched the working tree by SHA-256. These native tests use virtual devices. The Linux ISO checks appear separately.

| Native on Linux | Lines | Functions | Regions | Branches |
| --- | ---: | ---: | ---: | ---: |
| Shared crates | 7435/7435 | 1115/1115 | 8954/8954 | 1970/1970 |
| Audio service | 1543/1543 | 165/165 | 1885/1885 | 434/434 |
| Relay service | 419/419 | 71/71 | 438/438 | 66/66 |
| All production | 9397/9397 | 1351/1351 | 11277/11277 | 2470/2470 |

The [Linux report](runs/linux-native.json.gz) counts 9,075 distinct source lines, all covered. macOS adds Core Audio controls while Linux exercises ALSA.

**Wasm coverage by entry point.** The desktop callback uses f32 arithmetic, and the Web Audio path uses f64 gains. The web bindings exercise 97 of 125 distinct lines in the shared mixer. All 125 run natively. The [AudioWorklet](../../../rust/worklet) itself reached 641/641 LLVM lines, 96/96 functions, 791/791 regions and 174/174 branch outcomes in Wasm.

The [six separate arithmetic fixtures](../../../rust/mixer/tests/mix.rs) call both precision paths on both targets. The [two planner tests](../../../rust/planner/tests/parameters.rs) exercise nine Rust closure lines that browser calls cannot enter. The standalone planner total includes linked time and sample code. [Both standalone profiles](../../../scripts/coverage/rust.md#standalone-rust-tests-in-wasm) use the same instrumenting compiler.

Each binary has its own profile. Production totals include its linked workspace libraries.

| Target | Lines | Functions | Regions | Branches |
| --- | ---: | ---: | ---: | ---: |
| wasm-mixer raw | 208/208 (100.00%) | 30/30 (100.00%) | 365/365 (100.00%) | 22/22 (100.00%) |
| wasm-mixer production | 129/129 (100.00%) | 23/23 (100.00%) | 164/164 (100.00%) | 22/22 (100.00%) |
| wasm-planner raw | 965/3407 (28.32%) | 124/475 (26.11%) | 1032/3987 (25.88%) | 116/862 (13.46%) |
| wasm-planner production | 900/3342 (26.93%) | 118/469 (25.16%) | 946/3901 (24.25%) | 116/862 (13.46%) |

| Binary | Tests | Distinct production source lines |
| --- | ---: | ---: |
| wasm-mixer | 6 | 125/125 (100.00%) |
| wasm-planner | 2 | 885/3221 (27.48%) |

Together the studio, worklet and standalone Wasm runs exercised 7687/7687 (100.00%) distinct production source lines, counting each location once.

No missed lines in the production mappings.

## UI, browser, module and desktop adapter coverage

The [local profile](https://github.com/sandwichfarm/wubl/commit/d9908f7b7ecf08b3b6abe83e4a284ca96d405479) mapped all 717 production files. All **3,419 added executable lines** ran, including 194 in desktop code and 3,225 elsewhere. The combined profile reached all **59,244 executable lines** in the application inventory.

| Distinct source lines | Coverage |
| --- | ---: |
| Entire inventory | 59244/59244 (100.00%) |
| Added or modified files | 13807/13807 (100.00%) |
| New files | 1620/1620 (100.00%) |
| Added lines | 3419/3419 (100.00%) |

[Per-file spreadsheet with missing line numbers](runs/source-coverage.csv) · [Web counts](runs/web-coverage.json.gz) · [Rust counts](runs/rust-coverage.json.gz)

The inventory covers first-party production TypeScript, TSX, JavaScript and Svelte in Studio, Web, devices and packages, plus desktop CommonJS and CLI entry points. Rust has a separate LLVM report. Generated bindings, external dependencies and build and test scripts stay outside these application counts. Exact source lines count once. Each compiler produces its own branch and function identities.

### Test runners and instrumentation

| Runner | Files | Lines | Functions | Branches | Statements | Lines in changed files |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| node | 40 | 1629/1808 (90.10%) | 452/506 (89.33%) | 1633/1801 (90.67%) | 2223/2471 (89.96%) | 754/933 (80.81%) |
| electron | 10 | 467/1006 (46.42%) | 105/294 (35.71%) | 235/998 (23.55%) | 585/1408 (41.55%) | 229/417 (54.92%) |
| unit | 614 | 42696/48805 (87.48%) | 10458/12260 (85.30%) | 37388/47627 (78.50%) | 61411/72589 (84.60%) | 10617/13071 (81.23%) |
| browser | 449 | 30338/37400 (81.12%) | 12139/15285 (79.42%) | 27889/45624 (61.13%) | 51544/66103 (77.98%) | 8019/9625 (83.31%) |
| page | 431 | 29835/36673 (81.35%) | 12042/15127 (79.61%) | 27633/45123 (61.24%) | 50871/65106 (78.14%) | 7749/9187 (84.35%) |
| worker | 33 | 602/1744 (34.52%) | 121/440 (27.50%) | 342/1503 (22.75%) | 784/2637 (29.73%) | 332/630 (52.70%) |
| worklet | 3 | 121/145 (83.45%) | 14/15 (93.33%) | 56/92 (60.87%) | 141/178 (79.21%) | 97/121 (80.17%) |
| guest | 213 | 12219/13573 (90.02%) | 2482/2839 (87.43%) | 7926/12225 (64.83%) | 16597/18796 (88.30%) | 1830/1945 (94.09%) |
| homepage | 2 | 401/422 (95.02%) | 85/93 (91.40%) | 144/198 (72.73%) | 569/608 (93.59%) | — |
| fixtures | 450 | 11016/37429 (29.43%) | 4125/15305 (26.95%) | 7567/45628 (16.58%) | 17892/66147 (27.05%) | 3488/9630 (36.22%) |
| views | 164 | 1060/9300 (11.40%) | 417/3734 (11.17%) | 525/10494 (5.00%) | 1770/14629 (12.10%) | 157/2717 (5.78%) |
| torusLifecycle | 25 | 2694/4624 (58.26%) | 359/712 (50.42%) | 1228/3112 (39.46%) | 2868/5224 (54.90%) | 1030/1953 (52.74%) |
| unminifiedGuest | 213 | 16057/18296 (87.76%) | 2436/2831 (86.05%) | 7189/12545 (57.31%) | 24021/28894 (83.13%) | 2686/2900 (92.62%) |

The browser row combines page, worker and worklet samples. Guest covers 50 release payloads with hits in their own source. The additional unminified guest run uses independently matched script hashes and source maps to distinguish statements combined by minification. The fixtures row uses separate test builds. Torus lifecycle checks use a separate component build for React teardown and for a browser that blocks Wasm compilation. The views row covers isolated Svelte components and both ranges of a Prism control. Timing thresholds run separately.

| Unit and feature TypeScript inventory | Files | Lines | Functions | Branches |
| --- | ---: | ---: | ---: | ---: |
| 7023da4 | 579 | 33308/45335 (73.47%) | 7862/11559 | 30070/46379 |
| Port | 611 | 42696/46939 (90.96%) | 10458/11931 (87.65%) | 37388/46222 (80.89%) |

The inventories differ as algorithms moved into Rust. The TypeScript-only rows exclude TSX and component templates.

### Source areas and 57 profiled journeys

| Source area | Files | Distinct lines | Added lines | Unmapped files |
| --- | ---: | ---: | ---: | ---: |
| `apps/desktop` | 10 | 1006/1006 (100.00%) | 194/194 (100.00%) | 0 |
| `apps/studio/src` | 38 | 3935/3935 (100.00%) | 69/69 (100.00%) | 0 |
| `apps/studio/src/agent` | 52 | 4703/4703 (100.00%) | 127/127 (100.00%) | 0 |
| `apps/studio/src/analysis` | 10 | 1238/1238 (100.00%) | 9/9 (100.00%) | 0 |
| `apps/studio/src/audio` | 27 | 2529/2529 (100.00%) | 198/198 (100.00%) | 0 |
| `apps/studio/src/bench` | 9 | 924/924 (100.00%) | — | 0 |
| `apps/studio/src/chat-actions` | 4 | 72/72 (100.00%) | — | 0 |
| `apps/studio/src/gate` | 2 | 204/204 (100.00%) | — | 0 |
| `apps/studio/src/licenses` | 4 | 63/63 (100.00%) | — | 0 |
| `apps/studio/src/music` | 7 | 1655/1655 (100.00%) | 6/6 (100.00%) | 0 |
| `apps/studio/src/nostr` | 66 | 4157/4157 (100.00%) | 159/159 (100.00%) | 0 |
| `apps/studio/src/push` | 11 | 1865/1865 (100.00%) | — | 0 |
| `apps/studio/src/settings` | 15 | 273/273 (100.00%) | — | 0 |
| `apps/studio/src/sound` | 11 | 1508/1508 (100.00%) | 33/33 (100.00%) | 0 |
| `apps/studio/src/ui` | 113 | 9009/9009 (100.00%) | 1/1 (100.00%) | 0 |
| `apps/web` | 2 | 429/429 (100.00%) | — | 0 |
| `devices` | 166 | 15620/15620 (100.00%) | 104/104 (100.00%) | 0 |
| `packages/cli` | 10 | 315/315 (100.00%) | 4/4 (100.00%) | 0 |
| `packages/conformance` | 8 | 243/243 (100.00%) | 131/131 (100.00%) | 0 |
| `packages/cvm` | 4 | 50/50 (100.00%) | 1/1 (100.00%) | 0 |
| `packages/device` | 17 | 1902/1902 (100.00%) | 38/38 (100.00%) | 0 |
| `packages/engine` | 30 | 1579/1579 (100.00%) | 1308/1308 (100.00%) | 0 |
| `packages/host` | 19 | 1020/1020 (100.00%) | 601/601 (100.00%) | 0 |
| `packages/nostr` | 32 | 2647/2647 (100.00%) | 73/73 (100.00%) | 0 |
| `packages/op1` | 34 | 1676/1676 (100.00%) | — | 0 |
| `packages/protocol` | 2 | 210/210 (100.00%) | 40/40 (100.00%) | 0 |
| `packages/sdk` | 8 | 194/194 (100.00%) | 143/143 (100.00%) | 0 |
| `packages/shim` | 3 | 73/73 (100.00%) | 67/67 (100.00%) | 0 |
| `packages/worklet` | 3 | 145/145 (100.00%) | 113/113 (100.00%) | 0 |

| Isolated journey | Result | Seconds | Application scripts |
| --- | --- | ---: | ---: |
| settings | Passed | 3.94 | 13 |
| agent-chat | Passed | 22.96 | 13 |
| agent-delegation | Passed | 9.40 | 13 |
| agent-proposals | Passed | 8.05 | 13 |
| chat-actions | Passed | 10.29 | 14 |
| interactions | Passed | 18.78 | 13 |
| arrange | Passed | 10.60 | 13 |
| library | Passed | 36.19 | 20 |
| samples | Passed | 18.82 | 20 |
| mix-tools | Passed | 17.81 | 20 |
| agent | Passed | 28.48 | 21 |
| audio | Passed | 23.28 | 20 |
| sound | Passed | 21.47 | 21 |
| push | Passed | 28.97 | 22 |
| torus | Passed | 35.13 | 13 |
| web-modules | Passed | 51.57 | 20 |
| site | Passed | 18.26 | 1 |
| keystore | Passed | 23.47 | 40 |
| agent-passkey | Passed | 3.48 | 13 |
| chatgpt-plan | Passed | 7.33 | 13 |
| levels | Passed | 8.77 | 13 |
| timeline-zoom | Passed | 12.82 | 13 |
| chat-ux | Passed | 33.68 | 13 |
| composition-memory | Passed | 2.53 | 14 |
| live-listening | Passed | 5.98 | 13 |
| conversations-file | Passed | 3.83 | 13 |
| song-file | Passed | 10.74 | 20 |
| mixer | Passed | 12.52 | 13 |
| routing | Passed | 13.55 | 13 |
| export-dialog | Passed | 184.06 | 13 |
| export-failure | Passed | 253.33 | 13 |
| op1 | Passed | 95.29 | 13 |
| prism | Passed | 46.05 | 13 |
| web-actions | Passed | 35.78 | 21 |
| controls-timeline | Passed | 4.76 | 20 |
| controls-notes | Passed | 7.72 | 13 |
| controls-mixer | Passed | 5.12 | 20 |
| controls-outputs | Passed | 6.14 | 20 |
| controls-sampling | Passed | 19.98 | 20 |
| controls-monitor | Passed | 12.36 | 22 |
| controls-workspace | Passed | 23.60 | 24 |
| controls-assistants | Passed | 25.74 | 46 |
| controls-signin | Passed | 12.22 | 52 |
| controls-discover | Passed | 14.35 | 55 |
| controls-torus | Passed | 17.10 | 13 |
| controls-flow | Passed | 13.81 | 20 |
| profile | Passed | 27.36 | 47 |
| feed | Passed | 25.77 | 50 |
| licensing | Passed | 7.87 | 43 |
| publish-audio | Passed | 33.61 | 46 |
| discovery-world | Passed | 29.50 | 43 |
| discover-previews | Passed | 9.87 | 36 |
| viewport | Passed | 24.47 | 29 |
| hashtree | Passed | 51.25 | 51 |
| unminified web-modules | Passed | 66.60 | 20 |
| unminified torus | Passed | 43.60 | 13 |
| unminified controls-torus | Passed | 26.05 | 13 |

### Checking the last 12 coverage gaps

The [earlier run](https://github.com/sandwichfarm/wubl/blob/5e90c7e275957ef8f9ad3b99286ed2f35165162d/docs/performance/rust/coverage.md) counted 12 lines without hits. We kept the same coverage rules. Before integrating the changes we compared each new path to [8cf0dce](https://github.com/sandwichfarm/wubl/commit/8cf0dce08f17d814ed03bdcc396b46a201719c0a) and added regressions at its public boundary. The [Torus surface at the time](https://github.com/sandwichfarm/wubl/blob/0e1f774097345f52e94b9c775dfc0497ffc09bac/devices/torus/src/instrument/app.tsx) later gained a [parameter listener](https://github.com/sandwichfarm/wubl/commit/aac747fe953fa6c072eb117c46186dd0d06b7a75). The slot and gesture implementations and their tests are unchanged.

| Area | Earlier misses | Change and comparison |
| --- | ---: | --- |
| [Automation](../../../apps/studio/test/music-arrangement-boundaries.test.ts) | 3 | Square, saw and descending ramp keep their one-tick jumps. Only sine and triangle use the smooth sampler. All 4,064,022 points matched across 233,280 cases. |
| [Piano](../../../devices/piano/test/voice-pressure.test.ts) | 1 | Voice selection now counts playing keys, checks for a retrigger and selects the same voice to fade in one pass. Keys fading after a steal retain their tails. |
| [Prism](../../../devices/prism/test/voice-timing.test.ts) | 4 | The two-way modulation loop only runs when both warp modes are at least 13. All 256 pairs of modes matched with both fixed and automated parameters. |
| [Torus surface](../../../devices/torus/test/probe-slots.test.ts) | 3 | Insertion and recovery share the same state initialization. All 81,030 slot comparisons across three orientations matched. |
| [Torus gestures](../../../devices/torus/test/gestures.test.ts) | 1 | Active contacts determine the gesture. All 292,485 transitions from 7,905 states matched, including a finger left after lifting another. |

The [Piano and Prism comparison](runs/oscillator-parity.jsonl.gz) records the reference and candidate PCM digests for every scenario. We rendered each twice on each build and compared the full byte arrays and responses. Wall-clock durations were excluded. The counts below are per build across both passes.

| Group | Cases | Renders | PCM bytes | Block replies | Report entries |
| --- | ---: | ---: | ---: | ---: | ---: |
| prism-fixed | 256 | 512 | 8,388,608 | 2,048 | 0 |
| prism-automation | 256 | 512 | 8,388,608 | 8,704 | 0 |
| prism-reciprocal-16x | 9 | 18 | 1,327,104 | 90 | 0 |
| piano-fixed | 18 | 36 | 1,032,192 | 648 | 120 |
| piano-switch | 18 | 36 | 1,032,192 | 648 | 156 |
| piano-timed | 18 | 36 | 1,032,192 | 648 | 72 |
| piano-pressure | 18 | 36 | 1,032,192 | 648 | 660 |
| **Total** | 593 | 1,186 | 22,233,088 | 13,434 | 1,008 |
