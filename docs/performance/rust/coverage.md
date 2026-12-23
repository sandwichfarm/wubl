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

The [local profile](https://github.com/sandwichfarm/wubl/commit/378a8ed3f84107c4860f6844817ce42412599885) mapped all 721 production files. All **3,806 added executable lines** ran, including 194 in desktop code and 3,612 elsewhere. The combined profile reached all **59,535 executable lines** in the application inventory.

| Distinct source lines | Coverage |
| --- | ---: |
| Entire inventory | 59535/59535 (100.00%) |
| Added or modified files | 15845/15845 (100.00%) |
| New files | 1728/1728 (100.00%) |
| Added lines | 3806/3806 (100.00%) |

[Per-file spreadsheet with missing line numbers](runs/source-coverage.csv) · [Web counts](runs/web-coverage.json.gz) · [Rust counts](runs/rust-coverage.json.gz)

The inventory covers first-party production TypeScript, TSX, JavaScript and Svelte in Studio, Web, devices and packages, plus desktop CommonJS and CLI entry points. Rust has a separate LLVM report. Generated bindings, external dependencies and build and test scripts stay outside these application counts. Exact source lines count once. Each compiler produces its own branch and function identities.

### Test runners and instrumentation

| Runner | Files | Lines | Functions | Branches | Statements | Lines in changed files |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| node | 40 | 1629/1808 (90.10%) | 452/506 (89.33%) | 1633/1801 (90.67%) | 2223/2471 (89.96%) | 754/933 (80.81%) |
| electron | 10 | 467/1006 (46.42%) | 105/294 (35.71%) | 237/998 (23.75%) | 586/1408 (41.62%) | 229/417 (54.92%) |
| unit | 618 | 43030/49089 (87.66%) | 10505/12303 (85.39%) | 37664/47869 (78.68%) | 61795/72922 (84.74%) | 12429/15075 (82.45%) |
| browser | 451 | 30451/37548 (81.10%) | 12159/15309 (79.42%) | 27996/45784 (61.15%) | 51668/66287 (77.95%) | 8246/9909 (83.22%) |
| page | 433 | 29933/36806 (81.33%) | 12059/15150 (79.60%) | 27734/45276 (61.26%) | 50984/65279 (78.10%) | 7850/9320 (84.23%) |
| worker | 33 | 621/1763 (35.22%) | 124/441 (28.12%) | 351/1516 (23.15%) | 801/2655 (30.17%) | 462/785 (58.85%) |
| worklet | 3 | 121/145 (83.45%) | 14/15 (93.33%) | 56/92 (60.87%) | 141/178 (79.21%) | 97/121 (80.17%) |
| guest | 215 | 12262/13665 (89.73%) | 2497/2856 (87.43%) | 7921/12290 (64.45%) | 16625/18898 (87.97%) | 3187/3395 (93.87%) |
| homepage | 2 | 401/422 (95.02%) | 85/93 (91.40%) | 145/198 (73.23%) | 569/608 (93.59%) | — |
| fixtures | 452 | 11113/37577 (29.57%) | 4142/15329 (27.02%) | 7650/45788 (16.71%) | 18009/66331 (27.15%) | 3586/9914 (36.17%) |
| views | 165 | 1072/9322 (11.50%) | 422/3741 (11.28%) | 535/10523 (5.08%) | 1797/14667 (12.25%) | 157/2720 (5.77%) |
| torusLifecycle | 28 | 2720/4664 (58.32%) | 364/719 (50.63%) | 1247/3161 (39.45%) | 2898/5270 (54.99%) | 1624/2748 (59.10%) |
| unminifiedGuest | 216 | 16186/18435 (87.80%) | 2452/2848 (86.10%) | 7244/12611 (57.44%) | 24153/29035 (83.19%) | 4386/4786 (91.64%) |

The browser row combines page, worker and worklet samples. Guest covers 50 release payloads with hits in their own source. The additional unminified guest run uses independently matched script hashes and source maps to distinguish statements combined by minification. The fixtures row uses separate test builds. Torus lifecycle checks use a separate component build for React teardown and for a browser that blocks Wasm compilation. The views row covers isolated Svelte components and both ranges of a Prism control. Timing thresholds run separately.

| Unit and feature TypeScript inventory | Files | Lines | Functions | Branches |
| --- | ---: | ---: | ---: | ---: |
| 7023da4 | 579 | 33308/45335 (73.47%) | 7862/11559 | 30070/46379 |
| Port | 615 | 43030/47223 (91.12%) | 10505/11974 (87.73%) | 37664/46464 (81.06%) |

The inventories differ as algorithms moved into Rust. The TypeScript-only rows exclude TSX and component templates.

### Source areas and 57 profiled journeys

| Source area | Files | Distinct lines | Added lines | Unmapped files |
| --- | ---: | ---: | ---: | ---: |
| `apps/desktop` | 10 | 1006/1006 (100.00%) | 194/194 (100.00%) | 0 |
| `apps/studio/src` | 38 | 3935/3935 (100.00%) | 69/69 (100.00%) | 0 |
| `apps/studio/src/agent` | 52 | 4703/4703 (100.00%) | 127/127 (100.00%) | 0 |
| `apps/studio/src/analysis` | 10 | 1238/1238 (100.00%) | 9/9 (100.00%) | 0 |
| `apps/studio/src/audio` | 28 | 2646/2646 (100.00%) | 322/322 (100.00%) | 0 |
| `apps/studio/src/bench` | 9 | 924/924 (100.00%) | — | 0 |
| `apps/studio/src/chat-actions` | 4 | 72/72 (100.00%) | — | 0 |
| `apps/studio/src/gate` | 2 | 204/204 (100.00%) | — | 0 |
| `apps/studio/src/licenses` | 4 | 63/63 (100.00%) | — | 0 |
| `apps/studio/src/music` | 7 | 1655/1655 (100.00%) | 6/6 (100.00%) | 0 |
| `apps/studio/src/nostr` | 66 | 4160/4160 (100.00%) | 171/171 (100.00%) | 0 |
| `apps/studio/src/push` | 11 | 1865/1865 (100.00%) | — | 0 |
| `apps/studio/src/settings` | 15 | 273/273 (100.00%) | — | 0 |
| `apps/studio/src/sound` | 11 | 1508/1508 (100.00%) | 33/33 (100.00%) | 0 |
| `apps/studio/src/ui` | 113 | 9009/9009 (100.00%) | 1/1 (100.00%) | 0 |
| `apps/web` | 2 | 429/429 (100.00%) | — | 0 |
| `devices` | 167 | 15738/15738 (100.00%) | 293/293 (100.00%) | 0 |
| `packages/cli` | 10 | 315/315 (100.00%) | 4/4 (100.00%) | 0 |
| `packages/conformance` | 8 | 243/243 (100.00%) | 131/131 (100.00%) | 0 |
| `packages/cvm` | 4 | 50/50 (100.00%) | 1/1 (100.00%) | 0 |
| `packages/device` | 18 | 1939/1939 (100.00%) | 84/84 (100.00%) | 0 |
| `packages/engine` | 30 | 1579/1579 (100.00%) | 1308/1308 (100.00%) | 0 |
| `packages/host` | 19 | 1030/1030 (100.00%) | 611/611 (100.00%) | 0 |
| `packages/nostr` | 32 | 2647/2647 (100.00%) | 73/73 (100.00%) | 0 |
| `packages/op1` | 34 | 1676/1676 (100.00%) | — | 0 |
| `packages/protocol` | 3 | 216/216 (100.00%) | 46/46 (100.00%) | 0 |
| `packages/sdk` | 8 | 194/194 (100.00%) | 143/143 (100.00%) | 0 |
| `packages/shim` | 3 | 73/73 (100.00%) | 67/67 (100.00%) | 0 |
| `packages/worklet` | 3 | 145/145 (100.00%) | 113/113 (100.00%) | 0 |

| Isolated journey | Result | Seconds | Application scripts |
| --- | --- | ---: | ---: |
| settings | Passed | 3.22 | 13 |
| agent-chat | Passed | 22.52 | 13 |
| agent-delegation | Passed | 9.00 | 13 |
| agent-proposals | Passed | 7.22 | 13 |
| chat-actions | Passed | 9.85 | 14 |
| interactions | Passed | 18.53 | 13 |
| arrange | Passed | 10.23 | 13 |
| library | Passed | 33.33 | 20 |
| samples | Passed | 17.03 | 20 |
| mix-tools | Passed | 16.36 | 20 |
| agent | Passed | 26.95 | 21 |
| audio | Passed | 21.01 | 20 |
| sound | Passed | 19.46 | 21 |
| push | Passed | 27.46 | 22 |
| torus | Passed | 31.33 | 13 |
| web-modules | Passed | 49.03 | 20 |
| site | Passed | 18.12 | 1 |
| keystore | Passed | 20.98 | 40 |
| agent-passkey | Passed | 2.99 | 13 |
| chatgpt-plan | Passed | 6.67 | 13 |
| levels | Passed | 8.30 | 13 |
| timeline-zoom | Passed | 12.31 | 13 |
| chat-ux | Passed | 31.40 | 13 |
| composition-memory | Passed | 2.19 | 14 |
| live-listening | Passed | 5.37 | 13 |
| conversations-file | Passed | 2.48 | 13 |
| song-file | Passed | 9.61 | 20 |
| mixer | Passed | 12.23 | 13 |
| routing | Passed | 13.21 | 13 |
| export-dialog | Passed | 156.56 | 13 |
| export-failure | Passed | 231.05 | 13 |
| op1 | Passed | 135.64 | 13 |
| prism | Passed | 46.03 | 13 |
| web-actions | Passed | 34.25 | 21 |
| controls-timeline | Passed | 4.83 | 20 |
| controls-notes | Passed | 7.28 | 13 |
| controls-mixer | Passed | 5.11 | 20 |
| controls-outputs | Passed | 5.99 | 20 |
| controls-sampling | Passed | 20.01 | 20 |
| controls-monitor | Passed | 12.44 | 22 |
| controls-workspace | Passed | 23.33 | 24 |
| controls-assistants | Passed | 23.98 | 46 |
| controls-signin | Passed | 12.15 | 52 |
| controls-discover | Passed | 14.44 | 55 |
| controls-torus | Passed | 15.89 | 13 |
| controls-flow | Passed | 13.88 | 20 |
| profile | Passed | 31.64 | 47 |
| feed | Passed | 26.22 | 50 |
| licensing | Passed | 7.67 | 43 |
| publish-audio | Passed | 32.09 | 46 |
| discovery-world | Passed | 29.47 | 43 |
| discover-previews | Passed | 10.07 | 36 |
| viewport | Passed | 24.20 | 29 |
| hashtree | Passed | 51.91 | 51 |
| unminified web-modules | Passed | 67.02 | 20 |
| unminified torus | Passed | 41.96 | 13 |
| unminified controls-torus | Passed | 25.28 | 13 |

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
