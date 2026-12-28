# Verification on the stabilization build

This record covers [6d30474b](https://github.com/sandwichfarm/wubl/commit/6d30474b7de823d8cd26d53ac1d9ee15c4447530). Compare with the [starting draft](https://github.com/sandwichfarm/wubl/commit/f272cd52a5ecdd3dbab35a4b447241e315fdf693). The stacked parent is [fcdf6ae9](https://github.com/sandwichfarm/wubl/commit/fcdf6ae9cbc81a6f779fda3492bb398bd56f8ae2). The evidence commit changes documentation only.

## Checkout and scope

The remote heads were checked before creating separate worktrees. Wubl still loads [09d139f5](https://github.com/sandwichfarm/flow/commit/09d139f5f88992b489c5cd81d57917817d850266) from the independently pinned FLOW checkout. Only two guide pages differ at the [standalone draft head](https://github.com/sandwichfarm/flow/commit/63d4701f0d08a2c117fcbe3367020edff6300a9f). No vendor, protocol, transport, CI, source mapping, coverage policy or test deadline changed.

Use Node 26 and the locked pnpm installation, initialized FLOW sources, the repository Rust toolchain, its pinned coverage nightly and installed Playwright engines. The [command receipts](verification.json) record UTC times, exit codes, hashes and the revision at invocation. Development diagnostics may include changes on top of the checkout named by a receipt. The [controls](processor-controls.json) distinguish the baseline, discarded approach and reviewed implementation. They are separate from the [application measurements](measurements.json).

## Workspace

| Check | Local result |
| --- | --- |
| `pnpm slop --base feat/rust-port --committed` and `pnpm slop:test` | Clean against the parent. 62 test cases. The workflow warning is inherited from the earlier draft. |
| `pnpm check` | Type checks passed. 5,159 unit and feature tests and 294 timed tests passed. Svelte reported six warnings and zero errors. |
| `pnpm test:tooling` and Node tests for coverage and sweep tooling | 111, 87 and 152 passed. |
| `pnpm test:rust` and `pnpm test:flow` | 336 Rust tests. The FLOW suite passed 26 Rust, 34 guest and 196 diagnostics checks. |
| `pnpm --filter @wubl/nostr test:coverage` | 344 tests. 2,677/2,677 lines, 3,054/3,054 branches and 881/881 functions. |
| `pnpm build:site` and `pnpm check:site` | 37 checks passed, including startup of all seven direct FLOW modules at `/app/`. |
| Native helpers | The audio, relay and verification binaries were built in this assignment at [56573596](https://github.com/sandwichfarm/wubl/commit/565735967dc71b4293bc5fdffcf093ba3363e9c8). The native source trees remained identical through the final build. Digests were rechecked. Audio passed 92 tests, relay 26 and desktop IPC 141. Formatting, clippy and the mixer fixture checks passed. |

The Studio asset digest is `2505dbe3a2625a14b8e3d80d0b88a8f76f42aee4f99a5133cbb7b5d07fc326a5` for Web, local Apple silicon desktop and the verified extraction. The local Mac archive SHA-256 is `16ff779f0119c3c94d6dad07d9c809d80482a2d2ed4e78870afea3ef5769d305`. The archive was extracted into a path with spaces. Strict nested signature, packaged Studio and helper identity checks passed.

## Standalone FLOW

On [FLOW #1](https://github.com/sandwichfarm/flow/pull/1), fresh validation passed 61 Rust tests, 315 core tests, 167 browser tests, seven documentation tests and 4,455/4,455 executable lines across Web, Rust, WAT and the site. Playwright WebKit passed 28 consecutive launches. The native headless WPE probe requires Linux. Its OS guard rejected macOS. A first Linux arm64 setup returned no result and a blank HTML control also failed before loading. The browser could not locate its installed Mesa driver. After supplying the system library and driver directories in a disposable container, the blank page executed JavaScript and the unchanged native probe passed all 28 consecutive launches. Neither browser sequence altered the worker, probe deadline or release modules.

## Coverage and parity

The focused application review used the repository's original counters and matching source bytes. [All 160 changed executable lines](application-lines.json) were hit across 11 production files. This includes the ten lines of the pane lifecycle helper, all executed in Chromium. The focused set passed 1,009 tests in 75 files and nine journeys. The earlier failed 150/153 audit and its corrections are documented in [the editor diagnosis](diagnosis.md#editor-switching).

The prior six-node PCM harness required *every* device source to be unchanged. It rejected the intentional Torus source change before any audio comparison. A separate inventory check pinned both complete device trees, required exactly the three reviewed Torus paths as the difference, verified every participating device file from the actual bundle inputs and retained the original reference core. It passed all 384 block comparisons in each of two modes. Each observed 192 transferred buffers detach, 64 retained inputs and 64 sidechain reads. Torus has its own archived module and project checks.

The original Rust coverage reproduction lacked generated guest HTML and was invalid. Generating all 50 documents restored the unfiltered suite. The [FIFO tests](../../../../packages/engine/test/sidechain.test.ts) reach both recovery paths in real Wasm. The Studio collection by itself hit 8,197 of the 8,234 mapped Wasm lines. The required worklet and standalone tests complete that same inventory. The combined result is 8,234/8,234, including both FIFO lines. Neither the denominator nor the original mappings changed.

The official application gate passed all 61 browser journeys and mapped 63,157/63,157 executable lines across 795 sources, including 5,175/5,175 stacked additions. Web, Studio, packages and devices contributed 62,123 lines and desktop adapters 1,034. All 50 documents were measured in both release and unminified form. The generator covered 153/153 lines, including 103/103 additions. The engine and desktop Rust union reached 10,438/10,438, including 785/785 additions. Native Rust reached 9,659/9,659, combined Wasm 8,234/8,234, and native and Wasm FLOW processors each 1,064/1,064.

The [coverage summary](coverage.json) separates the full application, desktop adapters, build scripts, Rust, Wasm and processor inventories. The native and Wasm targets overlap. Added lines use the stacked parent, while the [focused source counters](application-lines.json) use the starting draft. Run the existing [coverage commands](../../../../scripts/coverage/flow.md) with the parent as the base, then `node scripts/coverage/evidence.mjs` to validate all inventories at the same revision.

The [extra private audit](coverage-replay.json) exited 1. It required a v3 source map even for the separate Vite [text import](../../../../apps/studio/test/agent-presets.test.ts#L27) of the Torus session source. That record exported an exact string and had no map version. A read-only comparison included all nine original provider inputs. The text export contributed zero statement, branch or function counters. The other eight transforms matched their original source bytes and v3 maps. The comparison reproduced the official Vitest records and checked eight Chromium snapshots against archived script and map bytes. The original failure is retained. The official four-inventory verification passed without changing mappings, exclusions or policy.

## Browser, desktop and Live checks

All 52 platform commands exited 0. The evidence wrapper accepted 51 receipts and failed one timestamp check described below. Eight additional checks passed, covering Torus, editor interactions and scroll, browser Nostr, the complete archive inventory and the current and historical guest probes. The Studio build digest remained identical after the run. The separate [64-processor live check](playback.json) exited **1** on Firefox. The original 64-processor placement, refusal, editing and offline checks passed on all three engines with worker positions 0, 8, 16 and 24. The distinct summed-bus headroom scene passed in the Web and packaged Mac tests.

The local Wubl Live script checks passed 63/63 tests with the original 100% line, branch and function thresholds. A local script check cannot establish a BIOS or UEFI boot. The [desktop PR workflow](https://github.com/sandwichfarm/wubl/pull/208/checks) produces those separate results. No remote macOS action was requested.

Chromium, Firefox and WebKit ran Studio at `/` and `/app/`. Each combination verified the four possible iframe and Wasm routes, recorded 12,000 frames and made zero offline network requests. Each historical run covered six trial documents and nine project cases. Three original private signed archives and the committed signed fixture were checked in 16 browser sessions. The original PCM digests and pins matched. Browser authoring and recovery passed on all three engines. The local desktop application also passed the signed fixture, history, four mixed routes and reopening. Both sets of 50 historical document probes and the Torus authority checks passed on all three browsers. The parity comparison covered 50 devices and 150 cases with 1,286,400 frames per side. The editor parity tests reached 540 Web and 539 desktop checkpoints.

The desktop ZIP contained the signed local Apple silicon application and the same Studio asset digest as the Web build. The Web and simulated packaged Mac smoke tests produced the same 6,329,848-byte WAV, SHA-256 `40174f524ad4e5844997fba872e9a626e65d0e1fd44f5221258533a91b1bb2ce`. The [manifest readback](manifest-readback.json) preserves a failed wrapper check. The command returned 0 and wrote the expected files. The temporary HFS+ volume recorded creation and modification at 22:50:36.000 UTC. The command started at 22:50:36.009 and ended at 22:50:36.183. The wrapper required a file timestamp at or after the exact start. A separate read-only reconstruction verified every byte of the manifest against this revision, the 143,189,819-byte archive, current signed helpers, Studio digest, toolchain and exact smoke receipt. The original timestamp check remains failed.

## Independent review

Review covered the Web timing floor and retained watchdog, the capture FIFO, Torus authority, archive equivalence, editor lifecycle, first-Play test, byte identity and the one-pass application observer. Review caught a stale velocity drag after losing pointer capture and a surface assertion that could accept a placeholder. Both were corrected. The new tests check a real module frame across transitions and verify no hidden drag can edit a note. Review also distinguished chain completion from a timely mixer post, and both from actual consumption. The stopped-audition control and the Firefox observation remain separate.

The final read-only review recounted all 240 editor switches, the playback-verified subset, the two unverified positions and the native journal gap. The reviewer flagged that the core report’s empty failure list on the invalid Mac input could conceal the earlier observer rejection. [Separate exclusion details](invalid-observations.json) preserve the reason. The independent [header readback](mac-input-headers.json) records the affected interval and the surviving lane observations.

## Measurement method

The [earlier replay guide](../integration/replay.md#reconstruct-the-observer-source) identifies the original observer source at `b77dae8a1fa111a5cab4be27c96337991637faf3`. Input, project, dispatch, delivery and eligibility checks use the same code. A private wrapper selected eight unchanged trial-one job objects by ID and preserved their order. The original Rust + INC reference was [a156c42b](https://github.com/sandwichfarm/wubl/commit/a156c42bf0063e6f0444003263940ca2ffe05460). This build served only as the required input margin control.

| Order | Workload |
| --- | --- |
| 1–2 | Web scheduled input, standalone then control |
| 3–4 | Packaged Mac scheduled input, control then standalone |
| 5–6 | Studio on packaged Mac then Web, standalone |
| 7–8 | River on Web then packaged Mac, standalone |

- 48 kHz stereo Float32, 512 guest frames and 128 mixer frames. Locked 40 ms lead, main-frame processing, no throttling. The input fixture uses two processors, 14 seconds of warmup and 12 separate 300 ms windows, with release, bypass, restore and both renders.
- Studio uses 64 processors. River uses eight. Each has 15 seconds of steady playback, 720,000 expected steady frames, 60 editor switches, a first MIX transition and two exports. The measurement loader resolves unpinned River references to the registered current iframe guests in memory, retaining the original project and score. There is no editor preload or exemption for first use.
- Each launch keeps its original 100 s watchdog and independent process limit. No second application trial or replacement observation. Builds, tests, publication and review were paused during collection. Web audio used muted Chromium. Mac output and input were simulated. This cannot certify physical audio, microphone fidelity or acoustic latency.
- The private candidate stage used a RAM volume. Copies across filesystems were physical copies. The original and staged source inventory, original uninstrumented asset rebuild, observer overlay, guest inventory and native executable checks still applied. The captured journals and application profiles used ordinary local storage. No conclusion about cold-launch speed follows.
- Startup, steady delivery and drain are evaluated separately. An editor-only failure stays a failed application even if signal and frame checks passed. Failed or unverified audio contributes no rate. For input, a valid pair still needs at least −1 tick median gain, strictly fewer than half adverse, nonnegative minimum headroom and the original observed deadline checks. Exactly one qualified pair allows zero adverse observations. No epsilon or clock correction was applied.

The [measurement file](measurements.json) gives the report, seal, registration and freeze hashes, raw observation hashes, unrounded times, phase counters and PCM and WAV digests. The sealed report was replayed from the raw captures and compared byte for byte before sanitization. Input PCM refers to the source sample. Project PCM refers to each rendered export. The [input readback](input-readback.json) checks the fresh graph and decoded sink on valid input observations. These summaries omit project bytes, PCM, journals, process records, private file locations and signing material.

The following read-only check can be run in this directory. It recomputes editor counts, checks the unverified-audio rule and prints the retained input verdicts. Full audio replay also requires the private captures.

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const result = JSON.parse(readFileSync('measurements.json'))
const rows = result.observations
const switches = rows.flatMap(row => row.switches ?? [])
const first = switches.filter(s => s.slot === 0 && s.mode === 'MIX')
const over = items => items.filter(s => s.js > 8).length
assert.deepEqual(result.editor, {
  expected: 240, observed: switches.length, over: over(switches),
  firstMix: first.length, firstOver: over(first)
})
assert.equal(result.valid, rows.filter(r => r.status === 'valid').length)
assert.equal(result.verified, rows.filter(r => r.playbackVerified).length)
assert.ok(rows.every(r => r.playbackVerified || r.measurements === null))
assert.equal(result.parity, rows.every(r => r.parity.status === 'matched'))
for (const pair of result.input) {
  console.log(pair.target, pair.eligible, pair.deadlineMargin.status)
}
JS
```
