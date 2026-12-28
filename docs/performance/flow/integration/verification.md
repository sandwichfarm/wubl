# Integrated build verification

The checked Wubl tree is [5c79ae02](https://github.com/sandwichfarm/wubl/commit/5c79ae02247a9dfc27625b35f79a3ab7547bf27c), built with [FLOW 09d139f5](https://github.com/sandwichfarm/flow/commit/09d139f5f88992b489c5cd81d57917817d850266). The [checks record](receipts/checks.json) identifies the source trees, run windows, exit codes, log fingerprints and native binaries. The [application results](measured.md) use the separately registered observer stage. Functional journeys do not add positions to that comparison.

## What was built

The clean Web Studio tree and both copies of Studio inside the local arm64 Mac application match SHA-256 `dd3235883aa1484ccc82bc166596fb4aa3147f052b0487c89bf355a8d7394dbb` using [the package asset digest](../../../../apps/desktop/asset-digest.mjs). The locally signed ZIP has SHA-256 `c6729a5fad1829e1cb4e277ab1349b7e388d2fb70d07f00e66247d1702e9a9c5`. The available icon format was `.icns`. The packager warned that the optional `.icon` format was absent. Packaging verified the ad hoc signature and the extracted binaries. There was no system installation or release.

The [member comparison](receipts/package-members.json) checked every path and SHA-256 digest in five local packages. The first three packages (`b6a1fc64`, `c8721a93` and `0b74df8f`) matched each other. The type declarations in `7c024f1e` changed the bundled Studio assets. All 2,357 paths and digests in that build and the final one matched. The signed application executable changed between groups. All three native sidecars stayed identical across the five packages. The raw ZIP files have distinct hashes.

The [complete Web inventory](receipts/distribution.json) contains 429 files, 33,009,072 bytes raw and 16,896,033 bytes with each file compressed independently at gzip level 9. Of these, 263 filenames beginning with `history-` account for 8,406,261 gzip bytes. The earlier saved `74a7b53c` build totals 14,109,550 gzip bytes. That draft snapshot lacks a frozen package guarantee. The clean `284ed64b` trial distribution totaled 6,073,652 bytes by the same method. These are whole directories, including modules the first page might never request. [Issue #220](https://github.com/sandwichfarm/wubl/issues/220) tracks the distribution cost.

The operator fingerprints the same Studio files with a different tree encoding. Its registration records the original and observed bundles separately. See [replay and identity](replay.md).

## Local checks

| Area | Command or evidence | Result |
|---|---|---|
| Stacked branch | `pnpm slop --base feat/rust-port --committed` and `pnpm slop:test` | Clean against [fcdf6ae9](https://github.com/sandwichfarm/wubl/commit/fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2). 62 gate tests passed. Review confirmed the single workflow addition runs the signed browser journey. |
| Workspace | `pnpm check` | 5,144 unit and feature tests plus 294 serialized timing tests passed. Type checks passed. Svelte reported six warnings and zero errors. Site checks included 61 documentation pages and 779 design assertions. |
| Native engine | `pnpm test:rust` and `pnpm build:native` | 336 tests passed. Fresh local audio, relay and verification binaries built. |
| Guest and transport checks | `pnpm test:flow` | 26 Rust and 34 Node guest checks, then 196 Node checks passed. |
| Tooling and regressions | `pnpm test:tooling`, Node tests under `tests/coverage` and `tests/bench/{sweep,router}` | 111, 87 and 152 passed respectively. |
| Signed data | `pnpm --filter @wubl/nostr test:coverage` | 344 tests. 2,677/2,677 lines, 3,054/3,054 branches and 881/881 functions. |
| Site | `pnpm build:site` and `pnpm check:site` | 37 checks passed, including a working client at `/app/` with all seven starter modules using direct FLOW. |
| Previously failing cases | [Failure ledger](failures.md), [independent replay](receipts/failure-replay.json) and [mapping](receipts/failure-map.jsonl) | All 44 failures and three unhandled rejections matched 47 ledger entries and 53 distinct passing assertions. The four replacement suites passed 78/78. The 20 repeated teardown labels are attached to the original failures. |
| FLOW SDK and examples | [Upstream checks](https://github.com/sandwichfarm/flow/actions/runs/52293962008/job/161724090714) and [documentation checks](https://github.com/sandwichfarm/flow/actions/runs/52293962033) | The pinned implementation passed 315 Node, 167 browser and seven documentation tests locally. Each engine checked 27 pages and 1,072 local links. Playwright WebKit passed 28/28. The native WPE probe refused macOS because it requires Linux. Linux ran and passed both 28-launch checks. |

Two intermediate failures matter for reproduction. Rebuilding the guest SDK changed all 50 current HTML hashes, breaking the former single-catalog expectation. The [registry test](../../../../tests/tooling/device-registry.test.ts) now checks the new digest and opens the previous bytes from the archive to verify the original digest too. In a separate run, all 13 Darwin observer cases passed but three polling lines went unexecuted when a child exited before the next event read. An [additional simultaneous fork and socket test](../../../../tests/bench/standalone/process-darwin.test.py) checks that the process census precedes the boundary. All 14 cases then covered all 377 lines. The real child and full census requirement remain.

The first extended coverage run at [b6a1fc64](https://github.com/sandwichfarm/wubl/commit/b6a1fc64823a21bfc2bde79bfd9ca637eebf5190) passed 60 of 61 journeys. The scripted agent correctly refused a played NaN before it could enter a track. The test still expected a later finite-number check. The [trusted decoder](../../../../packages/protocol/src/audio-flow-native.ts) now rejects the sample before quarantine receives a block. The [updated journey](../../../../tests/e2e/agent.mjs#L124) requires the exact FLOW refusal, verifies that the broken module never reached a track, and requires the corrected module to play. This one test is the entire change from `b6a1fc64` to `c8721a93`.

The next functional group at [c8721a93](https://github.com/sandwichfarm/wubl/commit/c8721a9317e8cf33f734d8691b051e964f1b047d) passed 50 of 52 checks. Chromium and Firefox stopped after checking every sample in the first SWAP16 receiver. The test expected the old host encoding on both applications. [The revised upgrade check](../../../../tests/parity/upgrade/legacy.mjs) pins the original HTML. That guest faults unless its callback receives stereo `i16b64` with exactly four bytes per frame. The old host must offer and select `i16b64`. Studio must identify legacy authoring and use only `f32` on the FLOW side. The [round trip](../../../../tests/parity/upgrade.mjs) compares the device protocol, all 96,000 stereo frames and the resulting digest in both directions. The original profiles, rollback checks, sample math, fixtures, application and SDK did not change.

### Installed SDK and CLI

The application tests and coverage journeys passed on [0b74df8f](https://github.com/sandwichfarm/wubl/commit/0b74df8ff5417f8e91790d21c47e634e24352940). The JSR dry run then rejected four implicit public return types. The [four annotations in 7c024f1e](https://github.com/sandwichfarm/wubl/commit/7c024f1e2b20c4af006703214e1da6d2212a920c) declare the host state result, the pending flag, the acknowledgement and the completed save. Independent review removed just those type spans from the syntax tree and recovered the original source bytes.

All seven packages passed the [consumer and build checks](receipts/packages.json) on the final revision. Local installation exercised all exported paths and declarations, the historical SDK build, CLI validation, conformance and dry deployment planning for HTML and Wasm. All 165 compiled JavaScript files and both CLI entry scripts matched the package set at `0b74df8f` byte for byte. Only two TypeScript declaration files changed. The JSR dry run passed with two warnings about dynamic imports in CLI build and CVM connect. No package was published.

The [current identity test](../../../../tests/tooling/device-registry.test.ts) caught one further change in `7c024f1e`. Tooling passed 110/111. The minifier renamed local variables in `gut`, even though the declarations disappear from emitted JavaScript. The [independent comparison](receipts/guest-identity.json) found the same 96,834-byte length, syntax tree, property keys, lexical scope graph and normalized HTML. It mapped 152 renamed bindings and 630 occurrences, with 647 different byte positions. A second reviewer used Babel and confirmed the same 8,056 identifier sites, 5,103 static key sites and 680 unresolved accesses. Both editions still have distinct byte identities.

The earlier draft and trial did not ship the intermediate digest `57ab0aca…`. No tracked project pins it. The final [one-line test change](https://github.com/sandwichfarm/wubl/commit/5c79ae02247a9dfc27625b35f79a3ab7547bf27c) pins the single reviewed current inventory, including `ee3f6979…`. It keeps all published and trial archive checks. An external file explicitly pinned to the private intermediate would be refused. No signed document or saved project was rewritten.

## Audio and ownership

The [six-stage PCM ledger](receipts/stage-parity.json) compares the integrated guest with the existing draft's in-process device core, using the same definitions in both. In this file `b` denotes the draft oracle at `74a7b53c`. The performance control B is a separate application. Keys, OP-1 Vocoder, Reverb, Compressor, Delay and Tape each ran 64 stereo blocks of 512 frames at 48 kHz in both live and offline modes. All 768 stage blocks matched byte for byte. Vocoder had 49 nonzero blocks per mode and the other five each had 64. Both modes produced the same per-stage SHA-256 values.

All 384 final-reader inputs detached. The two borrowed categories retained 128 main inputs and 128 sidechains. [Host tests](../../../../packages/host/test/) cover fan-out, stale receipts, replacement, cancellation, malicious replies, over-limit pass-through, storage shape and bounded requests separately. The [existing bounded refill](https://github.com/sandwichfarm/wubl/commit/b5cc1af4ec6341ad7f51b3a151f5e18c24f3d7b0) stayed in place. [Offline delivery tests](../../../../apps/studio/test/offline-delivery.test.ts) check the eight-row refill, ordering, progress, cancellation and drained tail. A late microphone permission answer can no longer rearm an obsolete input route. This race is distinct from the registered dispatch margin and minimum-headroom observations.

## Compatibility and isolation

- The [registry census](receipts/registry.json) preserves both the 50 current identities and the 50 displaced draft identities. The archive also carries the 50 trial HTML documents. Older programs keep their original SDK capabilities, size limits and authority. The new SDK accepts all 131,072 UTF-16 units. The earlier native SDK still stops at 131,028 when saving wide text. It can receive a larger restore. Earlier packed documents retain their metadata limit.
- At the upper 44 wide lengths, a 128-unit prefix and one bounded continuation are separated by an acknowledgement. Only the matching live transaction can commit. [Protocol](../../../../packages/protocol/src/audio-flow-state.ts) and [session](../../../../packages/host/test/flow-state.test.ts) checks cover split surrogate pairs, unpaired units, NUL, BOM, restored state, stale acknowledgements, overlapping saves, expiry and malformed or oversized input. Blobs and current state remain bounded.
- Authenticated copies bind to the exact event and bytes before mutable address discovery, including archived variants. Address-only references can still discover. Verification refusal on an unpinned legacy attachment keeps that slot stopped while other tracks open. Damaged inventories, missing declared blobs, hash mismatches and explicit pin conflicts fail closed. A saved copy never becomes an implicit permission.
- During recovery, [Torus controls](../../../../apps/studio/src/audio/torus-controls.ts) revoke grants on the admitted surface. A temporary message queue cannot inherit a grant. A matching replacement handshake can restore fullscreen controls. Motion requires fresh consent. A logical stop clears readiness and sample ownership and closes the guest.

### Editor regression

The [layout trace and regression checks](receipts/editor.json) compare `74a7b53c` with the separate [editor patch](https://github.com/sandwichfarm/wubl/commit/690a2758560d052e94ecd13f4a20b1ea3814318d). In Chromium the first MIX and return ARRANGE diagnostics each recorded two synchronous layouts before the change and one after it. After each switch the next two frames required the same number of layouts in both builds. A later MIX comparison was excluded because one run rendered 3,072 roll cells and the other 2,304. This diagnostic establishes the cause of one extra layout. It cannot establish a saving in milliseconds.

In each browser, seven checks for capturing scroll before sidebar replacement failed on the old build and passed on both the patch and the integrated build. Two scroll position checks passed in all three versions. The [application results](measured.md#editor-observations) retain the 8 ms gate and every available first MIX observation. [Issue #197](https://github.com/sandwichfarm/wubl/issues/197) separately tracks missing audio quanta in a 24-module Linux journey.

### Archived programs, Unicode and isolation

The [archive audit](receipts/archive-pins.json) decompressed and rehashed all 261 pieces. Reassembly verified 255 distinct pins (251 iframe and four Wasm), totaling 39,427,366 bytes. Every piece was referenced. The [browser checks](receipts/archive.json) then exercised both 50-program HTML inventories in Chromium, Firefox and WebKit. All 300 auditions returned finite results under the requested pin. The native trial Acid document accepted the 131,072-unit restore in all three engines. The older packed draft accepted 21,000 CJK units and refused 131,072. Subsequent admission still worked in every case.

All six Torus combinations had a hidden audition and a live surface. The original trial version had no delegated motion or fullscreen owner. The later packed version had a verified owner. Both denied direct access to sensitive features. An earlier diagnostic called a private Studio method that had moved into [TorusControls](../../../../apps/studio/src/audio/torus-controls.ts). That probe and its dependent summary failed. The corrected probe checked the actual permission decision and owner identity against the same application. All six audition and six streaming checks passed.

Nine saved rack cases across two mount paths and three engines produced 54 matching renders. Six disconnected reopens made zero network requests. WAV SHA-256 was `7600754e3973d3578c9c01fa3c230bb86db7012b3b4ef117a844f39e6df470c2`. The archive receipt includes master, source and vocoder PCM digests.

The [additional checks](receipts/functional.json) include 153 isolation and revocation cases across the three engines (50 original legacy modules and one handwritten file per engine), six full Unicode save and restore round trips across packed and native carriers, and nine editor lifecycle assertions per engine. They also include the complete 79-assertion agent journey. In a separate three-case test, an outstanding sampler read delivered only to the still-live session. Neither removal nor a logical fault admitted a late sample.

### Web Studio and the packaged Mac

The [platform record](receipts/platform.json) contains the commands, build and runner fingerprints, browser versions, exit status, duration limits and observations. All 52 commands passed on this revision. Each platform ran against its own copy of the same Studio asset tree. No functional check contributes a timed pair.

| Environment | Audio and interaction | Result |
|---|---|---|
| Chromium 159.0.8154.6, Firefox 159.0, WebKit 27.2 | Muted output, synthetic stereo stream through the capture worklet | All three started silent, produced a first note, accepted an edit under playback, restarted and disarmed input. Each stored seven pins and restored the same seven. |
| Packaged macOS arm64, Electron 45.7.0, Chromium 156.0.8078.129 | Local archive extracted and verified, simulated Rust audio and input | The same lifecycle passed with seven pins before and after reopening. The package also passed the verification and relay sidecar checks. |
| Client-only Web Studio | Root and `/app/` on all three engines | All six loads rendered offline with the same WAV digest as the packaged audio smoke test. No denied requests or errors were recorded. |
| Wubl Live | Local scripts and build logic | 63 checks passed. Boot and persistent storage need separate evidence below. |

All four starter runs held a 40 ms lock and captured 24,000 vocoder output frames with synthetic input and zero missing frames. Each produced the same WAV before and after reopening (SHA-256 `6f45adcdf1db6d7a20d7594b029de68bbc59af10ce1e0d9f457623b7bb9695d5`). Their note, edit, restart and synthetic input observations recorded zero missing frames and the input queue recorded zero underflows and overflows. These functional checks cannot establish the registered latency margin, physical microphone continuity, user-perceived response or speaker output.

### Projection and authoring checks

- The six browser configurations and the extracted Mac application ran **iframe → iframe, iframe → Wasm, Wasm → iframe and Wasm → Wasm**. Each recorded the same master, source, vocoder and WAV fingerprints for the reference graph. The packaged history run opened nine project variants and reproduced the same PCM and WAV on reopen. The platform record retains the route and callback checks. Only iframe graphs entered the application comparison.
- All three engines passed the authoring journey. The Web registry streamed all 50 built-ins. The [device comparison](../../../../tests/parity/) checked 150 cases with 1,286,400 frames per transport. It saw 1,600 FLOW transfers, then another 2,024 transfers in 100 current-device cases. Seeded parity added 48,000 plans. The editor action inventory retains separate counts for static and human actions. The automation does not cover every manual gesture.
- All five upgrade receiver combinations produced the same 96,000-frame stereo digest `0edfc9eb0727cebf0380559904df8cb541b720347970e7e5413778355d590ad2`. The independent review confirmed that the 1,191-byte SWAP16 callback rejects an incorrect input type. Both original upgrade failures remain documented above.

### Signed documents and saved projects

The committed aggregate and three original archived projects each passed guest-side observation on all three engines and separate host-side observation in Chromium. All 16 browser observations verified the original bytes, refused the edited copy and revoked access. Each project retained its exact pin and PCM digest at 48 kHz. The public aggregate rendered 96,000 frames. Each original archive rendered its expected 92,903 frames. The browser checks observed no relay lookup for a verified attachment. All 244 observed guest replies detached. The packaged Mac ran the public aggregate through the native host and matched its browser PCM. This packaged test did not measure relay requests. Only the browser group exercised the three private archives. Their contents, pin and audio fingerprints remain private.

## Coverage

The pinned [FLOW source report](receipts/flow-lines.jsonl) covers 4,455/4,455 executable lines across 81 files. This includes 2,754 Web, 1,478 Rust, 62 WAT and 161 site lines. Every source hash was checked against the pinned checkout and no location was unmapped. The [coverage scope](receipts/flow-scope.json) lists six exclusions for generated output, tests and external code.

The Rust gate takes the union of native and Wasm hits. Native covered 1,449/1,449 mapped lines. The Wasm targets together covered 1,457/1,478. All 21 lines absent from Wasm execution belong to the [command-line validator](https://github.com/sandwichfarm/flow/blob/09d139f5f88992b489c5cd81d57917817d850266/crates/flow-meter/src/bin/flow-validate.rs). Native execution covered them all. The individual collectors and missing lines remain visible in the per-file record.

The [Wubl source map and coverage report](wubl-coverage.md) and [per-file record](wubl-coverage.json) cover exactly `5c79ae02` relative to the starting draft `74a7b53c`. The fresh `--extended-journeys --require-full` run passed 61/61 journeys and covered 62,938/62,938 lines, including 797/797 changed lines. A separate collection covered 793/793 changed executable lines in 44 TypeScript, three Svelte and one desktop CommonJS file using 1,075 Vitest cases, 18 desktop checks and the browser probes. The full maps located four more changed lines, one in `torus-controls.ts`, one in `legacy-supervision.ts` and two in `audio-flow-state.ts`. These collections overlap. Neither had uncovered or unmapped sources.

The build gate measured 153/153 lines, including the five changed lines across two generators. No Rust source changed relative to the starting draft. Older reports and failed checks supply no coverage for this build. The separate PR-wide Linux Wasm failure against `fcdf6ae9` is recorded below.

## Independent review

The compatibility and isolation review found three problems during integration. A saved module could select newer relay bytes, grants could outlive a reconnecting surface, and a stopped frame could remain attached. The reviewer rechecked all three fixes through `7d7c7fcb`. On `0b74df8f` the same reviewer verified the 52 command fingerprints, matching signed PCM, all three original archives, pin selection, guest isolation, mixed routes, cancellation, Unicode and the redactions in the public record. The review separated the browser relay counter from unmeasured desktop network behavior and the vocoder output count from input queue statistics.

The same reviewer repeated the audit on `5c79ae02` and approved its compatibility, isolation and public redactions. The independent replay matched all 52 command records and 16 receipts, reconstructed all 255 archived pins and checked each of the 2,357 paths in each of five packages. The 429 files in the Web tree match the packaged and extracted Studio. All seven SDK tarballs match the staged files. In the signed tests, observers recorded 244 detached guest replies, 79 detached Chromium host replies and 19 detached Mac host replies in separate runs.

Three handwritten cases in the [supervision record](receipts/functional.json) say `legacy` in the greeting. That field describes how the guest introduced itself. Each session was bound to native FLOW. The original signed guest bytes stayed intact. The compatibility review does not certify performance, Live boot, remote devices or physical audio.

The final diff review covered the two declaration files, the byte comparison, the signed and compiled guest identities, the Darwin test at `b6a1fc64`, the quarantine assertion at `c8721a93`, the upgrade tests at `0b74df8f`, the corrected refusal and cancellation ordering, both HTML inventories, all failure dispositions and the 13 broad gates. Both reviewers cleared the source for the draft, conditional on the applicable checks. [Measurement review](measured.md) assesses the sealed data separately.

## Linux CI and Wubl Live

### Repository checks

At 16:51:55 UTC the [Linux workflow on the product commit](https://github.com/sandwichfarm/wubl/actions/runs/52332120604) had seven successful jobs, four failed jobs and one job still running. Test, slop, tooling, packages, docs and journey groups 2 and 4 passed. [Application coverage](https://github.com/sandwichfarm/wubl/actions/runs/52332120604/job/161859604155) was still in progress. This [time-stamped record](receipts/linux-ci.json) distinguishes the independently verified job and artifact hashes from the local runs. The [draft](https://github.com/sandwichfarm/wubl/pull/208) tracks later CI status.

| Failed job | Observation |
|---|---|
| [Site](https://github.com/sandwichfarm/wubl/actions/runs/52332120604/job/161859604120) | Chromium stopped in the 64-device readiness check when Acid reported 1,515 ms without audio. The post-failure sample had 57 starved, six streaming and one stopped device, with 2,376 xruns. Later commands in that step, including the signed journey, did not run. See [#223](https://github.com/sandwichfarm/wubl/issues/223). |
| [Journeys 1](https://github.com/sandwichfarm/wubl/actions/runs/52332120604/job/161859604288) | Two of 18 failed. Applying Aurora in Torus [increased the undo count](../../../../tests/e2e/torus.mjs#L154) from 13 to 15 when 14 was expected. In the 30-second, 24-device editor task, 232 xruns exceeded the three-quantum limit. [Issue #197](https://github.com/sandwichfarm/wubl/issues/197) tracks this separate Linux audio gate. |
| [Journeys 3](https://github.com/sandwichfarm/wubl/actions/runs/52332120604/job/161859604541) | One of 17 failed. The [SDK-built tilt effect](../../../../tests/e2e/workbench.mjs#L188) gave a CPU warning where the journey required a pass. [Issue #231](https://github.com/sandwichfarm/wubl/issues/231) records a similar warning for a different effect. |
| [Rust coverage](https://github.com/sandwichfarm/wubl/actions/runs/52332120604/job/161859604204) | The combined Wasm target reached 8,232/8,234 production lines. The two gaps are [FIFO line 66](../../../../rust/routing/src/fifo.rs#L66) and [line 138](../../../../rust/routing/src/fifo.rs#L138). The target requires every line. |

For Rust, native covered 9,525/9,525 lines and the native and Wasm union reached 10,304/10,304. Studio and worklet Wasm alone covered 8,195/8,234. Standalone programs brought that to 8,232. The separate combined Wasm gate remains failed. The two lines were already present in the starting draft. The PR workflow compares with its Rust parent, a wider range than this integration. The independent reviewer matched the two complete journey logs and Rust summary to the three uploaded ZIP digests. None of these observations identifies the cause of the runtime failures.

### Desktop packages and Live

[Pull request 208](https://github.com/sandwichfarm/wubl/pull/208) was tested in [desktop run 52332120637](https://github.com/sandwichfarm/wubl/actions/runs/52332120637). The logs bind head `5c79ae02247a9dfc27625b35f79a3ab7547bf27c` and parent `fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2` to synthetic merge `e3c839b8954445e24cdcba8377d26a3a727ab3f5`.

| Receipt | Result | Verified observation |
| --- | --- | --- |
| [Linux x64](https://github.com/sandwichfarm/wubl/actions/runs/52332120637/job/161858306612) | **Failed** | Earlier smoke, four mixed graph orders and historical reopen passed. The 64-module editing scene then stopped. |
| [Windows x64](https://github.com/sandwichfarm/wubl/actions/runs/52332120637/job/161858307083) | Passed | The simulated native smoke WAV matched Linux and the local builds. |
| [Live image](https://github.com/sandwichfarm/wubl/actions/runs/52332120637/job/161868753538) | Passed | The image used the Linux package from this run. Both firmware records match the same ISO and Linux seed. |
| [BIOS](https://github.com/sandwichfarm/wubl/actions/runs/52332120637/job/161871671588) | 5/5 | Ordinary boot, mixed project and reopen, persistence and reopen. |
| [UEFI](https://github.com/sandwichfarm/wubl/actions/runs/52332120637/job/161871671378) | 3/3 | Ordinary boot, mixed project and reopen. |

**The Linux gate remains failed.** At [the playback check](https://github.com/sandwichfarm/wubl/blob/5c79ae02247a9dfc27625b35f79a3ab7547bf27c/tests/e2e/fixtures/headroom.mjs#L121-L137), `fx-filter` on track 1, slot 1 reported no audio for 1,515 ms. The snapshot recorded 63 sessions, eight streaming, one mounting and 512 live frames. Track input had not been observed. The step exited 1. The Linux archive was hashed before the failure and uploaded afterward. Its downstream success leaves this failure unresolved.

All eight offline KVM captures contained audio. All six RAM boots continued after virtual USB removal. Both mixed projects reopened on the original seed origin. The BIOS persistence profile also reopened. Independent scans of the four mixed captures confirmed alternating stereo events and gain changes of 17.9–18.1 dB.

The standard verifier rejected the failed Linux job. A separate replay required this exact failure and validated the other four jobs with the original package, firmware, recording, reopen and provenance checks. The [BIOS ZIP](https://github.com/sandwichfarm/wubl/actions/runs/52332120637/artifacts/18066109323), [UEFI ZIP](https://github.com/sandwichfarm/wubl/actions/runs/52332120637/artifacts/18068181455) and [Linux diagnostic ZIP](https://github.com/sandwichfarm/wubl/actions/runs/52332120637/artifacts/18068160628) matched their uploaded hashes. All 244 extracted boot files matched the two ZIPs.

The package and ISO hashes come from the workflow logs and provenance. Those large files were not downloaded again. The local browser and desktop 64-module tests passed on a different Studio asset digest. These results establish neither a root cause nor physical audio performance.

The [sanitized package, audio and boot evidence](receipts/live.json) has SHA-256 `341f06d7a5fd1105ebe319ec2e6628e5995306d9c52f1598289a96c8255e2cbc`. The remote Studio tree was `b451a6aa232b3bbd52ffae732ec9cf3cb6b6d58b86a850df00946993dcd6342e`. The ISO was `ca4498f28f709a0ce0264cfc7f3d9615538dfbb6ea143f76bcb4fa51124d5192`. All firmware and media observations used virtual hardware. No physical removable media or acoustic path was tested. The Mac results on this page refer only to the local package.
