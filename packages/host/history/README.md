# Archived standalone FLOW built-ins

Studio opens an older song with the exact implementation selected when the song was saved. New selections still use the current registry. Unpinned projects retain the [original Napplet documents](../../../apps/studio/legacy/README.md) through the isolated FLOW adapter. Signed publications and locally edited modules keep their own verification paths.

## What ships

The [application approvals](../src/history-releases.ts) cover 256 distinct archived modules across seven inventories. The first five contain 50 HTML documents and two Wasm programs each. Only Brass changed between the first two. Both Wasm programs in the fifth inventory are still current, so its 50 HTML documents are the only additions from that build. The sixth inventory contains 50 HTML documents and no Wasm programs. The seventh contains 50 HTML documents and two Wasm programs. Only Torus changed after that build. Each fingerprint below is the SHA-256 of compact JSON with sorted keys, grouping the full digests by projection and then by device ID. The sixth uses an empty Wasm map.

| Wubl revision | FLOW revision | Evidence | Pin inventory SHA-256 |
| --- | --- | --- | --- |
| [7287ff31](https://github.com/sandwichfarm/wubl/commit/7287ff31ae4acdf280e725dde1007d738c817bb9) | 59ae7b8b | [Studio archive](https://github.com/sandwichfarm/wubl/actions/runs/51769078273) | `aa2dc66f6d79b98287cccd904126cf720a40be0cfa0d884cfaf41f3033937851` |
| [1468bd3f](https://github.com/sandwichfarm/wubl/commit/1468bd3f322078c9c0e473301b42c03a5178902a) | 59ae7b8b | Local Studio chunks, their source maps and the device build log | `fd801c675383c87493ce72b0f71e6095241abd71758b0753af49c844361885dd` |
| [73fd8bb5](https://github.com/sandwichfarm/wubl/commit/73fd8bb55fecdb7022f3adad8d08d6338d8a3704) | 0d125fb7 | [Studio archive](https://github.com/sandwichfarm/wubl/actions/runs/51785901176) | `f6bdadb5039ad4ad5fa79cce98cc474d2708fc549c6f17104d461f182484f6ab` |
| [982f47e6](https://github.com/sandwichfarm/wubl/commit/982f47e680783f6c113cb6038163875c0ff10362) | 71874992 | Local inventory and [matching Studio archive](https://github.com/sandwichfarm/wubl/actions/runs/51837243219) | `17cb913530a83f3da4eeed9e1dc8e1dcf73976b471ffecf178d042a845ad0371` |
| [74a7b53c](https://github.com/sandwichfarm/wubl/commit/74a7b53caf2c19308d2ecaa205c1284daad195d3) | f40b3873 | Local draft output, generated registry and [independent inventory](../../../docs/performance/flow/compatibility.json) | `31cb328dd6bb1221305a55089a324fb91ad43fcac97ee4fc9d64447038ce9fa6` |
| `284ed64b` | f40b3873 | Frozen local trial, staged and plain registries, original HTML files | `e33419988f51103b0546c46b532ce38de97dd10d36f50010cd928eb8b316dd37` |
| [5c79ae02](https://github.com/sandwichfarm/wubl/commit/5c79ae02247a9dfc27625b35f79a3ab7547bf27c) | 09d139f5 | [Integrated build](../../../docs/performance/flow/integration/verification.md) and [HTML inventory](../../../tests/tooling/device-registry.test.ts) | `190c1dadfa87a888015a71f658fd76825886aba363473c274f82dc9d90fd0641` |

The local 1468bd3f run produced matching emitted and mapped bytes for every guest. Its coverage check failed on a separate worker source mismatch. It provides no release or successful coverage claim.

The 74a7b53c draft used the same pin inventory recorded at 47a0d07a. The SHA-256 of just its sorted HTML pin map is `c192f1a4501cb34d4a0b8b15f12f9ac486b194e1776ced004e1bf7bf358ff86a`. The 50 archived HTML documents total 7,859,848 bytes. The earlier draft's [device binding](https://github.com/sandwichfarm/wubl/blob/74a7b53caf2c19308d2ecaa205c1284daad195d3/packages/device/src/flow.ts) supports the archive's packed profile. Playback keeps the original module digest and uses deferred iframe dispatch. The separate Saturate worker remains reserved for its current reviewed release.

The frozen trial used Wubl `284ed64b20c0e767fedd0fd73c4c912b3eeb3094`. Its sealed manifest, `freeze.json` SHA-256 `725d4b9e5f39fd825b93a9198b7c9f97d71aa64f9e9e3385b099c79050aedd3c`, lists all 50 digests. The SHA-256 of the sorted array of HTML ID and digest pairs is `972693b0a8c3f6c6d36d2dfd8adad56dad8206433dbc84c6648ef5fe3baacfcb`. Each document matched the generated registry, both emitted Studio builds and the original HTML. The 7,883,771 archived bytes retain their guarded native iframe binding. Restoring those pins does not change the trial's rejected product verdict.

The integrated Torus document at `5c79ae02` and `f272cd52` has SHA-256 `eeb0a111ae49f8f29b7a7d3f111d0abae00f91879540fe5b2362e234092f01a1`. Its 5,622,408 bytes match the original integration build. This revision sends preset controls and scene data separately. Songs pinned to it keep that behavior. New selections send the entire preset in one edit.

The archived documents and binaries total 45,049,774 bytes. This directory stores 263 compressed data files totaling 11,665,221 bytes. Each JSON string is standard base64 of one gzip member. Its filename identifies the SHA-256 of the uncompressed piece. Ordinary modules use one piece. The six historical Torus documents split at byte offsets 466,020 and 4,575,491 to share their identical middle piece. Concatenate the uncompressed bytes in the approved order before hashing. HTML decoding retains any leading byte order mark. The [distribution notices](../../../apps/studio/public/history-notices.txt) accompany the archive.

## Admission and withdrawal

The [host archive API](../src/archive.ts) loads the [registry and reader](../src/history-store.ts) on demand. Only an approved combination of device ID, FLOW binding, projection and full digest without a signed identity can select data. The reader bounds the decoded length and verifies SHA-256 before issuing a permit. The live host authenticates the supplied bytes again before execution. Both quarantine and playback use this path. Each Wasm open owns a private allocation.

The permit belongs to the exact source object and its admitted handle. Copying a document, assigning a label or supplying a matching project hash cannot carry that permit to another guest. Only the trusted host may call `bindArchive` or assign the application pin in `DeviceMountOptions`. This identity check says nothing about whether a session is still active. The [frame policy](../src/flow-placement.ts) accepts only the original verified source to select a native archive profile. It rejects a mismatched pin, altered grant, copied source or previously admitted handle. Historical HTML cannot request a processor worker.

Only the six Torus documents retain interactive presentation. The four packed revisions and the integrated native revision support Studio-mediated motion and fullscreen on an active route. The native trial version predates those controls. Studio withholds the corresponding permissions and signals, and limits its interactive presentation to live tracks. All six frames retain the sandbox and direct sensor and fullscreen restrictions.

Concurrent opens of the same HTML share one pending decode. The reader releases that entry on success or failure. Each archived Wasm source remains mutable. The Wasm mount takes an independent copy and rechecks the digest before running the original ABI. A change to an authoring tool does not rewrite these bytes or correct a historical DSP limitation. Earlier guests may reject an unchanged mixer input beyond ±4. Studio must preserve that failure instead of silently clamping or replacing the input.

The 74a7b53c SDK stored surface state within the [entire 65,536-byte CBOR metadata budget](https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/cbor.ts). The host still sends inline patches that fit. Those historical [signal receivers](https://github.com/sandwichfarm/wubl/blob/74a7b53caf2c19308d2ecaa205c1284daad195d3/packages/protocol/src/audio-flow-samples.ts) reject extra data on a state restore. An oversized patch for those historical guests stops the session.

The native trial SDK can restore 131,072 UTF-16 units and save that many Latin-1 units. A save containing wider characters is limited to 131,028 units by that SDK's single Signal batch. The [current SDK](../../protocol/src/audio-flow-state.ts) supports all 131,072 UTF-16 units in both directions. The host cannot truncate a patch, change the document or switch a saved pin automatically.

To withdraw an archived build, remove its approval independently of the payload. Reject any affected saved pin and require an explicit replacement. Never substitute a current release, a different projection or a more privileged binding. Review every proposed addition against authenticated release bytes, original host pins, delivery rights and isolation. A rebuilt module can have a different hash.

## Verification

Run the [archive tests](../test/archive.test.ts) and [Studio tests](../../../apps/studio/test/flow-history.test.ts) with `pnpm exec vitest run --project unit packages/host/test/archive.test.ts apps/studio/test/flow-history.test.ts`. After building Studio, `WUBL_ENGINES=chromium,firefox,webkit node tests/e2e/flow-history.mjs` checks both static mount points with a muted sink.

The [draft song](../../../tests/e2e/fixtures/draft-74a7b53c.wubl.json) and [native trial song](../../../tests/e2e/fixtures/native-284ed64b.wubl.json) were saved from their respective Studio builds with **File → Export → Song file** after running the [standard rack setup](../../../tests/e2e/fixtures/flow-studio-graph.mjs). Both Web and desktop import each original file, compare all three saved pins with the running handles and recomputed module hashes, and check the PCM and WAV against the same reference as the seven earlier mixed racks.

The offline fixture caches only previously requested files, shuts down the server and its proxy, then reopens the saved project. A remote Web deployment needs those assets available locally for disconnected use. Desktop and Live include the complete static archive.

The [desktop smoke](../../../apps/desktop/test/flow-history.mjs) launches the packaged application twice with an isolated profile and simulated Rust output. It verifies the pinned graph and compares rendered samples and WAV bytes with the original Studio reference.
