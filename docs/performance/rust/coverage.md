# Production source coverage

The shared Rust code and the Studio hosts have separate source inventories. The native and Wasm runs reached every production line in the Rust inventory between them. The browser, desktop, module, unit and CLI runs together reached all executable lines in the [application inventory](runs/source-coverage.csv). The tables also report branch and function coverage separately for each instrumented build. A line hit alone does not establish that every branch ran.

Use the [build and test guide](../../rust.md) to reproduce these runs. Each run below identifies the code it measured. Instrumentation and normal playback timing use different builds.

## Measured Rust coverage

[Reproduce the native and WebAssembly measurements](../../../scripts/coverage/rust.md). A source line counts once in the union. LLVM also reports lines inside functions, so the two line counts differ. The [full macOS arm64 run](https://github.com/sandwichfarm/wubl/commit/0917ac7a442d7c8623765c6040b601b8e44b644c) used nightly-2026-12-18 and real Wasm instances. The browser entry points exercise 7,650 of 7,687 source lines. The direct Rust API fixtures in Wasm cover the remaining 37. CI retains the source inventory, scope classifications, original exports and target summaries.

| Distinct production source lines | Union | Native | Wasm |
| --- | ---: | ---: | ---: |
| Entire inventory | 9876/9876 (100.00%) | 9209/9209 (100.00%) | 7650/7687 (99.52%) |
| Added or modified files | 9876/9876 (100.00%) | 9209/9209 (100.00%) | 7650/7687 (99.52%) |
| New files | 8332/8332 (100.00%) | 7665/7665 (100.00%) | 7650/7687 (99.52%) |
| Added lines | 8482/8482 (100.00%) | 7815/7815 (100.00%) | 7650/7687 (99.52%) |

### All 16 crates, standalone tests and raw LLVM totals

| Distinct source lines | Union | Native | Wasm |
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

The [local profile](https://github.com/sandwichfarm/wubl/commit/0e1f774097345f52e94b9c775dfc0497ffc09bac) mapped all 715 production files. All **3,298 added executable lines** ran, including 194 in desktop code and 3,104 elsewhere. The combined profile reached all **59,142 executable lines** in the application inventory.

| Distinct source lines | Coverage |
| --- | ---: |
| Entire inventory | 59142/59142 (100.00%) |
| Added or modified files | 13534/13534 (100.00%) |
| New files | 1533/1533 (100.00%) |
| Added lines | 3298/3298 (100.00%) |

[Executable lines by source file](runs/source-coverage.csv) · [Web counts](runs/web-coverage.json.gz) · [Rust counts](runs/rust-coverage.json.gz)

We also replayed the two CI checks separately against the local profiles. The browser and CLI check reached 58,136 of 58,136 lines. The desktop check reached 1,006 of 1,006. Every file belonged to exactly one check. The counts matched the combined profile for every file.

The inventory covers first-party production TypeScript, TSX, JavaScript and Svelte in Studio, Web, devices and packages, plus desktop CommonJS and CLI entry points. Rust has a separate LLVM report. Generated bindings, external dependencies and build and test scripts stay outside these application counts. Exact source lines count once. Each compiler produces its own branch and function identities.

### Test runners and instrumentation

| Runner | Files | Lines | Functions | Branches | Statements | Lines in changed files |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| node | 40 | 1629/1753 (92.93%) | 452/496 (91.13%) | 1633/1779 (91.79%) | 2223/2406 (92.39%) | 754/878 (85.88%) |
| electron | 10 | 467/1006 (46.42%) | 105/294 (35.71%) | 237/998 (23.75%) | 586/1408 (41.62%) | 229/417 (54.92%) |
| unit | 612 | 42590/48703 (87.45%) | 10433/12241 (85.23%) | 37334/47586 (78.46%) | 61273/72469 (84.55%) | 10347/12804 (80.81%) |
| browser | 447 | 30329/37379 (81.14%) | 12137/15277 (79.45%) | 27888/45612 (61.14%) | 51537/66078 (77.99%) | 7962/9483 (83.96%) |
| page | 429 | 29826/36652 (81.38%) | 12039/15118 (79.63%) | 27632/45111 (61.25%) | 50864/65081 (78.15%) | 7692/9045 (85.04%) |
| worker | 32 | 602/1744 (34.52%) | 121/440 (27.50%) | 342/1503 (22.75%) | 784/2637 (29.73%) | 320/522 (61.30%) |
| worklet | 3 | 121/145 (83.45%) | 14/15 (93.33%) | 56/92 (60.87%) | 141/178 (79.21%) | 97/121 (80.17%) |
| guest | 213 | 12211/13565 (90.02%) | 2480/2837 (87.42%) | 7918/12214 (64.83%) | 16589/18788 (88.30%) | 1783/1896 (94.04%) |
| homepage | 2 | 401/422 (95.02%) | 85/93 (91.40%) | 144/198 (72.73%) | 569/608 (93.59%) | — |
| fixtures | 448 | 11009/37408 (29.43%) | 4122/15297 (26.95%) | 7572/45616 (16.60%) | 17882/66122 (27.04%) | 3468/9488 (36.55%) |
| views | 162 | 1047/9270 (11.29%) | 413/3724 (11.09%) | 516/10477 (4.93%) | 1738/14545 (11.95%) | 144/2685 (5.36%) |
| torusLifecycle | 25 | 2684/4609 (58.23%) | 358/710 (50.42%) | 1222/3099 (39.43%) | 2859/5205 (54.93%) | 1011/1875 (53.92%) |
| unminifiedGuest | 213 | 16043/18281 (87.76%) | 2434/2829 (86.04%) | 7181/12532 (57.30%) | 24004/28875 (83.13%) | 2613/2822 (92.59%) |

The browser row combines page, worker and worklet samples. Guest covers 50 release payloads with hits in their own source. The additional unminified guest run uses independently matched script hashes and source maps to distinguish statements combined by minification. The fixtures row uses separate test builds. Torus lifecycle checks use a separate component build for React teardown and for a browser that blocks Wasm compilation. The views row covers isolated Svelte components and both ranges of a Prism control. Timing thresholds run separately.

| Unit and feature TypeScript inventory | Files | Lines | Functions | Branches |
| --- | ---: | ---: | ---: | ---: |
| 7023da4 | 579 | 33308/45335 (73.47%) | 7862/11559 | 30070/46379 |
| Port | 609 | 42590/46839 (90.93%) | 10433/11912 (87.58%) | 37334/46181 (80.84%) |

The inventories differ as algorithms moved into Rust. The TypeScript-only rows exclude TSX and component templates.

### Source areas and 57 profiled journeys

| Source area | Files | Distinct lines | Added lines | Unmapped files |
| --- | ---: | ---: | ---: | ---: |
| `apps/desktop` | 10 | 1006/1006 (100.00%) | 194/194 (100.00%) | 0 |
| `apps/studio/src` | 37 | 3912/3912 (100.00%) | 46/46 (100.00%) | 0 |
| `apps/studio/src/agent` | 52 | 4703/4703 (100.00%) | 127/127 (100.00%) | 0 |
| `apps/studio/src/analysis` | 9 | 1238/1238 (100.00%) | — | 0 |
| `apps/studio/src/audio` | 27 | 2517/2517 (100.00%) | 182/182 (100.00%) | 0 |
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
| `devices` | 166 | 15605/15605 (100.00%) | 83/83 (100.00%) | 0 |
| `packages/cli` | 10 | 315/315 (100.00%) | 4/4 (100.00%) | 0 |
| `packages/conformance` | 8 | 242/242 (100.00%) | 130/130 (100.00%) | 0 |
| `packages/cvm` | 4 | 50/50 (100.00%) | 1/1 (100.00%) | 0 |
| `packages/device` | 17 | 1902/1902 (100.00%) | 38/38 (100.00%) | 0 |
| `packages/engine` | 30 | 1579/1579 (100.00%) | 1308/1308 (100.00%) | 0 |
| `packages/host` | 19 | 1020/1020 (100.00%) | 601/601 (100.00%) | 0 |
| `packages/nostr` | 32 | 2647/2647 (100.00%) | 73/73 (100.00%) | 0 |
| `packages/op1` | 34 | 1676/1676 (100.00%) | — | 0 |
| `packages/protocol` | 2 | 210/210 (100.00%) | 40/40 (100.00%) | 0 |
| `packages/sdk` | 8 | 140/140 (100.00%) | 89/89 (100.00%) | 0 |
| `packages/shim` | 3 | 76/76 (100.00%) | 70/70 (100.00%) | 0 |
| `packages/worklet` | 3 | 145/145 (100.00%) | 113/113 (100.00%) | 0 |

| Isolated journey | Result | Seconds | Application scripts |
| --- | --- | ---: | ---: |
| settings | Passed | 4.67 | 57 |
| agent-chat | Passed | 23.49 | 57 |
| agent-delegation | Passed | 9.73 | 57 |
| agent-proposals | Passed | 8.91 | 57 |
| chat-actions | Passed | 11.00 | 58 |
| interactions | Passed | 19.23 | 57 |
| arrange | Passed | 10.95 | 57 |
| library | Passed | 37.38 | 64 |
| samples | Passed | 19.12 | 64 |
| mix-tools | Passed | 18.36 | 64 |
| agent | Passed | 29.20 | 65 |
| audio | Passed | 22.66 | 64 |
| sound | Passed | 21.49 | 65 |
| push | Passed | 30.02 | 66 |
| torus | Passed | 34.79 | 57 |
| web-modules | Passed | 52.56 | 64 |
| site | Passed | 18.41 | 1 |
| keystore | Passed | 24.91 | 84 |
| agent-passkey | Passed | 3.58 | 57 |
| chatgpt-plan | Passed | 7.87 | 57 |
| levels | Passed | 9.36 | 57 |
| timeline-zoom | Passed | 13.07 | 57 |
| chat-ux | Passed | 33.64 | 57 |
| composition-memory | Passed | 2.77 | 58 |
| live-listening | Passed | 5.85 | 57 |
| conversations-file | Passed | 3.17 | 57 |
| song-file | Passed | 10.83 | 64 |
| mixer | Passed | 12.90 | 57 |
| routing | Passed | 13.85 | 57 |
| export-dialog | Passed | 178.25 | 57 |
| export-failure | Passed | 262.06 | 57 |
| op1 | Passed | 95.62 | 57 |
| prism | Passed | 46.77 | 57 |
| web-actions | Passed | 36.89 | 65 |
| controls-timeline | Passed | 4.95 | 64 |
| controls-notes | Passed | 8.23 | 57 |
| controls-mixer | Passed | 5.31 | 64 |
| controls-outputs | Passed | 6.37 | 64 |
| controls-sampling | Passed | 20.46 | 64 |
| controls-monitor | Passed | 12.79 | 66 |
| controls-workspace | Passed | 24.14 | 68 |
| controls-assistants | Passed | 27.07 | 90 |
| controls-signin | Passed | 13.04 | 96 |
| controls-discover | Passed | 14.91 | 99 |
| controls-torus | Passed | 17.75 | 57 |
| controls-flow | Passed | 13.91 | 64 |
| profile | Passed | 36.31 | 92 |
| feed | Passed | 25.85 | 95 |
| licensing | Passed | 7.81 | 88 |
| publish-audio | Passed | 33.29 | 91 |
| discovery-world | Passed | 29.95 | 88 |
| discover-previews | Passed | 10.16 | 81 |
| viewport | Passed | 25.88 | 117 |
| hashtree | Passed | 52.89 | 96 |
| unminified web-modules | Passed | 67.82 | 64 |
| unminified torus | Passed | 44.89 | 57 |
| unminified controls-torus | Passed | 27.13 | 57 |

### Checking the last 12 coverage gaps

The [earlier run](https://github.com/sandwichfarm/wubl/blob/5e90c7e275957ef8f9ad3b99286ed2f35165162d/docs/performance/rust/coverage.md) counted 12 lines without hits. We kept the same coverage rules. Before integrating the changes we compared each new path to [8cf0dce](https://github.com/sandwichfarm/wubl/commit/8cf0dce08f17d814ed03bdcc396b46a201719c0a) and added regressions at its public boundary.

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
