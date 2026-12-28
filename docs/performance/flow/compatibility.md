# Saved projects, module identity and isolation

> The [December 28 verification](integration/verification.md#compatibility-and-isolation) covers the integrated signed project loader, preserved guest bytes, archived racks, mixed graphs and the current Unicode state boundary. The earlier W8 measurements follow.

**All 49 saved-rack renders matched the original PCM and WAV fingerprints** across six browser configurations and a packaged macOS build. Each browser configuration also passed all four current iframe and Wasm source-to-effect combinations. The [two example projects](./interop.md) have separate evidence.

Wubl `47a0d07a` [pins FLOW `f40b3873`][pin]. The 09:12 UTC development build and current-projection replay on 26 December 2026 preceded the `5e2fccfd` source checkpoint. The saved-rack checks used that build at 09:25 UTC. The [changes through `47a0d07a`](https://github.com/sandwichfarm/wubl/compare/5e2fccfdd47f5a983bd1fbe247515cad820805f7...47a0d07af09be4a8eae13d9b162fd82712f02100) affect benchmark and coverage tooling only. The [replacement build](./registration/requalification.json) kept all 50 current document digests and both compiled pins. The [manifest](./compatibility.json) records the original artifacts, rack pins, environments and hashes. These functional checks exclude physical audio I/O, sustained playback, performance and deployment.

## Which bytes can run

| Selection | Inventory and admission |
| --- | --- |
| New built-in | [50 HTML modules][registry], plus Wasm builds of Acid and Saturate. The [first policy][policy] used guarded dispatch for 49 documents. After the [Torus qualification](./torus/) the [current policy](../../../packages/host/src/build-devices.ts) guards all 50. A separate processor can execute Saturate. |
| Pre-FLOW project | [50 Napplet documents][legacy] from `fcdf6ae9`. A [name-only rack][legacyTest] kept its bindings on re-save. Switching Acid to Wasm left the other slots unchanged. |
| Earlier standalone FLOW project | [Four inventories][history], each with 50 HTML and two Wasm programs, yield 208 approvals for 151 distinct documents and four binaries. `1468bd3f` has local evidence only and a separate coverage failure. [Restoration][store] requires exact ID, protocol, projection, digest and no event ID. After size and hash checks the [grant][grant] stays with that source and matching handle. Three Torus documents retain interactive presentation. |
| Signed or edited module | Studio [rechecks event ID, protocol, projection and digest][signed] on saved copies. [Untagged Web events][selectorWeb] retain Napplet semantics. [FLOW declarations][selector] use `T=flow` for HTML or `application/wasm` with `flow=wasm/1`. Signatures, copied HTML and project fields cannot confer [built-in privileges][select]. |

We rehashed all current and legacy bytes, 159 decoded pieces and 155 assembled artifacts. [Archive checks][archiveTest] exclude every older digest from current dispatch, worker and scalar tempo policies. Historical HTML keeps the packed binding and deferred dispatch. [Copied sources][sourceTest] received no privilege. Selecting a vocoder digest for Acid left that slot stopped. [Signed address][signedTest] and [project archive][archiveProject] tests cover replacement and selector tampering. Three earlier [CLI checks][signedCLI] covered historical NAP-FLOW selection and offline signing of HTML and Wasm dry runs. No module was published.

## Seven saved racks

The [Studio fixture][historyTest] checks saved pins against running handles and module bytes. Acid feeds Saturate, whose output drives a vocoder on another track. Unmarked cells use iframes. `Early` means identical bytes at `7287ff31` and `1468bd3f`. `Shared Wasm` also includes `73fd8bb5`.

| Rack | Acid | Saturate | Vocoder |
| ---: | --- | --- | --- |
| 1 | Early | Early | Early |
| 2 | `73fd8bb5` | `982f47e6` Wasm | Early |
| 3 | `982f47e6` Wasm | Shared Wasm | `73fd8bb5` |
| 4 | Current | `982f47e6` | `73fd8bb5` |
| 5 | `982f47e6` | Current | Current |
| 6 | Early | Current Wasm | `73fd8bb5` |
| 7 | Shared Wasm | `73fd8bb5` | `982f47e6` |

The racks and quarantine checks for four Brass revisions and one Torus used 18 archived and four current digests. [Current projection checks][currentTest] also covered Wasm Acid. Each [one-bar render][render] at 120 BPM produced 96,000 stereo frames per tap at 48 kHz, with no skipped modules. We compared the logged SHA-256 values for 192,000 interleaved Float32 samples per tap and the entire WAV against [`fcdf6ae9` fingerprints][reference].

| Output | SHA-256 |
| --- | --- |
| Master | `6e9b81732b5f5b73220ce3eb7e81e626cb6ba3129e8cb6d5c33838e14cbafe21` |
| Post-effect source | `81a1847d209a93ca18ba05dec8daaf3adea693af36da0cce20fbaa4537feb477` |
| Sidechain vocoder | `683c0fd5ac9810d29ea021a698a2f85db3467b3b72e90eb26d9c0d3ff735c453` |
| WAV, 384,044 bytes | `7600754e3973d3578c9c01fa3c230bb86db7012b3b4ef117a844f39e6df470c2` |

Chromium 159.0.8154.6, Firefox 159.0 and WebKit 27.2 ran at `/` and `/app/` with [muted output][mute]. Each loaded zero archive chunks at startup and 21 on demand. **Only rack 7** reopened disconnected and on a second [desktop launch][mac]. A [service worker in the fixture][cache] cached previously requested assets. Studio itself registered none. Four archive chunks came from this cache. The server and proxy closed before reload with zero further origin requests. Firefox enabled offline emulation after reload so its cache handler could run.

The [328-file Studio tree][tree] matched on Web and macOS before and after the checks. Electron 45.7.0 / Chromium 156.0.8078.129 used a simulated Rust driver. The short playback check recorded 5,120 frames, 40 callbacks, nine blocks per processor and zero XRUNs.

## Execution limits and refusal checks

[SDK pool limits][ceilings] apply per loaded SDK module. Reservations exclude browser overhead. Deadlines depend on browser scheduling.

| Path | Enforcement at this revision |
| --- | --- |
| Restricted HTML | [Opaque iframe][iframe] supervising a [QuickJS worker][strictTest]. Up to 16 pending or live instances reserve 56 MiB each. Source ≤1 MiB, fixed memory 32 MiB, heap 16 MiB, stack 256 KiB. [Interrupts][quickjs] limit setup to 1,024 polls or 250 ms and callbacks to 256 polls or 100 ms. Separate one-second watchdog for active calls. |
| Reviewed HTML | [Independently pinned][framePin] HTML up to 16 MiB runs under [sandbox and origin checks][frameTest]. Reviewed JavaScript is trusted and lacks QuickJS heap and execution bounds. |
| Reviewed JavaScript worker | [Placement][threshold] requires 32 or more eligible active inserts. Only [current noninteractive Saturate][gate] qualifies. FLOW verifies document and [program][worker] separately. Limits are 512 KiB program, 2 MiB wrapped, four pending or active reservations. Cancelled verification can hold a slot until settlement. [Failed admission][workerGate] cannot switch policies. |
| Wasm | [Artifacts][wasm] ≤4 MiB, one fixed private memory of 1–512 pages, no imports or start section. [Direct execution][wasmMount] is independently pinned and unmetered. Unpinned code defaults to a [verified metered copy][wasmTest] ≤16 MiB. [Fuel][meter] allows one million units for setup, eight million per control and 24,000 per Work tick clamped to 8–96 million. Up to four simultaneous launches, 128 total slots including at most 16 metered or interpreted, 128 MiB queued artifacts and 512 MiB guest memory. [Private copies][work] isolate input and output. |
| Processing session | Up to 256 packed or [51 native reservations][native] share 16 MiB for Work, outputs and retained evidence. [Wubl][mount] requires [finite samples][witness]. Magnitudes above 4 require identical main input at the same frame, channel and interval. A sidechain grants no exception. |

At `/`, each engine checked all 50 current HTML hashes and [rejected 53 invalid requests][workerTest] before activation. A fifth worker was denied once four were active. In a 32-chain fixture, workers at zero-based tracks 0, 8, 16 and 24 matched their [iframe counterparts][workerPCM] sample for sample over 24,000 post-effect frames before and after a drive edit. The unprivileged [single-document example][example] produced peak 0.25.

**Limits observed.** The [16 focused sample checks][witnessTest] used 512-frame blocks. Saturate’s fully dry internal mix delayed output by 21 frames at 48 kHz. The host rejected shifted ±5 impulses in iframe, worker and Wasm. Delayed ±4 passed. Older guests can also reject unchanged input above ±4. FLOW’s browser suite passed 165/165 and a [WebKit sequence][sequence] passed 28/28. In a separate instrumented Ubuntu WebKit [admission run][webkit], 15 of 16 metered workers became ready. The last reached its eight-second deadline. The cause was undetermined.

## Reproduction

Use the [pinned build scripts][build] and locked dependencies with Node 26.14.0, pnpm 10.24.0, Rust’s `wasm32-unknown-unknown` target and Playwright engines installed. The recorded machine was an Apple M4 Max running Darwin 24.6.0 arm64. From the Wubl root, run the focused checks after `pnpm build`.

```bash
export WUBL_TEST_CLOCK=1 WUBL_TEST_HIDDEN=1 WUBL_BENCH_HARDWARE=0
export WUBL_DIST=apps/studio/dist WUBL_ENGINES=chromium,firefox,webkit
node tests/e2e/flow-history.mjs
node tests/e2e/flow-studio.mjs
node tests/e2e/flow-processor.mjs
pnpm --dir vendor/flow test:browser
pnpm --dir vendor/flow exec node web/browser/wasm-webkit-probe.mjs
pnpm exec vitest run --project unit --no-file-parallelism \
  packages/host/test/archive.test.ts \
  apps/studio/test/{flow-history,flow-admission,flow-addresses,flow-router,flow-project,flow-archives,offline-spans}.test.ts
pnpm exec vitest run --project unit packages/host/test/saturate-witness.test.ts
pnpm exec vitest run --project tooling tests/tooling/publication-selectors.test.ts
```

For the local macOS check, run `pnpm desktop:build`, [extract and verify][pack] with `node apps/desktop/archive.mjs`, then run `node apps/desktop/test/flow-history.mjs --unpacked`. The focused archive and Studio suite passed 93 tests in eight files. Its 125/125 V8 executable lines cover only the six files listed in the manifest.

The manifest records SHA-256 for file and audio fingerprints. The HTML census hashes compact UTF-8 JSON mapping built-in IDs in registry order to lowercase HTML digests. The historical inventories use sorted keys grouped by projection and then ID. The Studio tree hashes sorted `[relativePath, fileDigest]` pairs as compact JSON. Log fingerprints identify the recorded runs. Fresh executions may differ in timestamps and generated IDs.

[pin]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/vendor/flow.json
[registry]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/scripts/device-registry.ts#L4-L17
[policy]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/packages/host/src/build-devices.ts#L39-L67
[legacy]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/apps/studio/legacy/README.md
[legacyTest]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/tests/e2e/flow-studio.mjs#L130-L143
[select]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/apps/studio/src/audio/module-source.ts#L32-L117
[history]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/packages/host/history/README.md
[store]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/packages/host/src/history-store.ts#L8-L59
[grant]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/packages/host/src/archive.ts#L8-L30
[archiveTest]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/packages/host/test/archive.test.ts#L35-L89
[sourceTest]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/apps/studio/test/flow-history.test.ts#L121-L191
[archiveProject]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/apps/studio/test/flow-archives.test.ts#L31-L67
[selector]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/packages/nostr/src/module-publication.ts#L17-L49
[selectorWeb]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/packages/nostr/src/web-selector.ts#L3-L13
[signed]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/apps/studio/src/audio/signed-devices.ts#L14-L78
[signedTest]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/apps/studio/test/flow-addresses.test.ts#L51-L111
[signedCLI]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/tests/tooling/publication-selectors.test.ts#L23-L67
[tree]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/apps/desktop/asset-digest.mjs#L5-L15
[historyTest]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/tests/e2e/flow-history.mjs#L59-L176
[reference]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/tests/e2e/fixtures/flow-studio-graph.mjs#L3-L11
[render]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/tests/e2e/fixtures/flow-studio-graph.mjs#L92-L134
[currentTest]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/tests/e2e/flow-studio.mjs#L76-L103
[cache]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/tests/e2e/fixtures/flow-studio-browser.mjs#L60-L82
[mute]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/tests/e2e/fixtures/static-probe.mjs#L49-L65
[mac]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/apps/desktop/test/flow-history.mjs#L9-L50
[threshold]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/apps/studio/src/audio/effect-placement.ts#L5-L60
[gate]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/packages/host/src/flow-placement.ts#L5-L26
[mount]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/packages/host/src/flow-mount.ts#L50-L84
[workerTest]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/tests/e2e/flow-processor.mjs#L53-L115
[workerPCM]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/tests/e2e/flow-processor.mjs#L134-L215
[example]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/packages/device/README.md
[witness]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/packages/protocol/src/audio-flow-spans.ts#L79-L113
[witnessTest]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/packages/host/test/saturate-witness.test.ts#L151-L209
[build]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/package.json#L5-L38
[pack]: https://github.com/sandwichfarm/wubl/blob/47a0d07af09be4a8eae13d9b162fd82712f02100/apps/desktop/archive.mjs#L36-L53
[ceilings]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/spec/isolation.md#L73-L123
[iframe]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/iframe.ts#L123-L152
[framePin]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/iframe-document.ts#L56-L80
[quickjs]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/strict/interpreter.ts#L28-L37
[strictTest]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/browser/strict.test.mjs#L216-L224
[frameTest]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/browser/iframe.test.mjs#L144-L255
[worker]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/processor.ts#L22-L74
[workerGate]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/browser/processor.test.mjs#L157-L214
[wasm]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/spec/wasm.md#L5-L74
[wasmMount]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/wasm.ts#L104-L123
[meter]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/wasm/fuel.ts#L6-L52
[wasmTest]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/browser/wasm-metered.test.mjs#L219-L231
[work]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/src/wasm/work.ts#L78-L103
[native]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/test/native-session.test.ts#L84-L175
[webkit]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/browser/wasm.test.mjs#L416-L421
[sequence]: https://github.com/sandwichfarm/flow/blob/f40b3873dc0a4f5f7e2276b74a4db19bf9ffd71e/web/browser/wasm-webkit-probe.mjs#L15-L38
