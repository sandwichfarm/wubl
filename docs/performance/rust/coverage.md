# Production source coverage

The shared Rust code and the Studio hosts have separate source inventories. The native and Wasm runs reached every production line in the Rust inventory between them. The browser, desktop, module and CLI runs reached every measured line in the changed files. The [per-file list](runs/source-coverage.csv) records the remaining gaps in unchanged files.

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

The [local profile](https://github.com/sandwichfarm/wubl/commit/90687b1e0a729f4320b1338030de88ee514deaff) mapped all 714 production files. All **3,212 added executable lines** ran, including 194 in desktop code and 3,018 elsewhere. The inventory includes 12 uncovered lines that predate the port.

| Distinct source lines | Coverage |
| --- | ---: |
| Entire inventory | 59140/59152 (99.98%) |
| Added or modified files | 10676/10676 (100.00%) |
| New files | 1511/1511 (100.00%) |
| Added lines | 3212/3212 (100.00%) |

[Per-file spreadsheet with missing line numbers](runs/source-coverage.csv) · [Web counts](runs/web-coverage.json.gz) · [Rust counts](runs/rust-coverage.json.gz)

The inventory covers first-party production TypeScript, TSX, JavaScript and Svelte in Studio, Web, devices and packages, plus desktop CommonJS and CLI entry points. Rust has a separate LLVM report. Generated bindings, external dependencies and build and test scripts stay outside these application counts. Exact source lines count once. Each compiler produces its own branch and function identities.

### Test runners and instrumentation

| Runner | Files | Lines | Functions | Branches | Statements | Lines in changed files |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| node | 40 | 1629/1753 (92.93%) | 452/496 (91.13%) | 1633/1779 (91.79%) | 2223/2406 (92.39%) | 754/878 (85.88%) |
| electron | 10 | 467/1006 (46.42%) | 105/294 (35.71%) | 235/998 (23.55%) | 585/1408 (41.55%) | 229/417 (54.92%) |
| unit | 611 | 42583/48715 (87.41%) | 10427/12238 (85.20%) | 37341/47616 (78.42%) | 61273/72499 (84.52%) | 9332/10059 (92.77%) |
| browser | 447 | 30328/37377 (81.14%) | 12136/15276 (79.44%) | 27879/45613 (61.12%) | 51538/66077 (78.00%) | 7811/9284 (84.13%) |
| page | 429 | 29825/36650 (81.38%) | 12038/15117 (79.63%) | 27623/45112 (61.23%) | 50865/65080 (78.16%) | 7541/8846 (85.25%) |
| worker | 32 | 602/1744 (34.52%) | 121/440 (27.50%) | 342/1503 (22.75%) | 784/2637 (29.73%) | 320/522 (61.30%) |
| worklet | 3 | 121/145 (83.45%) | 14/15 (93.33%) | 56/92 (60.87%) | 141/178 (79.21%) | 97/121 (80.17%) |
| guest | 212 | 12206/13569 (89.96%) | 2474/2835 (87.27%) | 7921/12241 (64.71%) | 16585/18806 (88.19%) | 99/135 (73.33%) |
| homepage | 2 | 401/422 (95.02%) | 85/93 (91.40%) | 145/198 (73.23%) | 569/608 (93.59%) | — |
| fixtures | 448 | 11007/37406 (29.43%) | 4121/15296 (26.94%) | 7571/45617 (16.60%) | 17880/66121 (27.04%) | 3389/9289 (36.48%) |
| views | 162 | 1047/9270 (11.29%) | 413/3724 (11.09%) | 516/10477 (4.93%) | 1738/14545 (11.95%) | 144/2685 (5.36%) |
| torusLifecycle | 24 | 2682/4621 (58.04%) | 354/708 (50.00%) | 1224/3105 (39.42%) | 2855/5217 (54.72%) | 25/55 (45.45%) |
| unminifiedGuest | 212 | 16046/18293 (87.72%) | 2429/2827 (85.92%) | 7185/12561 (57.20%) | 24007/28904 (83.06%) | 136/177 (76.84%) |

The browser row combines page, worker and worklet samples. Guest covers 50 release payloads with hits in their own source. The additional unminified guest run uses independently matched script hashes and source maps to distinguish statements combined by minification. The fixtures row uses separate test builds. Torus lifecycle checks use a separate component build for React teardown and for a browser that blocks Wasm compilation. The views row covers isolated Svelte components and both ranges of a Prism control. Timing thresholds run separately.

| Unit and feature TypeScript inventory | Files | Lines | Functions | Branches |
| --- | ---: | ---: | ---: | ---: |
| 7023da4 | 579 | 33308/45335 (73.47%) | 7862/11559 | 30070/46379 |
| Port | 608 | 42583/46838 (90.92%) | 10427/11906 (87.58%) | 37341/46211 (80.81%) |

The inventories differ as algorithms moved into Rust. The TypeScript-only rows exclude TSX and component templates.

### Source areas and 57 profiled journeys

| Source area | Files | Distinct lines | Added lines | Unmapped files |
| --- | ---: | ---: | ---: | ---: |
| `apps/desktop` | 10 | 1006/1006 (100.00%) | 194/194 (100.00%) | 0 |
| `apps/studio/src` | 37 | 3912/3912 (100.00%) | 46/46 (100.00%) | 0 |
| `apps/studio/src/agent` | 52 | 4703/4703 (100.00%) | 127/127 (100.00%) | 0 |
| `apps/studio/src/analysis` | 9 | 1238/1238 (100.00%) | — | 0 |
| `apps/studio/src/audio` | 27 | 2514/2514 (100.00%) | 179/179 (100.00%) | 0 |
| `apps/studio/src/bench` | 9 | 924/924 (100.00%) | — | 0 |
| `apps/studio/src/chat-actions` | 4 | 72/72 (100.00%) | — | 0 |
| `apps/studio/src/gate` | 2 | 204/204 (100.00%) | — | 0 |
| `apps/studio/src/licenses` | 4 | 63/63 (100.00%) | — | 0 |
| `apps/studio/src/music` | 7 | 1654/1657 (99.82%) | — | 0 |
| `apps/studio/src/nostr` | 66 | 4157/4157 (100.00%) | 159/159 (100.00%) | 0 |
| `apps/studio/src/push` | 11 | 1865/1865 (100.00%) | — | 0 |
| `apps/studio/src/settings` | 15 | 273/273 (100.00%) | — | 0 |
| `apps/studio/src/sound` | 11 | 1508/1508 (100.00%) | 33/33 (100.00%) | 0 |
| `apps/studio/src/ui` | 113 | 9009/9009 (100.00%) | 1/1 (100.00%) | 0 |
| `apps/web` | 2 | 429/429 (100.00%) | — | 0 |
| `devices` | 165 | 15608/15617 (99.94%) | 7/7 (100.00%) | 0 |
| `packages/cli` | 10 | 315/315 (100.00%) | 4/4 (100.00%) | 0 |
| `packages/conformance` | 8 | 242/242 (100.00%) | 130/130 (100.00%) | 0 |
| `packages/cvm` | 4 | 50/50 (100.00%) | 1/1 (100.00%) | 0 |
| `packages/device` | 17 | 1902/1902 (100.00%) | 38/38 (100.00%) | 0 |
| `packages/engine` | 30 | 1578/1578 (100.00%) | 1307/1307 (100.00%) | 0 |
| `packages/host` | 19 | 1020/1020 (100.00%) | 601/601 (100.00%) | 0 |
| `packages/nostr` | 32 | 2647/2647 (100.00%) | 73/73 (100.00%) | 0 |
| `packages/op1` | 34 | 1676/1676 (100.00%) | — | 0 |
| `packages/protocol` | 2 | 210/210 (100.00%) | 40/40 (100.00%) | 0 |
| `packages/sdk` | 8 | 140/140 (100.00%) | 89/89 (100.00%) | 0 |
| `packages/shim` | 3 | 76/76 (100.00%) | 70/70 (100.00%) | 0 |
| `packages/worklet` | 3 | 145/145 (100.00%) | 113/113 (100.00%) | 0 |

| Isolated journey | Result | Seconds | Application scripts |
| --- | --- | ---: | ---: |
| settings | Passed | 4.28 | 57 |
| agent-chat | Passed | 23.31 | 57 |
| agent-delegation | Passed | 9.63 | 57 |
| agent-proposals | Passed | 8.31 | 57 |
| chat-actions | Passed | 10.87 | 58 |
| interactions | Passed | 19.03 | 57 |
| arrange | Passed | 10.78 | 57 |
| library | Passed | 37.00 | 64 |
| samples | Passed | 18.86 | 64 |
| mix-tools | Passed | 18.17 | 64 |
| agent | Passed | 29.08 | 65 |
| audio | Passed | 22.18 | 64 |
| sound | Passed | 20.97 | 65 |
| push | Passed | 29.06 | 66 |
| torus | Passed | 33.07 | 57 |
| web-modules | Passed | 50.18 | 64 |
| site | Passed | 18.22 | 1 |
| keystore | Passed | 23.83 | 84 |
| agent-passkey | Passed | 3.47 | 57 |
| chatgpt-plan | Passed | 7.45 | 57 |
| levels | Passed | 9.24 | 57 |
| timeline-zoom | Passed | 12.95 | 57 |
| chat-ux | Passed | 33.02 | 57 |
| composition-memory | Passed | 2.50 | 58 |
| live-listening | Passed | 5.82 | 57 |
| conversations-file | Passed | 2.96 | 57 |
| song-file | Passed | 10.54 | 64 |
| mixer | Passed | 12.56 | 57 |
| routing | Passed | 13.63 | 57 |
| export-dialog | Passed | 177.07 | 57 |
| export-failure | Passed | 265.78 | 57 |
| op1 | Passed | 95.49 | 57 |
| prism | Passed | 46.30 | 57 |
| web-actions | Passed | 36.08 | 65 |
| controls-timeline | Passed | 4.99 | 64 |
| controls-notes | Passed | 7.82 | 57 |
| controls-mixer | Passed | 5.26 | 64 |
| controls-outputs | Passed | 6.30 | 64 |
| controls-sampling | Passed | 20.24 | 64 |
| controls-monitor | Passed | 12.55 | 66 |
| controls-workspace | Passed | 23.82 | 68 |
| controls-assistants | Passed | 27.01 | 90 |
| controls-signin | Passed | 12.88 | 96 |
| controls-discover | Passed | 14.73 | 99 |
| controls-torus | Passed | 17.46 | 57 |
| controls-flow | Passed | 13.92 | 64 |
| profile | Passed | 34.40 | 92 |
| feed | Passed | 25.72 | 95 |
| licensing | Passed | 7.74 | 88 |
| publish-audio | Passed | 33.46 | 91 |
| discovery-world | Passed | 29.89 | 88 |
| discover-previews | Passed | 10.06 | 81 |
| viewport | Passed | 25.34 | 117 |
| hashtree | Passed | 52.74 | 96 |
| unminified web-modules | Passed | 66.99 | 64 |
| unminified torus | Passed | 43.42 | 57 |
| unminified controls-torus | Passed | 26.74 | 57 |

### Where the 12 unmeasured lines are

These lines predate the port. They remain in the denominator. The counts come from the same revision as the browser coverage table.

| File | Line numbers | Observation |
| --- | --- | --- |
| [Automation](../../../apps/studio/src/music/sections.ts#L141) | 141, 142, 143 | Square, saw and descending ramp use the discontinuity handler. It returns before the smooth oscillator samples these cases. |
| [Piano](../../../devices/piano/src/device.ts#L87) | 87 | No caller invokes the private voice’s active-state accessor. |
| [Prism](../../../devices/prism/src/device.ts#L365) | 365, 366, 367, 368 | The feedback loop requires both warp values to be at least 13. These four lower values use the fast path. |
| [Torus surface](../../../devices/torus/src/instrument/app.tsx#L1415) | 1415, 1423, 1424 | Insertion creates the body, anchor and note list together. The recovery loops did not need to grow them. |
| [Torus gestures](../../../devices/torus/src/instrument/gestures.ts#L164) | 164 | After lifting a tracked pointer, either multi-touch handling runs or a single touch leaves the set empty. |
