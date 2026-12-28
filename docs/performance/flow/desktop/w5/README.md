# W5 local macOS verification

The [W5 source](https://github.com/sandwichfarm/wubl/commit/a92266a67897c5e8c4ae0b725bccaca58111c05a) passed all 29 local build, static, coverage and desktop commands across five groups. Eleven commands belonged to the desktop group. All five groups recorded the same source digest before and after execution. These are functional and packaging results. Application performance and physical-device latency require separate measurements.

[Identity record](identity.json) · [SHA-256](SHA256SUMS) · [Registration](https://github.com/sandwichfarm/wubl/commit/bff0053317fec9188dda203a24dc0933cf40e0f0) · [W5 build records](../../registration/freeze.json) · [W4 build records](../../registration/preflight-w4.json) · [W4 local results](../)

| Local arm64 artifact | Verified identity |
| --- | --- |
| Runtime | Electron 45.7.0, Chromium 156.0.8078.129 |
| Toolchain | Node 26.14.0, Rust 1.99.1 |
| ZIP | 139,814,871 bytes, SHA-256 `17fe8a6806aa179a521f04daa8dcdd4639b60a13f1d7fae7d4269928ae50d570` |
| Studio in the app | 328 files, 29,260,742 bytes, package SHA-256 `c38f11bde4bdc38fe46981a30488c7d3d0f93403d1cbdc3c73e52e58b082be62` |
| Same Studio under the benchmark recipe | `tree-v1` SHA-256 `9150222cb0e05b485c5988a7122001c08ef60065d4ace13e07cad25b238c9327` |
| Instrumented Studio in Web and desktop | 328 files, 29,271,533 bytes, `tree-v1` SHA-256 `da26a0873556b8de612a6e14a5748d037f9b2938734cb7f87d22a35ef0407611` |

## Archive and measurement build

An independent readback compared both W4 and W5 ZIPs with their respective local and extracted apps. Each app contained 608 files, 321 directories and 14 links below its root. Contents, link targets and modes matched for all 943 members. The comparison excluded the ZIP’s separate macOS metadata entries. Both W5 copies and the staged app passed `codesign --verify --deep --strict`. These local ad hoc signatures establish no notarization or distribution identity.

The [package](../../../../../apps/desktop/archive.mjs) hashes a sorted JSON list of paths and file digests. The [benchmark](../../../../../tests/bench/sweep/artifacts.mjs) hashes each path, a zero byte and a hexadecimal digest in recursive directory order. The [observer](../../../../../tests/bench/standalone/stage.mjs) preserved the original Studio tree and installed the same instrumented Studio files in Web and desktop. The measurement helper was verified separately against its source and build receipt. The control builds, policy and order matched W4.

Across W4 and W5, 261 Studio files retained both name and contents. In each build, 66 paths were unique to that revision and `index.html` changed in place. The engine WebAssembly file changed. All 159 historical data chunks, the three other WebAssembly files, both notices and the generated processor policy stayed identical between revisions. Outside Studio, only the launcher signature and resource seal changed inside the app. The audio helper, relay, verifier and launcher bytes preceding its signature matched.

## Playback observations

The hidden packaged app used a simulated Rust driver. All [four iframe and WASM routes](../../../../../apps/desktop/test/flow-smoke.mjs) advanced three processors, reached a nonzero master level and reported zero XRUNs at the observation point. Offline master, source, vocoder and WAV digests matched across routes and against W4. The separate scene fixture began at frame 600 on each route. Seven [historical racks](../../../../../apps/desktop/test/flow-history.mjs) matched the audio reference. The last rack matched again after reopening and played with zero observed XRUNs.

The reopened mixed project preserved four exact pins. The three-second capture at 48 kHz reported no missing frames, four alternating notes 500 ms apart and an 18 dB change in each channel. The [detector](../../../../../iso/flow-playback.mjs) used 25 ms windows. Its first qualifying window started at 50 ms for W5 and 25 ms for W4. The recording was armed before the Space keypress, so these offsets cannot measure keypress latency.

The [W4 Linux failure](https://github.com/sandwichfarm/wubl/issues/226) remains a separate outcome. See [platform verification](../../platform/) for the Linux, Windows and Live records.
