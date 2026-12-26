# Archived standalone FLOW built-ins

Studio opens an older song with the exact implementation selected when the song was saved. New selections still use the current registry. Unpinned projects retain the [original Napplet binding](../../../apps/studio/legacy/README.md). Signed publications and locally edited modules keep their own verification paths.

## What ships

The [application approvals](../src/history-releases.ts) cover 155 distinct modules from four inventories. Each inventory contains 50 HTML documents and two Wasm programs. Only Brass changed between the first two. Each fingerprint below is the SHA-256 of compact JSON with sorted keys, grouping the full digests by projection and then by device ID.

| Wubl revision | FLOW revision | Evidence | Pin inventory SHA-256 |
| --- | --- | --- | --- |
| [7287ff31](https://github.com/sandwichfarm/wubl/commit/7287ff31ae4acdf280e725dde1007d738c817bb9) | 59ae7b8b | [Studio archive](https://github.com/sandwichfarm/wubl/actions/runs/51769078273) | `aa2dc66f6d79b98287cccd904126cf720a40be0cfa0d884cfaf41f3033937851` |
| [1468bd3f](https://github.com/sandwichfarm/wubl/commit/1468bd3f322078c9c0e473301b42c03a5178902a) | 59ae7b8b | Local Studio chunks, their source maps and the device build log | `fd801c675383c87493ce72b0f71e6095241abd71758b0753af49c844361885dd` |
| [73fd8bb5](https://github.com/sandwichfarm/wubl/commit/73fd8bb55fecdb7022f3adad8d08d6338d8a3704) | 0d125fb7 | [Studio archive](https://github.com/sandwichfarm/wubl/actions/runs/51785901176) | `f6bdadb5039ad4ad5fa79cce98cc474d2708fc549c6f17104d461f182484f6ab` |
| [982f47e6](https://github.com/sandwichfarm/wubl/commit/982f47e680783f6c113cb6038163875c0ff10362) | 71874992 | Local inventory and [matching Studio archive](https://github.com/sandwichfarm/wubl/actions/runs/51837243219) | `17cb913530a83f3da4eeed9e1dc8e1dcf73976b471ffecf178d042a845ad0371` |

The local 1468bd3f run produced matching emitted and mapped bytes for every guest. Its coverage check failed on a separate worker source mismatch. It provides no release or successful coverage claim.

The original documents and binaries total 23,683,747 bytes. This directory stores 159 compressed data files totaling 7,500,721 bytes. Each JSON string is standard base64 of one gzip member. Its filename identifies the SHA-256 of the uncompressed piece. Ordinary modules use one piece. The three historical Torus documents split at byte offsets 466,020 and 4,575,491 to share their identical middle piece. Concatenate the uncompressed bytes in the approved order before hashing. HTML decoding retains any leading byte order mark. The [distribution notices](../../../apps/studio/public/history-notices.txt) accompany the archive.

## Admission and withdrawal

The [host archive API](../src/archive.ts) loads the [registry and reader](../src/history-store.ts) on demand. Only an approved combination of device ID, FLOW binding, projection and full digest without a signed identity can select data. The reader bounds the decoded length and verifies SHA-256 before issuing a permit. The live host authenticates the supplied bytes again before execution. Both quarantine and playback use this path. Each Wasm open owns a private allocation.

The permit belongs to the exact source object and its admitted handle. Copying a document, assigning a label or supplying a matching project hash cannot carry that permit to another guest. Only the trusted host may call `bindArchive` or assign the application pin in `DeviceMountOptions`. This identity check says nothing about whether a session is still active. The only approved interactive entries are the three Torus documents. Studio still checks the active route and mediates motion and fullscreen.

Concurrent opens of the same HTML share one pending decode. The reader releases that entry on success or failure. Historical HTML keeps its original binding and cannot select a processor worker. Each archived Wasm source remains mutable. The Wasm mount takes an independent copy and rechecks the digest before running the original ABI. A change to an authoring tool does not rewrite these bytes or correct a historical DSP limitation. Earlier guests may reject an unchanged mixer input beyond ±4. Studio must preserve that failure instead of silently clamping or replacing the input.

To withdraw an archived build, remove its approval independently of the payload. Reject any affected saved pin and require an explicit replacement. Never substitute a current release, a different projection or a more privileged binding. Review every proposed addition against authenticated release bytes, original host pins, delivery rights and isolation. A rebuilt module can have a different hash.

## Verification

Run the [archive tests](../test/archive.test.ts) and [Studio tests](../../../apps/studio/test/flow-history.test.ts) with `pnpm exec vitest run --project unit packages/host/test/archive.test.ts apps/studio/test/flow-history.test.ts`. After building Studio, `WUBL_ENGINES=chromium,firefox,webkit node tests/e2e/flow-history.mjs` checks both static mount points with a muted sink. The offline fixture caches only previously requested files, shuts down the server and its proxy, then reopens the saved project. A remote Web deployment needs those assets available locally for disconnected use. Desktop and Live include the complete static archive.

The [desktop smoke](../../../apps/desktop/test/flow-history.mjs) launches the packaged application twice with an isolated profile and simulated Rust output. It verifies the pinned graph and compares rendered samples and WAV bytes with the original Studio reference.
