# W6 local macOS release

The [W6 build](https://github.com/sandwichfarm/wubl/commit/839b9a046c8bd51c000d0289dafc78096c7b6434) passed 29 commands across 5 local qualification groups, including 11 desktop commands. The groups recorded the same source digest before and after execution. These records cover release identity and functional playback with the simulated Rust driver. They do not measure application performance or hardware latency.

[Identity record](identity.json) · [SHA-256](SHA256SUMS) · [W5 local results](../w5/) · [Package recipe](../../../../../apps/desktop/archive.mjs)

| Local arm64 artifact | Verified identity |
| --- | --- |
| Runtime | Electron 45.7.0, Chromium 156.0.8078.129 |
| Toolchain | Node 26.14.0, Rust 1.99.1 |
| ZIP | 139,816,514 bytes, SHA-256 `c4f16b16390b17d8590e143f918d6274e49ab9ccf02391b8a451f69241c6357d` |
| Studio in the app | 328 files, 29,262,210 bytes, package SHA-256 `6fde499af18852b503628f1b85f7e192105c7e34287895fbf88bf68fd79077c7` |
| Same release files under the benchmark recipe | `tree-v1` SHA-256 `57c6148e9a6548a0eb2b6fc110d665f4f6922c7bf390c9d7337c05936163c966` |

## Independent readback

The W6 ZIP matched the local and extracted W6 apps. The retained W5 apps and manifest matched their earlier identity. The W5 ZIP digest comes from its original receipt. Its ZIP bytes were unavailable for a second readback. Each app had 943 members below its root, including 608 files, 321 directories and 14 links. The readback compared file contents, link targets and modes. The separate macOS metadata entries were excluded from the member comparison. Both W6 copies passed `codesign --verify --deep --strict`. Signing was ad hoc. This check provides no evidence of notarization.

The [package digest](../../../../../apps/desktop/asset-digest.mjs) hashes a sorted JSON list of paths and file digests. The [benchmark digest](../../../../../tests/bench/sweep/artifacts.mjs) hashes each path, a zero byte and a hexadecimal digest in recursive directory order. Both Studio values above describe the original packaged files. This comparison excludes the instrumented build.

The releases shared 261 Studio paths with identical contents. W5 had 66 unique paths and W6 had 66. Only `index.html` changed in place. The engine WebAssembly file changed. The three other WebAssembly files, 159 historical data chunks, both notices and the generated processor policy retained their exact bytes. Outside Studio, only the launcher signature and resource seal changed inside the app. The audio helper, verifier, relay and launcher bytes preceding its signature matched.

## Playback observations

All [four iframe and WASM routes](../../../../../apps/desktop/test/flow-smoke.mjs) in the hidden packaged app advanced three processors, reached a nonzero master level and reported zero XRUNs at the observation point. Offline master, source, vocoder and WAV digests matched across routes and against W5. The separate scene fixture began at frame 600 on every route. Seven [historical racks](../../../../../apps/desktop/test/flow-history.mjs) matched the audio reference. The last rack matched again after reopening and played with zero observed XRUNs.

The reopened mixed project preserved four exact pins and recorded no missing frames over three seconds at 48 kHz. The [detector](../../../../../iso/flow-playback.mjs) found alternating notes in the windows starting at 25, 525, 1025, 1525 ms. The left channel fell by 18 dB and the right rose by 18 dB. Detection uses 25 ms windows and the recording starts before the playback keypress. These offsets cannot establish keypress latency.

The [W4 Linux failure](https://github.com/sandwichfarm/wubl/issues/226) remains a separate outcome. The [platform records](../../platform/) cover Linux, Windows and Live.
