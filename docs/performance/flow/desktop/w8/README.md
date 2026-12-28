# W8 local macOS release

The [W8 build](https://github.com/sandwichfarm/wubl/commit/acd831bfd5ab2626ceeefc15d2fcd692cf3ff9c4) passed 29 commands across 5 local qualification groups, including 11 desktop commands. The groups recorded the same source digest before and after execution. These records cover release identity and functional playback with the simulated Rust driver. They do not measure application performance or hardware latency.

[Identity record](identity.json) · [SHA-256](SHA256SUMS) · [W6 local results](../w6/) · [Package recipe](../../../../../apps/desktop/archive.mjs)

| Local arm64 artifact | Verified identity |
| --- | --- |
| Runtime | Electron 45.7.0, Chromium 156.0.8078.129 |
| Toolchain | Node 26.14.0, Rust 1.99.1 |
| ZIP | 139,818,016 bytes, SHA-256 `2739ee6ebdf4732df61c7bd89852e1e5a685eebc24c62d901ae80ae114aaef31` |
| Studio in the app | 328 files, 29,265,580 bytes, package SHA-256 `a8ba989ab7bad2b2545de1575f9caabbc1ea566ef2355f5211fe681aa843d635` |
| Same release files under the benchmark recipe | `tree-v1` SHA-256 `edc024dc70393cc5b3af97d7c11a0d23058a59e08fc030013cf753393e1e8983` |

## Independent readback

The source receipt matched the contents of all 3,817 tracked files at the W8 commit. Reproduce the receipt by hashing the bytes of each Git blob with SHA-256, mapping each repository path to its lowercase hexadecimal digest, then hashing the compact JSON object with sorted keys. The resulting SHA-256 is `b9b88b3fd260ab20b79f1b0adeed0ced72a903264276daccebade7bf1ec6b0d2`. The production changes since [W6](https://github.com/sandwichfarm/wubl/commit/839b9a046c8bd51c000d0289dafc78096c7b6434) were in the Rust planner.

The W8 ZIP matched the local and extracted W8 apps. The retained W6 ZIP and manifest matched the earlier W6 identity. Only the W8 apps were available for direct signature checks during this comparison. Each archived app had 943 members below its root, including 608 files, 321 directories and 14 links. The readback compared file contents, link targets and modes. The separate macOS metadata entries were excluded from the member comparison. Both W8 copies passed `codesign --verify --deep --strict`. Signing was ad hoc. This check provides no evidence of notarization.

The [package digest](../../../../../apps/desktop/asset-digest.mjs) hashes a sorted JSON list of paths and file digests. The [benchmark digest](../../../../../tests/bench/sweep/artifacts.mjs) hashes each path, a zero byte and a hexadecimal digest in recursive directory order. Both Studio values above describe the original packaged files. This comparison excludes the instrumented build.

The releases shared 261 Studio paths with identical contents. W6 had 66 unique paths and W8 had 66. Only `index.html` changed in place. The engine WebAssembly file changed. The three other WebAssembly files, 159 historical data chunks, both notices and the generated processor policy retained their exact bytes. Outside Studio, only the launcher signature and resource seal changed inside the app. The audio helper, verifier, relay and launcher bytes preceding its signature matched.

## Playback observations

All [four iframe and WASM routes](../../../../../apps/desktop/test/flow-smoke.mjs) in the hidden packaged app advanced three processors, reached a nonzero master level and reported zero XRUNs at the observation point. Offline master, source, vocoder and WAV digests matched across routes and against W6. The separate scene fixture began at frame 600 on every route. Seven [historical racks](../../../../../apps/desktop/test/flow-history.mjs) matched the audio reference. The last rack matched again after reopening and played with zero observed XRUNs.

The reopened mixed project preserved four exact pins and recorded no missing frames over three seconds at 48 kHz. The [detector](../../../../../iso/flow-playback.mjs) found alternating notes in the windows starting at 25, 525, 1025, 1525 ms. The left channel fell by 18 dB and the right rose by 18 dB. Detection uses 25 ms windows and the recording starts before the playback keypress. These offsets cannot establish keypress latency.

The [W4 Linux failure](https://github.com/sandwichfarm/wubl/issues/226) remains a separate outcome. The [platform records](../../platform/) cover Linux, Windows and Live.
