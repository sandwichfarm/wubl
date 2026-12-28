# Local macOS application

Independent readback verified all 943 members of the extracted W4 app against the local arm64 build. This included the contents and modes of 608 files, 321 directories and 14 links. Both app copies passed `codesign --verify --deep --strict`. Signing was ad hoc. Playback used the hidden test window and a paced simulated driver. This exercise cannot establish hardware latency or notarization.

[Identity record](identity.json) · [SHA-256](SHA256SUMS) · [Package recipe](../../../../apps/desktop/archive.mjs) · [Observer staging](../../../../tests/bench/standalone/stage.mjs) · [Registered builds](../registration/preflight-w4.json)

| Check | Value |
| --- | --- |
| Source | [3b59dea8](https://github.com/sandwichfarm/wubl/commit/3b59dea84f92ba4dc2bb999dfb9254cb8a3eb571) |
| Runtime | Electron 45.7.0, Chromium 156.0.8078.129 |
| Toolchain | Node 26.14.0, Rust 1.99.1 |
| Local archive | 139,814,147 bytes, SHA-256 `06e60390bc6f6c96a92bdb7b05813ab16a54507622c24961b5f6b0aec96944f1` |
| Ordinary Studio in the package | 328 files, 29,264,042 bytes, SHA-256 `ff09b80e4b87ab2a509c5b4a4332a59fd76557ff9fe6927016fc81804bef751a` |
| Ordinary Studio in the comparison manifest | `tree-v1` SHA-256 `4a89df656735de5fe80b62839fb62b3ddc3f770983c28f719d6894c470e302a1` |
| Studio with the measurement hooks | 328 files, 29,274,833 bytes, `tree-v1` SHA-256 `3223970f2fe6150d1686845f7e937c49743d9163e5c9eb7a1c1f25485f5d8a5f` |

The package hashes a sorted JSON list of path and file digest pairs. The operator hashes each path, a zero byte and a hexadecimal digest in recursive directory order. The first two Studio values identify identical bytes under these two recipes. The observer build adds graph, sink and routing measurements. The identity record distinguishes its helper, signature and Studio tree from the original application.

Only the [Torus receiver choice](../torus/) changed in production between the first and amended registrations. The browser assets had identical content after normalizing the affected filename references and that policy value. The [four projection routes](../../../../apps/desktop/test/flow-smoke.mjs), [historical projects](../../../../apps/desktop/test/flow-history.mjs) and [ordinary file import](../interop.md) have separate functional receipts. See [platform verification](../platform/) for the Linux, Windows and Live checks.
